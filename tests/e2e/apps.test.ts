import { afterAll, beforeAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { newUser, pool, sql, type User, visit } from "../support/client";

afterAll(() => pool.end());
/* eslint-disable @typescript-eslint/no-explicit-any */
const build = async (u: User, id: string) => { const { id: b } = await u.ok("POST", `/projects/${id}/build`); return u.wait("build", async () => { const x = (await u.ok("GET", `/projects/${id}/builds`)).builds.find((y: any) => y.id === b); return !["QUEUED", "RUNNING"].includes(x.status) && x; }, 170_000); };
const zip = async (f: Record<string, string>) => { const z = new JSZip(); for (const [k, v] of Object.entries(f)) z.file(k, v); return z.generateAsync({ type: "nodebuffer" }); };

describe("a full-stack application", () => {
  let u: User, id: string, url: string;
  beforeAll(async () => { u = await newUser("business"); id = (await u.ok("POST", "/projects", { name: "Clinic", kind: "APP" })).id; url = (await u.ok("GET", `/projects/${id}`)).project.previewUrl; });
  it("cannot be deployed before it passes its checks", async () => { expect((await u.call("POST", `/projects/${id}/deployments`, { provider: "vercel" })).data.code).toBe("checks"); });
  it("is installed, built, tested and started with a real database", async () => {
    const b = await build(u, id); expect(b.stages.filter((s: any) => s.status !== "passed")).toEqual([]); expect(b.status).toBe("PASSED"); expect((await visit(url)).body).toContain("Clinic");
    const post = (path: string, body: object, cookie = "") => visit(url + path, { method: "POST", headers: { "content-type": "application/json", cookie, origin: new URL(url).origin }, body: JSON.stringify(body) });
    const r = await post("api/register", { name: "Ama", email: "ama@example.com", password: "a long password" }); expect(r.status).toBeLessThan(300); const cookie = r.headers["set-cookie"][0]; expect(cookie).toMatch(/Partitioned/);
    const me = await visit(`${url}api/me`, { headers: { cookie: cookie.split(";")[0] } }); expect(me.body).toContain("ama@example.com");
  });
  it("adds a column through a new migration without losing data", async () => {
    const r = await u.ask(id, "Add a notes field for the phone"); expect(r.verification.status).toBe("PASSED"); expect(r.tasks.map((t: any) => t.agent)).toEqual(["database", "backend"]);
    expect((await visit(`${url}api/login`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(url).origin }, body: JSON.stringify({ email: "ama@example.com", password: "a long password" }) })).status).toBe(200);
  });
  it("asks before removing stored data, then does it once confirmed", async () => {
    const r = await u.ask(id, "Remove the phone column"); expect(r.status).toBe("WAITING"); expect(r.question.statement).toMatch(/drop column phone/i); expect((await u.ok("GET", `/projects/${id}`)).files.some((f: any) => f.path.includes("003"))).toBe(false);
    const y = await u.ask(id, "Yes", { confirm: true }); expect(y.verification.status).toBe("PASSED"); expect((await u.ok("GET", `/projects/${id}`)).files.some((f: any) => f.path.includes("003"))).toBe(true);
  });
  it("cannot be deployed after an unchecked edit", async () => {
    const f = await u.file(id, "server/index.js"); await u.ok("PUT", `/projects/${id}/file`, { path: "server/index.js", text: `${f.text}\n// edited by hand\n`, baseHash: f.hash });
    const r = await u.call("POST", `/projects/${id}/deployments`, { provider: "vercel" }); expect(r.status).toBe(409); expect(r.data.error).toMatch(/changed since the last build/);
  });
  it("reports a failing build as failed", async () => {
    const f = await u.file(id, "server/index.js"); await u.ok("PUT", `/projects/${id}/file`, { path: "server/index.js", text: `throw new Error("broken on purpose");\n${f.text}`, baseHash: f.hash }); const b = await build(u, id);
    expect(b.status).toBe("FAILED"); expect(b.log).toContain("broken on purpose"); expect((await u.call("POST", `/projects/${id}/deployments`, { provider: "vercel" })).data.code).toBe("checks"); await u.ok("POST", `/projects/${id}/undo`);
  });
});

