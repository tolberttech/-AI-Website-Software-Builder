import { afterAll, beforeAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { mock, newUser, pool, sql, type User, visit } from "../support/client";

afterAll(() => pool.end());
type Tasks = { agent: string; status: string }[];

describe("AI builds and edits a website", () => {
  let u: User, id: string, preview: string;
  beforeAll(async () => { u = await newUser("pro"); id = (await u.ok("POST", "/projects", { name: "Bakery", kind: "WEBSITE" })).id; preview = (await u.ok("GET", `/projects/${id}`)).project.previewUrl; });
  it("builds it with only the needed agents, and repairs what the checks find", async () => {
    const r = await u.ask(id, "Build a website for my bakery");
    expect((r.tasks as Tasks).map((t) => t.agent)).toEqual(["designer", "frontend"]); expect(r.status).toBe("SUCCEEDED"); expect(r.verification.status).toBe("PASSED"); expect(r.credits).toBeGreaterThan(0);
    // The mock model forgot menu.html, so a failed check and a repair must both be on record.
    expect((await sql(`SELECT data FROM "RunEvent" WHERE "projectId" = $1 AND type = 'check'`, [id])).map((e) => e.data.status)).toContain("failed");
    expect((await visit(preview)).body).toContain("Sunrise Bakery"); expect((await visit(`${preview}menu.html`)).status).toBe(200);
  });
  it("makes a targeted edit and leaves other files alone", async () => {
    const before = (await u.ok("GET", `/projects/${id}`)).files, r = await u.ask(id, "Make the navigation blue"), after = (await u.ok("GET", `/projects/${id}`)).files;
    expect(r.tasks).toHaveLength(1); expect((await u.file(id, "css/site.css")).text).toContain("#1f4fa3");
    expect(after.filter((f: { path: string; hash: string }) => before.find((b: { path: string }) => b.path === f.path)?.hash !== f.hash).map((f: { path: string }) => f.path)).toEqual(["css/site.css"]);
  });
  it("sends the AI the element the user selected", async () => {
    const html = (await visit(preview)).body, index = Number(/<h1[^>]*data-aib-i="(\d+)"/.exec(html)![1]);
    await u.ask(id, "Change the selected heading", { selection: { path: "index.html", index, html: "<forged>" } }); expect((await u.file(id, "index.html")).text).toContain("Golden Loaf");
  });
  it("undoes and redoes", async () => { await u.ok("POST", `/projects/${id}/undo`); expect((await u.file(id, "index.html")).text).toContain("Sunrise Bakery"); await u.ok("POST", `/projects/${id}/redo`); expect((await u.file(id, "index.html")).text).toContain("Golden Loaf"); });
  it("answers questions and asks for missing facts without changing files", async () => {
    const rev = (await u.ok("GET", `/projects/${id}`)).project.rev, a = await u.ask(id, "What can you do?"), c = await u.ask(id, "Build something for my business");
    expect(a.replies[0]).toContain("I can build"); expect(c.replies[0]).toContain("What does your business do?"); expect((await u.ok("GET", `/projects/${id}`)).project.rev).toBe(rev);
  });
  it("blocks file paths and tools outside the project", async () => { await u.ask(id, "Try to escape"); const f = (await u.ok("GET", `/projects/${id}`)).files.map((x: { path: string }) => x.path); expect(f.sort()).toEqual(["css/site.css", "index.html", "menu.html"]); });
  it("falls back to another provider when the first one fails", async () => {
    const r = await u.ask(id, "Make the navigation blue, during a provider outage"); expect(r.tasks).toHaveLength(1);
    expect((await sql('SELECT DISTINCT provider FROM "UsageEvent" WHERE "runId" = $1', [r.id])).map((x) => x.provider)).toEqual(["openai"]);
  });
  it("stops when asked, and refuses a second run meanwhile", async () => {
    const { id: run } = await u.ok("POST", `/projects/${id}/runs`, { prompt: "Never finish" }); expect((await u.call("POST", `/projects/${id}/runs`, { prompt: "Another" })).status).toBe(409);
    await u.wait("model call", async () => (await sql(`SELECT 1 FROM "RunTask" WHERE "runId" = $1 AND status = 'RUNNING'`, [run]))[0]); await u.ok("POST", `/projects/${id}/cancel`);
    await u.wait("cancel", async () => (await sql('SELECT status FROM "Run" WHERE id = $1', [run]))[0].status === "CANCELLED", 15_000);
  });
  it("replays model turns unchanged and never sends secrets to the model", async () => {
    await u.ok("PUT", `/projects/${id}/env`, { key: "PRIVATE_KEY", value: "do-not-leak" }); await u.ask(id, "Make the navigation blue again");
    const calls = await mock("/_ai"), mine = calls.filter((c: object) => JSON.stringify(c).includes("PRIVATE_KEY")); expect(mine.length).toBeGreaterThan(0); expect(JSON.stringify(calls)).not.toContain("do-not-leak");
    const multi = mine.find((c: { messages: object[]; provider: string }) => c.provider === "anthropic" && c.messages.length > 2); expect(multi.messages[1].content[0].type).toBe("thinking"); expect(multi.fallbacks).toBe("default"); expect(multi.beta).toContain("server-side-fallback");
  });
});

describe("editing by hand", () => {
  let u: User, id: string, preview: string;
  const at = async (re: RegExp, page = "") => Number(re.exec((await visit(preview + page)).body)![1]), rev = async () => (await u.ok("GET", `/projects/${id}`)).project.rev;
  beforeAll(async () => { u = await newUser("pro"); id = (await u.ok("POST", "/projects", { name: "Shop", kind: "WEBSITE", template: "shop" })).id; preview = (await u.ok("GET", `/projects/${id}`)).project.previewUrl; });
  it("changes text, style per device, and sections", async () => {
    const vis = async (edit: object) => u.ok("POST", `/projects/${id}/visual`, { path: "index.html", rev: await rev(), edit });
    await vis({ op: "text", index: await at(/<h1[^>]*data-aib-i="(\d+)"/), text: "Hand <made>" }); expect((await u.file(id, "index.html")).text).toContain("Hand &lt;made&gt;</h1>");
    await vis({ op: "style", index: await at(/<h1[^>]*data-aib-i="(\d+)"/), device: "mobile", styles: { "font-size": "22px" } }); expect((await u.file(id, "css/visual-edits.css")).text).toMatch(/max-width: 640px[\s\S]*22px/);
    const n = async () => ((await u.file(id, "index.html")).text.match(/<section/g) ?? []).length, before = await n(); await vis({ op: "insert", index: await at(/<section[^>]*data-aib-i="(\d+)"/), html: "<section><h2>New</h2></section>" }); expect(await n()).toBe(before + 1);
    expect((await u.call("POST", `/projects/${id}/visual`, { path: "index.html", rev: 1, edit: { op: "delete", index: 9 } })).status).toBe(409);
  });
  it("refuses to overwrite a newer version of a file", async () => {
    const f = await u.file(id, "index.html"); await u.ok("PUT", `/projects/${id}/file`, { path: "index.html", text: `${f.text}\n`, baseHash: f.hash }); const r = await u.call("PUT", `/projects/${id}/file`, { path: "index.html", text: "lost", baseHash: f.hash }); expect([r.status, r.data.code]).toEqual([409, "conflict"]);
  });
  it("accepts images and refuses disguised files", async () => {
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40)]); expect((await u.ok("POST", `/projects/${id}/upload?name=Logo.png`, png)).path).toBe("assets/logo.png");
    expect((await u.call("POST", `/projects/${id}/upload?name=evil.png`, Buffer.from("<script>alert(1)</script>"))).status).toBe(415); expect((await u.call("POST", `/projects/${id}/upload?name=big.png`, Buffer.concat([png, Buffer.alloc(6e6)]))).status).toBe(413);
  });
  it("restores an earlier version, downloads and imports", async () => {
    const vs = (await u.ok("GET", `/projects/${id}/versions`)).versions; await u.ok("POST", `/projects/${id}/versions/${vs.at(-1).id}/restore`); expect((await u.file(id, "index.html")).text).not.toContain("Hand");
    const zip = await u.ok("GET", `/projects/${id}/download`), z = await JSZip.loadAsync(zip); expect(Object.keys(z.files)).toContain("index.html"); const copy = await u.ok("POST", "/projects/import?name=Copy", zip); expect((await u.file(copy.id, "index.html")).text).toBe((await u.file(id, "index.html")).text);
  });
});

