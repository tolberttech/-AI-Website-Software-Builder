import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { authRoutes, loadUser } from "./auth.js";
import { query } from "./db.js";
import { HttpError } from "./http.js";
import { recordRoutes } from "./records.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); next(); });
  app.get("/api/health", async (_req, res) => { await query("SELECT 1"); res.json({ ok: true }); });

  // Browsers always send Origin on cross-site writes, so a mismatch means a forged request.
  app.use("/api", (req, _res, next) => {
    const origin = req.headers.origin;
    if (!["GET", "HEAD"].includes(req.method) && origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, "Request blocked");
    next();
  });
  app.use("/api", express.json({ limit: "200kb" }), (req, _res, next) => { req.body ??= {}; next(); }, loadUser);
  authRoutes(app);
  recordRoutes(app);
  app.use("/api", () => { throw new HttpError(404, "Not found"); });

  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist");
  app.use(express.static(dist, { index: false }));
  app.get("/{*path}", (_req, res) => res.sendFile(path.join(dist, "index.html")));

  app.use((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? "Something went wrong" : err.message });
  });
  return app;
}
