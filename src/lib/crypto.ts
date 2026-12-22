import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { env } from "./env";

const scrypt = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => _scrypt(pw.normalize("NFKC"), salt, 64, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 }, (e, k) => (e ? no(e) : ok(k))));

export const sha256 = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
export const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
const ID = "abcdefghijkmnpqrstuvwxyz23456789";
/** Random id that is valid in a hostname label. */
export const hostId = (len = 24) => Array.from(randomBytes(len), (b) => ID[b % ID.length]).join("");
export const hmac = (algo: "sha256" | "sha512", key: string, body: string) => createHmac(algo, key).update(body).digest("hex");

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(sha256(a)), y = Buffer.from(sha256(b));
  return timingSafeEqual(x, y);
}

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64")}$${(await scrypt(pw, salt)).toString("base64")}`;
}
export async function verifyPassword(pw: string, stored: string | null | undefined) {
  // Hash even when there is no account, so timing does not reveal which emails exist.
  const [, salt, key] = (stored ?? `s1$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(64).toString("base64")}`).split("$");
  const ok = timingSafeEqual(await scrypt(pw, Buffer.from(salt, "base64")), Buffer.from(key, "base64"));
  return ok && !!stored;
}

function key() {
  const k = Buffer.from(env.encryptionKey, "base64");
  if (k.length !== 32) throw new Error("APP_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return k;
}
export function encrypt(plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
export function decrypt(sealed: string) {
  const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
