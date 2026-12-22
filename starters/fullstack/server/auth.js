import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { query, transaction } from "./db.js";
import { HttpError, text } from "./http.js";

const derive = promisify(scrypt);
const digest = (t) => createHash("sha256").update(t).digest("hex");
const DAYS = 14;

async function hash(password) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 64)).toString("hex")}`;
}
async function matches(password, stored) {
  const [salt, key] = (stored ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  return timingSafeEqual(await derive(password, Buffer.from(salt, "hex"), 64), Buffer.from(key, "hex")) && Boolean(stored);
}
const cookie = (value, maxAge) => `session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.APP_URL?.startsWith("https") ? "; Secure" : ""}`;

async function startSession(res, userId) {
  const token = randomBytes(32).toString("base64url");
  await query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))", [digest(token), userId, DAYS]);
  res.setHeader("Set-Cookie", cookie(token, DAYS * 86400));
}

/** Loads the signed-in user, if any, on every request. */
export async function loadUser(req, _res, next) {
  const token = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  if (token) {
    const r = await query("SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > now() AND u.active", [digest(token)]);
    req.user = r.rows[0];
    req.sessionId = digest(token);
  }
  next();
}
/** allow() needs any signed-in user; allow("admin", "staff") needs one of those roles. */
export const allow = (...roles) => (req, _res, next) => {
  if (!req.user) throw new HttpError(401, "Please sign in");
  if (roles.length && !roles.includes(req.user.role)) throw new HttpError(403, "You do not have permission to do that");
  next();
};

const attempts = new Map();
function throttle(key) {
  const now = Date.now(), a = attempts.get(key);
  if (attempts.size > 10_000) attempts.clear();
  if (!a || a.until < now) attempts.set(key, { n: 1, until: now + 15 * 60_000 });
  else if (++a.n > 10) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
}

export function authRoutes(app) {
  app.get("/api/me", (req, res) => res.json({ user: req.user ?? null }));

  app.post("/api/register", async (req, res) => {
    const name = text(req.body.name, "Name", { max: 100 }), email = text(req.body.email, "Email", { max: 200 }).toLowerCase();
    const password = text(req.body.password, "Password", { min: 8, max: 200 });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
    throttle(`register:${email}`);
    const passwordHash = await hash(password);
    // The first account becomes the administrator. The lock stops two people both being first.
    const r = await transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(727273)");
      return tx.query(
        `INSERT INTO users (name, email, password_hash, role)
         SELECT $1, $2, $3, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'member' ELSE 'admin' END
         ON CONFLICT (email) DO NOTHING RETURNING id, name, email, role`, [name, email, passwordHash]);
    });
    if (!r.rows[0]) throw new HttpError(409, "An account with this email already exists");
    await startSession(res, r.rows[0].id);
    res.status(201).json({ user: r.rows[0] });
  });

  app.post("/api/login", async (req, res) => {
    const email = text(req.body.email, "Email", { max: 200 }).toLowerCase();
    throttle(`login:${email}`);
    const u = (await query("SELECT * FROM users WHERE email = $1 AND active", [email])).rows[0];
    if (!(await matches(String(req.body.password ?? ""), u?.password_hash))) throw new HttpError(401, "Email or password is incorrect");
    attempts.delete(`login:${email}`);
    await startSession(res, u.id);
    res.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role } });
  });

  app.post("/api/logout", async (req, res) => {
    if (req.sessionId) await query("DELETE FROM sessions WHERE id = $1", [req.sessionId]);
    res.setHeader("Set-Cookie", cookie("", 0));
    res.json({ ok: true });
  });

  app.get("/api/users", allow("admin"), async (_req, res) => res.json({ users: (await query("SELECT id, name, email, role, active, created_at FROM users ORDER BY id")).rows }));
  app.patch("/api/users/:id", allow("admin"), async (req, res) => {
    if (!["admin", "staff", "member"].includes(req.body.role)) throw new HttpError(400, "Unknown role");
    if (Number(req.params.id) === req.user.id) throw new HttpError(400, "You cannot change your own role");
    const r = await query("UPDATE users SET role = $1, active = $2 WHERE id = $3 RETURNING id, role, active", [req.body.role, req.body.active !== false, req.params.id]);
    if (!r.rows[0]) throw new HttpError(404, "User not found");
    if (!r.rows[0].active) await query("DELETE FROM sessions WHERE user_id = $1", [req.params.id]);
    res.json({ user: r.rows[0] });
  });
}
