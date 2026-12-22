import Stripe from "stripe";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { hmac, safeEqual, token } from "@/lib/crypto";
import { ApiError } from "../errors";

export type Provider = "stripe" | "paystack" | "flutterwave";
const PAYSTACK = ["NGN", "GHS", "KES", "ZAR", "USD", "XOF"];
const FLW = ["NGN", "GHS", "KES", "UGX", "TZS", "ZAR", "RWF", "XAF", "XOF", "ZMW", "USD", "EUR", "GBP"];
/** Currencies whose smallest unit is the whole unit. Amounts are stored in the smallest unit, as Stripe does. */
const ZERO_DECIMAL = ["XOF", "XAF", "RWF", "UGX", "JPY"];
const major = (amount: number, cur: string) => (ZERO_DECIMAL.includes(cur) ? amount : amount / 100);

export const providersFor = (currency: string): Provider[] => [
  ...(env.paystack.key && PAYSTACK.includes(currency) ? ["paystack" as const] : []),
  ...(env.flutterwave.key && FLW.includes(currency) ? ["flutterwave" as const] : []),
  ...(env.stripe.key ? ["stripe" as const] : []),
];

let _stripe: Stripe | null = null;
export const stripe = () => (_stripe ??= new Stripe(env.stripe.key));

async function call(url: string, key: string, body?: object) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const d = (await r.json().catch(() => ({}))) as { message?: string; data?: Record<string, unknown> };
  if (!r.ok) throw new ApiError(502, `The payment provider replied: ${d.message ?? r.status}`);
  return d;
}

/** Starts a hosted checkout. The price always comes from the database, never from the browser. */
export async function checkout(user: { id: string; email: string; country: string | null }, priceId: string, provider: Provider): Promise<string> {
  const price = await db.planPrice.findFirst({ where: { id: priceId, active: true, amount: { gt: 0 }, plan: { active: true } }, include: { plan: true } });
  if (!price) throw new ApiError(404, "That price is no longer available");
  if (price.country !== "*" && price.country !== user.country) throw new ApiError(400, "That price is for another country");
  if (!providersFor(price.currency).includes(provider)) throw new ApiError(400, `${provider} cannot take ${price.currency} payments here`);
  const sub = await db.subscription.findUnique({ where: { userId: user.id } });
  if (sub?.provider === "stripe" && sub.status === "ACTIVE" && !sub.cancelAtPeriodEnd) throw new ApiError(409, "You already have a card subscription. Use Manage subscription to change plan.", "manage");

  const reference = `aib_${token(18)}`, back = `${env.appUrl}/billing?reference=${reference}`, meta = { userId: user.id, planId: price.planId, interval: price.interval, reference };
  await db.payment.create({ data: { userId: user.id, provider, reference, planId: price.planId, interval: price.interval, amount: price.amount, currency: price.currency } });
  if (provider === "stripe") {
    const s = await stripe().checkout.sessions.create({
      mode: "subscription", success_url: back, cancel_url: `${env.appUrl}/billing`, client_reference_id: reference, metadata: meta, subscription_data: { metadata: meta },
      ...(sub?.externalCustomer ? { customer: sub.externalCustomer } : { customer_email: user.email }),
      line_items: [{ quantity: 1, price_data: { currency: price.currency.toLowerCase(), unit_amount: price.amount, recurring: { interval: price.interval === "YEAR" ? "year" : "month" }, product_data: { name: `AI Builder Africa ${price.plan.name}` } } }],
    });
    return s.url!;
  }
  if (provider === "paystack") {
    const d = await call(`${env.paystack.base}/transaction/initialize`, env.paystack.key, { email: user.email, amount: ZERO_DECIMAL.includes(price.currency) ? price.amount * 100 : price.amount, currency: price.currency, reference, callback_url: back, metadata: meta });
    return String(d.data!.authorization_url);
  }
  const d = await call(`${env.flutterwave.base}/payments`, env.flutterwave.key, { tx_ref: reference, amount: major(price.amount, price.currency), currency: price.currency, redirect_url: back, customer: { email: user.email }, meta, customizations: { title: `AI Builder Africa ${price.plan.name}` } });
  return String(d.data!.link);
}

export const addInterval = (from: Date, i: "MONTH" | "YEAR") => {
  const d = new Date(from), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + (i === "YEAR" ? 12 : 1));
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
};

/** Marks a payment as paid once and extends the plan. Safe to call again for the same reference. */
export async function settle(reference: string, paid: { amount: number; currency: string }) {
  return db.$transaction(async (tx) => {
    const p = await tx.payment.findUnique({ where: { reference } });
    if (!p) return "unknown" as const;
    if (paid.currency.toUpperCase() !== p.currency || paid.amount < p.amount) return "mismatch" as const;
    if (!(await tx.payment.updateMany({ where: { reference, status: { not: "PAID" } }, data: { status: "PAID", paidAt: new Date() } })).count) return "already" as const;
    const sub = await tx.subscription.findUnique({ where: { userId: p.userId } }), now = new Date();
    // Renewing the same plan early adds time; a different plan starts now.
    const from = sub?.planId === p.planId && sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
    const data = { planId: p.planId, status: "ACTIVE" as const, interval: p.interval, provider: p.provider, externalId: null, cancelAtPeriodEnd: false, currentPeriodEnd: addInterval(from, p.interval) };
    await tx.subscription.upsert({ where: { userId: p.userId }, create: { userId: p.userId, ...data }, update: data });
    return "paid" as const;
  });
}