describe("the sandbox", () => {
  let a: User, b: User, ida: string, idb: string;
  const probe = `
const http=require("http"),net=require("net"),fs=require("fs"),{execSync}=require("child_process");
const tcp=(h,p)=>new Promise(r=>{const s=net.connect({host:h,port:p,timeout:1500},()=>{s.destroy();r("OPEN")});s.on("error",e=>r(e.code));s.on("timeout",()=>{s.destroy();r("TIMEOUT")})});
const tryit=f=>{try{return String(f())}catch(e){return "ERR "+(e.code||e.message).slice(0,60)}};
http.createServer(async(q,s)=>{if(q.url==="/health")return s.end("ok");if(q.url==="/env")return s.end(JSON.stringify(process.env));if(q.url.startsWith("/dial?")){const u=new URL(q.url,"http://x");return s.end(await tcp(u.searchParams.get("h"),+u.searchParams.get("p")))}
s.end(JSON.stringify({uid:process.getuid(),db:await tcp(new URL(process.env.DATABASE_URL).hostname,5432),internet:await tcp("1.1.1.1",443),metadata:await tcp("169.254.169.254",80),host:await tcp("172.17.0.1",5432),platform:await tcp("172.17.0.1",3210),docker:tryit(()=>fs.readdirSync("/var/run/docker.sock")),rootfs:tryit(()=>fs.writeFileSync("/etc/x","1")),caps:tryit(()=>/CapEff:\\s*(\\w+)/.exec(fs.readFileSync("/proc/self/status","utf8"))[1]),nnp:tryit(()=>/NoNewPrivs:\\s*(\\d)/.exec(fs.readFileSync("/proc/self/status","utf8"))[1])}))}).listen(process.env.PORT,"0.0.0.0");`;
  const app = () => zip({ "package.json": '{"name":"probe","private":true,"scripts":{"start":"node server.js"}}', "server.js": probe, "aib.json": '{"start":"node server.js","port":3000,"healthPath":"/health","database":true}' });
  const get = async (u: User, id: string, path: string) => (await visit((await u.ok("GET", `/projects/${id}`)).project.previewUrl + path)).body;
  beforeAll(async () => {
    [a, b] = await Promise.all([newUser("pro"), newUser("pro")]); [ida, idb] = await Promise.all([a, b].map(async (u) => (await u.ok("POST", "/projects/import?name=Probe", await app())).id));
    await a.ok("PUT", `/projects/${ida}/env`, { key: "ONLY_A", value: "secret-of-a" }); const r = await Promise.all([build(a, ida), build(b, idb)]); expect(r.map((x) => [x.status, x.status === "PASSED" ? "" : x.log])).toEqual([["PASSED", ""], ["PASSED", ""]]);
  });
  it("reaches its own database and nothing else, without privileges", async () => {
    const p = JSON.parse(await get(a, ida, "")); expect(p.db).toBe("OPEN"); for (const k of ["internet", "metadata", "host", "platform"]) expect([k, p[k]]).not.toEqual([k, "OPEN"]);
    expect(p.uid).toBeGreaterThan(0); expect(p.docker).toMatch(/^ERR/); expect(p.rootfs).toMatch(/^ERR/); expect(Number(`0x${p.caps}`)).toBe(0); expect(p.nnp).toBe("1"); 
    const { execFileSync } = await import("node:child_process"), h = JSON.parse(execFileSync("docker", ["inspect", "-f", "{{json .HostConfig}}", `aib-${ida}-app`]).toString()); expect([h.Memory, h.MemorySwap, h.PidsLimit, h.Privileged, h.ReadonlyRootfs]).toEqual([768 * 2 ** 20, 768 * 2 ** 20, 256, false, true]);
  });
  it("sees only its own secrets, and none of the platform's", async () => {
    const [ea, eb] = [JSON.parse(await get(a, ida, "env")), JSON.parse(await get(b, idb, "env"))]; expect(ea.ONLY_A).toBe("secret-of-a"); expect(eb.ONLY_A).toBeUndefined(); expect(ea.DATABASE_URL).not.toBe(eb.DATABASE_URL); expect(JSON.stringify([ea, eb])).not.toMatch(/mock-key|APP_ENCRYPTION_KEY|sk_test_paystack|aib_test/);
  });
  it("cannot connect to another project's containers", async () => {
    const { execFileSync } = await import("node:child_process"), names = execFileSync("docker", ["ps", "--format", "{{.Names}}"]).toString().split("\n").filter((n) => n.includes(idb)); expect(names.length).toBeGreaterThan(1);
    for (const n of names) { const ips = execFileSync("docker", ["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", n]).toString().trim().split(/\s+/).filter(Boolean); for (const h of [n, ...ips]) for (const p of [5432, 3000]) expect([h, p, await get(a, ida, `dial?h=${h}&p=${p}`)]).not.toEqual([h, p, "OPEN"]); }
  });
  it("removes containers when the project is deleted", async () => {
    await b.ok("DELETE", `/projects/${idb}`); const { execFileSync } = await import("node:child_process"); await b.wait("cleanup", async () => !execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"]).toString().includes(idb), 40_000); expect(await sql('SELECT 1 FROM "Sandbox" WHERE "projectId" = $1', [idb])).toEqual([]);
  });
});
