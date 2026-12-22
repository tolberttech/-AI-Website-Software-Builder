import express from "express";
import { allow } from "./auth.js";
import { query } from "./db.js";
import { HttpError, id, text } from "./http.js";

// An example module: create, read, update, delete, search, filter, report, export, files.
// Copy its shape for new modules, or rename it to suit the application.
const STATUSES = ["new", "active", "done"];
const canEdit = allow("admin", "staff");

function input(b) {
  const status = b.status ?? "new";
  if (!STATUSES.includes(status)) throw new HttpError(400, "Unknown status");
  return [text(b.title, "Title", { max: 200 }), typeof b.details === "string" ? b.details.slice(0, 5000) : "", status];
}
async function notify(message, exceptUser) {
  await query("INSERT INTO notifications (user_id, message) SELECT id, $1 FROM users WHERE role IN ('admin','staff') AND active AND id <> $2", [message, exceptUser]);
}

export function recordRoutes(app) {
  app.get("/api/records", allow(), async (req, res) => {
    const q = String(req.query.q ?? "").slice(0, 100).replace(/[\\%_]/g, "\\$&"), status = STATUSES.includes(req.query.status) ? req.query.status : null;
    const page = Math.max(1, Math.min(10_000, Number(req.query.page) || 1)), size = 20;
    const r = await query(
      `SELECT r.id, r.title, r.details, r.status, r.created_at, u.name AS created_by, count(*) OVER()::int AS total
       FROM records r LEFT JOIN users u ON u.id = r.created_by
       WHERE (r.title ILIKE '%' || $1 || '%' OR r.details ILIKE '%' || $1 || '%') AND ($2::text IS NULL OR r.status = $2)
       ORDER BY r.id DESC LIMIT $3 OFFSET $4`, [q, status, size, (page - 1) * size]);
    res.json({ records: r.rows.map(({ total: _, ...x }) => x), total: r.rows[0]?.total ?? 0, page, size });
  });
  app.post("/api/records", canEdit, async (req, res) => {
    const r = await query("INSERT INTO records (title, details, status, created_by) VALUES ($1, $2, $3, $4) RETURNING *", [...input(req.body), req.user.id]);
    await notify(`${req.user.name} added "${r.rows[0].title}"`, req.user.id);
    res.status(201).json({ record: r.rows[0] });
  });
  app.put("/api/records/:id", canEdit, async (req, res) => {
    const r = await query("UPDATE records SET title = $1, details = $2, status = $3, updated_at = now() WHERE id = $4 RETURNING *", [...input(req.body), id(req.params.id)]);
    if (!r.rows[0]) throw new HttpError(404, "Not found");
    res.json({ record: r.rows[0] });
  });
  app.delete("/api/records/:id", allow("admin"), async (req, res) => {
    if (!(await query("DELETE FROM records WHERE id = $1", [id(req.params.id)])).rowCount) throw new HttpError(404, "Not found");
    res.json({ ok: true });
  });

  app.get("/api/report", allow(), async (_req, res) => {
    const [status, days] = await Promise.all([
      query("SELECT status, count(*)::int AS count FROM records GROUP BY status"),
      query("SELECT to_char(d, 'YYYY-MM-DD') AS day, count(r.id)::int AS count FROM generate_series(current_date - 13, current_date, '1 day') d LEFT JOIN records r ON r.created_at::date = d GROUP BY d ORDER BY d"),
    ]);
    res.json({ byStatus: Object.fromEntries(STATUSES.map((s) => [s, status.rows.find((r) => r.status === s)?.count ?? 0])), byDay: days.rows });
  });
  app.get("/api/records.csv", canEdit, async (_req, res) => {
    // A leading quote stops spreadsheets from running a cell as a formula.
    const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
    const r = await query("SELECT id, title, details, status, created_at FROM records ORDER BY id");
    res.type("text/csv").attachment("records.csv").send(["id,title,details,status,created_at", ...r.rows.map((x) => [x.id, x.title, x.details, x.status, x.created_at.toISOString()].map(cell).join(","))].join("\r\n"));
  });

  app.get("/api/records/:id/files", allow(), async (req, res) => res.json({ files: (await query("SELECT id, name, size, created_at FROM files WHERE record_id = $1 ORDER BY id", [id(req.params.id)])).rows }));
  app.post("/api/records/:id/files", canEdit, express.raw({ type: "application/octet-stream", limit: "5mb" }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, "Choose a file");
    const name = text(String(req.query.name ?? ""), "File name", { max: 200 }).replace(/[^\w.\- ]/g, "_");
    if (!(await query("SELECT 1 FROM records WHERE id = $1", [id(req.params.id)])).rowCount) throw new HttpError(404, "Not found");
    const r = await query("INSERT INTO files (record_id, name, size, data) VALUES ($1, $2, $3, $4) RETURNING id, name, size", [id(req.params.id), name, req.body.length, req.body]);
    res.status(201).json({ file: r.rows[0] });
  });
  app.get("/api/files/:id", allow(), async (req, res) => {
    const f = (await query("SELECT name, data FROM files WHERE id = $1", [id(req.params.id)])).rows[0];
    if (!f) throw new HttpError(404, "Not found");
    // Always a download, so an uploaded page can never run on this site.
    res.type("application/octet-stream").attachment(f.name).send(f.data);
  });

  app.get("/api/notifications", allow(), async (req, res) => res.json({ notifications: (await query("SELECT id, message, read, created_at FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 30", [req.user.id])).rows }));
  app.post("/api/notifications/read", allow(), async (req, res) => { await query("UPDATE notifications SET read = true WHERE user_id = $1", [req.user.id]); res.json({ ok: true }); });
}
