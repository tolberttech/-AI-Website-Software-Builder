import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { decrypt, encrypt, hashPassword, safeEqual, verifyPassword } from "@/lib/crypto";
import { cleanPath, slugify } from "@/lib/paths";
import { cost } from "@/server/ai/router";
import { enforcePlan, Plan } from "@/server/agents/orchestrator";
import { addInterval } from "@/server/billing/payments";
import { allowedHosts } from "@/server/integrations";
import { checkDependencies, destructiveSql, validateStatic } from "@/server/projects/validate";
import { appStarter, templateList, websiteTemplate } from "@/server/projects/templates";
import { annotate, applyVisual, OVERRIDES, VisualOp } from "@/server/projects/visual";
import { guessRuntime, makeZip, readZip } from "@/server/projects/zip";

const files = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>T</title><meta name="description" content="d"></head><body>${body}</body></html>`;

describe("paths", () => {
  it.each(["../x", "a/../../x", "a\\..\\b", "C:/x", "a\0b", ".git/config", "node_modules/x/index.js", ""])("rejects %j", (p) => { expect(() => cleanPath(p)).toThrow(); });
  it("accepts normal paths", () => { expect(cleanPath("css/site.css")).toBe("css/site.css"); });
  it("treats absolute paths as project paths", () => { expect(cleanPath("/etc/passwd")).toBe("etc/passwd"); });
  it("makes safe slugs", () => { expect(slugify("Café & Résto!")).toBe("cafe-resto"); expect(slugify("你好")).toBe("project"); });
});
describe("secrets", () => {
  it("round-trips and detects tampering", () => {
    const s = encrypt("sk_test_1"); expect(s).not.toContain("sk_test_1"); expect(decrypt(s)).toBe("sk_test_1"); expect(encrypt("sk_test_1")).not.toBe(s);
    expect(() => decrypt(s.slice(0, -4) + (s.endsWith("AAAA") ? "BBBB" : "AAAA"))).toThrow();
  });
  it("checks passwords", async () => { const h = await hashPassword("correct horse"); expect(await verifyPassword("correct horse", h)).toBe(true); expect(await verifyPassword("wrong", h)).toBe(false); expect(await verifyPassword("x", null)).toBe(false); });
  it("compares safely", () => { expect(safeEqual("a", "a")).toBe(true); expect(safeEqual("a", "ab")).toBe(false); });
});
describe("destructive SQL", () => {
  it.each(["DROP TABLE users", "alter table a drop column b", "TRUNCATE a", "DELETE FROM users", "drop  schema public cascade", "/* ok */ DROP\nTABLE x", "update users set email = null", "SELECT '--'; DROP TABLE x", "SELECT '/*'; DROP TABLE x; SELECT '*/'"])("flags %s", (s) => { expect(destructiveSql(s)).toBeTruthy(); });
  it.each(["CREATE TABLE a (id int)", "ALTER TABLE a ADD COLUMN b text", "INSERT INTO a VALUES ('drop table x')", "-- drop table x\nSELECT 1", "CREATE INDEX i ON a (b)"])("allows %s", (s) => { expect(destructiveSql(s)).toBeNull(); });
});
describe("website checks", () => {
  it("finds missing pages, images and script errors", async () => {
    const p = await validateStatic(files({ "index.html": page('<h1>A</h1><a href="gone.html">x</a><img src="no.png" alt="">'), "js/a.js": "let = ;" }), "STATIC");
    const e = p.filter((x) => x.severity === "error").map((x) => x.message).join("\n");
    expect(e).toMatch(/gone\.html/); expect(e).toMatch(/no\.png/); expect(p.some((x) => x.path === "js/a.js" && x.severity === "error")).toBe(true);
  });
  it("needs a home page", async () => { expect((await validateStatic(files({ "a.html": page("<h1>A</h1>") }), "STATIC")).some((x) => x.severity === "error")).toBe(true); });
  it.each(templateList().map((t) => t.id))("template %s has no problems", async (id) => {
    const w = websiteTemplate(id, "Test <Name> & Co")!, m = new Map(w.map((f) => [f.path, Buffer.from(f.content!)]));
    expect(await validateStatic(m, "STATIC")).toEqual([]); expect(m.get("index.html")!.toString()).toContain("Test &lt;Name&gt; &amp; Co");
  });
  it("starter has no static problems", async () => { expect((await validateStatic(new Map(appStarter("X").map((f) => [f.path, Buffer.from(f.content!)])), "NODE")).filter((p) => p.severity === "error")).toEqual([]); });
  it("refuses dependencies from outside the registry", () => { expect(checkDependencies(files({ "package.json": '{"dependencies":{"a":"git+ssh://x/y","b":"^1.0.0"}}' })).filter((p) => p.severity === "error")).toHaveLength(1); });
  it.each([
    ["package-lock.json", '{"packages":{"node_modules/a":{"version":"1.0.0","resolved":"https://evil.example/a.tgz"}}}'], ["package-lock.json", '{"packages":{"node_modules/a":{"version":"1.0.0","resolve\\u0064":"https://evil.example/a.tgz"}}}'],
    ["package-lock.json", '{"dependencies":{"a":{"version":"git+ssh://git@evil.example/a"}}}'], ["composer.lock", '{"packages":[{"name":"a/a","dist":{"type":"zip","url":"http://169.254.169.254/x"}}]}'],
  ])("refuses a %s that points elsewhere: %s", (name, text) => { expect(checkDependencies(files({ [name]: text }))).toHaveLength(1); });
  it("accepts ordinary lockfiles", () => { expect(checkDependencies(files({ "package-lock.json": '{"packages":{"node_modules/a":{"version":"1.0.0-rc.1+b","resolved":"https://registry.npmjs.org/a/-/a-1.0.0.tgz"}}}', "composer.lock": '{"packages":[{"dist":{"url":"https://api.github.com/repos/a/b/zipball/1"}}]}' }))).toEqual([]); });
});
describe("preview network", () => {
  it("adds the project's own Supabase and storage hosts", () => { expect(allowedHosts(["supabase", "s3", "resend"], { SUPABASE_URL: "https://abc.supabase.co", S3_ENDPOINT: "https://s3.eu-west-1.amazonaws.com", S3_BUCKET: "media" }).sort()).toEqual(["abc.supabase.co", "api.resend.com", "media.s3.eu-west-1.amazonaws.com", "s3.eu-west-1.amazonaws.com"]); });
  it.each(["https://evil.example", "http://abc.supabase.co", "https://abc.supabase.co.evil.example", "https://169.254.169.254", "x"])("refuses %s", (u) => { expect(allowedHosts(["supabase", "s3"], { SUPABASE_URL: u, S3_ENDPOINT: u, S3_BUCKET: "a,b.com" })).toEqual([]); });
  it("needs the integration to be enabled", () => { expect(allowedHosts([], { SUPABASE_URL: "https://abc.supabase.co" })).toEqual([]); });
});
describe("visual edits", () => {
  const html = page('<h1>Hello</h1><p class="a">One</p><section id="s"><a href="x.html">Go</a></section>');
  const at = (tag: string) => Number(new RegExp(`<${tag}[^>]*data-aib-i="(\\d+)"`).exec(annotate(html))![1]);
  it("changes only the chosen text and escapes it", () => { const r = applyVisual("index.html", html, "", { op: "text", index: at("p"), text: "<b>Two</b>" }); expect(r.html).toBe(html.replace("One", "&lt;b&gt;Two&lt;/b&gt;")); });
  it("writes device styles to the overrides file", () => { const r = applyVisual("index.html", html, "", { op: "style", index: at("h1"), device: "mobile", styles: { "font-size": "20px" } }); expect(r.css).toMatch(/@media[\s\S]*20px/); expect(r.html).toContain(OVERRIDES); });
  it("styles a duplicate without changing the original", () => {
    const a = applyVisual("index.html", html, "", { op: "style", index: at("h1"), device: "desktop", styles: { color: "#111111" } }), i = Number(/<h1[^>]*data-aib-i="(\d+)"/.exec(annotate(a.html))![1]);
    const d = applyVisual("index.html", a.html, a.css, { op: "duplicate", index: i }), s = applyVisual("index.html", d.html, a.css, { op: "style", index: i, device: "desktop", styles: { "font-size": "40px" } });
    expect(new Set(s.html.match(/data-aib="[^"]+"/g)).size).toBe(2); expect(s.css.match(/#111111/g)).toHaveLength(2); expect(s.css.match(/40px/g)).toHaveLength(1);
  });
  it("refuses script links and unsafe CSS", () => {
    expect(VisualOp.safeParse({ op: "attrs", index: 1, attrs: { href: " JavaScript:alert(1)" } }).success).toBe(false);
    expect(VisualOp.safeParse({ op: "style", index: 1, device: "desktop", styles: { color: "red;} body{display:none" } }).success).toBe(false);
    expect(VisualOp.safeParse({ op: "style", index: 1, device: "desktop", styles: { position: "fixed" } }).success).toBe(false);
  });
  it("deletes and duplicates", () => { expect(applyVisual("index.html", html, "", { op: "delete", index: at("section") }).html).not.toContain("<section"); expect(applyVisual("index.html", html, "", { op: "duplicate", index: at("p") }).html.match(/One/g)).toHaveLength(2); });
});
describe("zip", () => {
  it("round-trips and drops a shared top folder", async () => { const r = await readZip(await makeZip(files({ "repo/index.html": "a", "repo/css/a.css": "b" }))); expect(r.writes.map((w) => w.path).sort()).toEqual(["css/a.css", "index.html"]); });
  it("skips paths that escape", async () => { const z = new JSZip(); z.file("../../evil.html", "x"); z.file("index.html", "ok"); const r = await readZip(await z.generateAsync({ type: "nodebuffer" })); expect(r.writes.every((w) => !w.path.includes(".."))).toBe(true); });
  it("detects the runtime", () => { expect(guessRuntime(["index.html"])).toBe("STATIC"); expect(guessRuntime(["package.json"])).toBe("NODE"); expect(guessRuntime(["requirements.txt"])).toBe("PYTHON"); expect(guessRuntime(["composer.json"])).toBe("PHP"); });
});
describe("agent planning", () => {
  const plan = (o: object) => Plan.parse({ mode: "work", message: "m", ...o }), t = (agent: string) => ({ agent, title: agent, instructions: "i" });
  it("caps the team by complexity", () => { expect(enforcePlan(plan({ complexity: "simple", tasks: ["designer", "frontend", "backend", "qa"].map(t) }), "NODE").tasks).toHaveLength(2); });
  it("never sends app specialists to a website", () => { expect(enforcePlan(plan({ tasks: [t("database")] }), "STATIC").tasks[0].agent).toBe("frontend"); });
  it("always ends complex apps with a security review", () => { expect(enforcePlan(plan({ complexity: "complex", tasks: ["security", "backend"].map(t) }), "NODE").tasks.at(-1)!.agent).toBe("security"); });
});
describe("billing", () => {
  it("adds months without skipping short ones", () => { expect(addInterval(new Date("2027-01-31T10:00:00Z"), "MONTH").toISOString()).toBe("2027-02-28T10:00:00.000Z"); expect(addInterval(new Date("2028-02-29T00:00:00Z"), "YEAR").toISOString()).toBe("2029-02-28T00:00:00.000Z"); });
  it("prices each token type", () => { expect(cost({ inputPrice: 2, outputPrice: 10, cacheRead: 0.2, cacheWrite: 2.5 }, { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6 })).toBeCloseTo(14.7); });
});