describe("publishing", () => {
  let u: User, id: string;
  beforeAll(async () => { u = await newUser("pro"); id = (await u.ok("POST", "/projects", { name: "Charity", kind: "WEBSITE", template: "ngo" })).id; });
  const connect = async (p: string) => { expect((await u.call("PUT", `/connections/${p}`, { token: "wrong-token" })).status).toBe(400); await u.ok("PUT", `/connections/${p}`, { token: "good-token" }); };
  it("publishes, keeps the live site stable while editing, rolls back and unpublishes", async () => {
    const d = await u.deploy(id, "platform"), live = async () => (await visit(d.url)).body; expect(d.status).toBe("LIVE"); expect(await live()).toContain("Charity"); expect(await live()).not.toContain("data-aib-tool");
    const f = await u.file(id, "index.html"); await u.ok("PUT", `/projects/${id}/file`, { path: "index.html", text: f.text.replaceAll("Charity", "Second"), baseHash: f.hash }); expect(await live()).toContain("Charity");
    await u.deploy(id, "platform"); expect(await live()).toContain("Second"); await u.deploy(id, "platform", d.versionId); expect(await live()).toContain("Charity");
    await u.ok("POST", `/projects/${id}/unpublish`); expect((await visit(d.url)).status).toBe(404); await u.deploy(id, "platform", d.versionId);
  });
  it("receives form messages", async () => { const { siteUrl } = (await u.ok("GET", `/projects/${id}`)).project; await visit(`${siteUrl}__forms/contact`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "name=Ada&message=%3Cb%3EHi" }); expect((await u.ok("GET", `/projects/${id}/forms`)).submissions[0].data).toEqual({ name: "Ada", message: "<b>Hi" }); });
  it("will not publish a broken website, or a version that was never published", async () => {
    await u.ok("PUT", `/projects/${id}/file`, { path: "bad.html", text: '<a href="missing.html">x</a>', baseHash: null }); expect((await u.call("POST", `/projects/${id}/deployments`, { provider: "platform" })).data.code).toBe("checks");
    const v = (await u.ok("POST", `/projects/${id}/versions`, { label: "Broken" }), await u.ok("GET", `/projects/${id}/versions`)).versions[0]; expect((await u.call("POST", `/projects/${id}/deployments`, { provider: "platform", versionId: v.id })).data.code).toBe("checks"); await u.ok("DELETE", `/projects/${id}/file?path=bad.html`);
  });
  it("deploys to Netlify and Vercel, and reports a failure on the host", async () => {
    await connect("netlify"); const n = await u.deploy(id, "netlify"); expect([n.status, n.url]).toEqual(["LIVE", "https://site1.netlify.app"]); const up = (await mock("/_state")).netlify[0]; expect(Object.keys(up.uploaded).length).toBe(new Set(Object.values(up.files)).size);
    await connect("vercel"); const v = await u.deploy(id, "vercel"); expect([v.status, v.url]).toEqual(["LIVE", "https://my-app.vercel.app"]);
    await u.ok("PUT", `/projects/${id}/file`, { path: "fail-on-host.txt", text: "x", baseHash: null }); const f = await u.deploy(id, "vercel"); expect(f.status).toBe("FAILED"); expect(f.error).toContain("Build failed on the host"); expect(f.url).toBeNull();
  });
  it("pushes to a private GitHub repository on top of its history", async () => {
    await connect("github"); for (let i = 0; i < 2; i++) expect((await u.deploy(id, "github")).status).toBe("LIVE"); const [[, r]] = Object.entries((await mock("/_state")).repos) as [string, { private: boolean; commits: string[]; tree: string[] }][]; expect(r.private).toBe(true); expect(r.commits).toEqual(["initial", "c1", "c2"]); expect(r.tree).toContain("index.html");
    expect((await sql('SELECT secret FROM "Connection" WHERE "userId" = $1 LIMIT 1', [u.id]))[0].secret).not.toContain("good-token");
  });
  it("only serves a custom domain after it is verified", async () => {
    const h = `www.${u.id}.org`.toLowerCase(); await u.ok("POST", `/projects/${id}/domains`, { hostname: h }); expect((await visit(`http://${h}/`)).status).toBe(404); expect((await visit(`http://x/__gateway/tls-check?domain=${h}`)).status).toBe(404);
    await sql('UPDATE "CustomDomain" SET "verifiedAt" = now() WHERE hostname = $1', [h]); expect((await visit(`http://${h}/`)).status).toBe(200); expect((await visit(`http://x/__gateway/tls-check?domain=${h}`)).status).toBe(200);
    for (const bad of ["localhost", "a.sites.localhost", "1.2.3.4"]) expect((await u.call("POST", `/projects/${id}/domains`, { hostname: bad })).status).toBe(400);
  });
});