/** Asks the provider whether a payment succeeded. A redirect or webhook alone is never trusted. */
export async function confirm(reference: string) {
  const p = await db.payment.findUnique({ where: { reference } });
  if (!p || p.status === "PAID") return p?.status ?? null;
  if (p.provider === "paystack") {
    const { data } = await call(`${env.paystack.base}/transaction/verify/${encodeURIComponent(reference)}`, env.paystack.key);
    if (data?.status === "success" && data.reference === reference) await settle(reference, { amount: ZERO_DECIMAL.includes(p.currency) ? Number(data.amount) / 100 : Number(data.amount), currency: String(data.currency) });
    else if (data?.status === "failed") await db.payment.updateMany({ where: { reference, status: "PENDING" }, data: { status: "FAILED" } });
  } else if (p.provider === "flutterwave") {
    const { data } = await call(`${env.flutterwave.base}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`, env.flutterwave.key);
    if (data?.status === "successful" && data.tx_ref === reference) await settle(reference, { amount: Math.round(Number(data.amount) * (ZERO_DECIMAL.includes(p.currency) ? 1 : 100)), currency: String(data.currency) });
    else if (data?.status === "failed") await db.payment.updateMany({ where: { reference, status: "PENDING" }, data: { status: "FAILED" } });
  }
  return (await db.payment.findUnique({ where: { reference } }))!.status;
}

const STRIPE_STATUS: Record<string, "ACTIVE" | "PAST_DUE" | "CANCELLED"> = { active: "ACTIVE", trialing: "ACTIVE", past_due: "PAST_DUE", unpaid: "CANCELLED", canceled: "CANCELLED", incomplete_expired: "CANCELLED", paused: "CANCELLED" };
async function syncStripe(id: string) {
  // Read the current state rather than the event, because events can arrive out of order.
  const s = await stripe().subscriptions.retrieve(id), item = s.items.data[0], { userId, planId } = s.metadata;
  const status = STRIPE_STATUS[s.status];
  if (!status || !userId || !(await db.plan.findUnique({ where: { id: planId } }))) return;
  const cur = await db.subscription.findUnique({ where: { userId } });
  // An old subscription that is ending must not replace a newer plan.
  if (cur && cur.externalId !== s.id && (status === "CANCELLED" || s.cancel_at_period_end)) return;
  const data = { planId, status, interval: item.price.recurring?.interval === "year" ? ("YEAR" as const) : ("MONTH" as const), provider: "stripe", externalId: s.id, externalCustomer: String(typeof s.customer === "string" ? s.customer : s.customer.id), cancelAtPeriodEnd: s.cancel_at_period_end, currentPeriodEnd: new Date(item.current_period_end * 1000) };
  await db.subscription.upsert({ where: { userId }, create: { userId, ...data }, update: data });
}

export async function webhook(provider: string, raw: string, headers: Headers) {
  const once = async (id: string, fn: () => Promise<unknown>) => {
    if (await db.webhookEvent.findUnique({ where: { id } })) return;
    await fn();
    await db.webhookEvent.createMany({ data: [{ id }], skipDuplicates: true });
  };
  if (provider === "stripe" && env.stripe.key && env.stripe.webhook) {
    let ev: Stripe.Event;
    try { ev = stripe().webhooks.constructEvent(raw, headers.get("stripe-signature") ?? "", env.stripe.webhook); } catch { throw new ApiError(400, "Bad signature"); }
    await once(ev.id, async () => {
      if (ev.type === "checkout.session.completed") {
        const s = ev.data.object, id = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
        if (s.client_reference_id && s.payment_status === "paid") await db.payment.updateMany({ where: { reference: s.client_reference_id }, data: { status: "PAID", paidAt: new Date() } });
        if (id) await syncStripe(id);
      } else if (ev.type === "invoice.paid") {
        const inv = ev.data.object, sub = inv.parent?.subscription_details, id = typeof sub?.subscription === "string" ? sub.subscription : sub?.subscription?.id;
        // The first invoice is the checkout payment itself; later ones are renewals.
        if (inv.billing_reason !== "subscription_create" && sub?.metadata?.userId && inv.amount_paid > 0)
          await db.payment.upsert({ where: { reference: inv.id! }, update: {}, create: { reference: inv.id!, userId: sub.metadata.userId, planId: sub.metadata.planId, interval: sub.metadata.interval === "YEAR" ? "YEAR" : "MONTH", provider: "stripe", amount: inv.amount_paid, currency: inv.currency.toUpperCase(), status: "PAID", paidAt: new Date() } });
        if (id) await syncStripe(id);
      } else if (ev.type.startsWith("customer.subscription.")) await syncStripe((ev.data.object as Stripe.Subscription).id);
    });
    return;
  }
  if (provider === "paystack" && env.paystack.key) {
    if (!safeEqual(hmac("sha512", env.paystack.key, raw), headers.get("x-paystack-signature") ?? "")) throw new ApiError(400, "Bad signature");
    const ev = JSON.parse(raw) as { event: string; data: { reference?: string } };
    if (ev.event === "charge.success" && ev.data.reference) await confirm(ev.data.reference);
    return;
  }
  if (provider === "flutterwave" && env.flutterwave.key && env.flutterwave.hash) {
    if (!safeEqual(env.flutterwave.hash, headers.get("verif-hash") ?? "")) throw new ApiError(400, "Bad signature");
    const ev = JSON.parse(raw) as { data?: { tx_ref?: string } };
    if (ev.data?.tx_ref) await confirm(ev.data.tx_ref);
    return;
  }
  throw new ApiError(404, "Not found");
}
