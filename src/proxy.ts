import { NextResponse } from "next/server";

/** Security headers. Set per request, so one image works for any domain. */
export function proxy() {
  const dev = process.env.NODE_ENV !== "production", scheme = process.env.PUBLIC_SCHEME ?? "http", preview = process.env.PREVIEW_DOMAIN ?? "preview.localhost:4001";
  const r = NextResponse.next(), set = (k: string, v: string) => r.headers.set(k, v);
  set("Content-Security-Policy", [
    "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}`, `frame-src ${scheme}://*.${preview}`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
  ].join("; "));
  set("X-Content-Type-Options", "nosniff");
  set("Referrer-Policy", "strict-origin-when-cross-origin");
  set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (scheme === "https") set("Strict-Transport-Security", "max-age=31536000");
  return r;
}
export const config = { matcher: "/((?!_next/static|_next/image|api/).*)" };
