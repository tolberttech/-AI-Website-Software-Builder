import nodemailer from "nodemailer";
import { env } from "@/lib/env";

const transport = env.smtpUrl ? nodemailer.createTransport(env.smtpUrl) : null;
export async function sendEmail(to: string, subject: string, text: string) {
  if (!transport) {
    if (process.env.NODE_ENV === "production") console.warn(`SMTP_URL is not set, so "${subject}" was not sent`);
    else console.log(`\n--- Email to ${to}: ${subject}\n${text}\n---`);
    return;
  }
  await transport.sendMail({ from: env.emailFrom, to, subject, text });
}
