import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../server/app.js";
import { migrate, pool } from "../server/db.js";

let server, base;
before(async () => {
  await migrate();
  await new Promise((ok) => { server = createApp().listen(0, "127.0.0.1", ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); });

async function call(method, path, { body, cookie, headers } = {}) {
  const r = await fetch(base + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
  const data = (r.headers.get("content-type") ?? "").includes("json") ? await r.json() : await r.text();
  return { status: r.status, data, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const signUp = (name) => call("POST", "/api/register", { body: { name, email: `${name}@example.com`, password: "correct horse" } });

test("accounts, roles and records", async () => {
  const admin = await signUp("ada"), member = await signUp("ben");
  assert.equal(admin.data.user.role, "admin");
  assert.equal(member.data.user.role, "member");
  assert.equal((await signUp("ada")).status, 409);
  assert.equal((await call("POST", "/api/login", { body: { email: "ada@example.com", password: "wrong" } })).status, 401);

  assert.equal((await call("GET", "/api/records")).status, 401);
  assert.equal((await call("POST", "/api/records", { body: { title: "x" }, cookie: member.cookie })).status, 403);
  assert.equal((await call("POST", "/api/records", { body: { title: " " }, cookie: admin.cookie })).status, 400);
  const made = await call("POST", "/api/records", { body: { title: "First, 100% real", status: "active" }, cookie: admin.cookie });
  assert.equal(made.status, 201);

  const id = made.data.record.id;
  assert.equal((await call("GET", "/api/records?q=100%25&status=active", { cookie: member.cookie })).data.total, 1);
  assert.equal((await call("GET", "/api/records?q=nothing", { cookie: member.cookie })).data.total, 0);
  assert.equal((await call("PUT", `/api/records/${id}`, { body: { title: "Renamed", status: "done" }, cookie: admin.cookie })).data.record.title, "Renamed");
  assert.equal((await call("GET", "/api/report", { cookie: admin.cookie })).data.byStatus.done, 1);
  assert.equal((await call("DELETE", `/api/records/${id}`, { cookie: member.cookie })).status, 403);
  assert.equal((await call("DELETE", `/api/records/${id}`, { cookie: admin.cookie })).status, 200);

  assert.equal((await call("GET", "/api/users", { cookie: member.cookie })).status, 403);
  await call("PATCH", `/api/users/${member.data.user.id}`, { body: { role: "staff" }, cookie: admin.cookie });
  assert.equal((await call("POST", "/api/records", { body: { title: "By staff" }, cookie: member.cookie })).status, 201);
  assert.equal((await call("GET", "/api/notifications", { cookie: admin.cookie })).data.notifications.length, 1);

  await call("POST", "/api/logout", { cookie: admin.cookie });
  assert.equal((await call("GET", "/api/records", { cookie: admin.cookie })).status, 401);
});

test("cross-site writes are refused", async () => {
  assert.equal((await call("POST", "/api/login", { body: {}, headers: { origin: "https://evil.example" } })).status, 403);
});
