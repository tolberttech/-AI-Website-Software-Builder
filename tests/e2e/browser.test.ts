import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP, newUser, pool, sql, type User } from "../support/client";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const SHOTS = "test-results/screens";
let browser: Browser, u: User, ctx: BrowserContext, page: Page;
const problems: string[] = [];

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  browser = await chromium.launch(); u = await newUser("business"); await sql(`UPDATE "User" SET role = 'SUPER_ADMIN' WHERE id = $1`, [u.id]);
  ctx = await open({ width: 1440, height: 900 }); page = await ctx.newPage(); watch(page);
});
afterAll(async () => { await browser?.close(); await pool.end(); });
async function open(viewport: { width: number; height: number }, signedIn = true) {
  const c = await browser.newContext({ viewport });
  if (signedIn) { const [name, value] = u.cookie.split("="); await c.addCookies([{ name, value, url: APP, httpOnly: true }]); }
  return c;
}
function watch(p: Page) { p.on("pageerror", (e) => problems.push(`${p.url()}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) problems.push(`${p.url()}: ${m.text()}`); }); }

describe("in a browser", () => {
  it("registers from the landing page", async () => {
    const c = await open({ width: 1280, height: 800 }, false), p = await c.newPage(); watch(p); await p.goto(APP); await p.screenshot({ path: `${SHOTS}/landing.png`, fullPage: true });
    await p.goto(`${APP}/register`); await p.getByLabel("Name").fill("Kofi"); await p.getByLabel("Email").fill(`b${Date.now()}@example.com`); await p.getByLabel("Password").fill("long enough password"); await p.screenshot({ path: `${SHOTS}/register.png` }); await p.locator("form button").last().click(); await p.waitForURL("**/dashboard"); await c.close();
  });
  it("builds with the AI, edits visually and in code, undoes and publishes", async () => {
    const { id } = await u.ok("POST", "/projects", { name: "Sunrise", kind: "WEBSITE" }); await page.goto(`${APP}/projects/${id}`);
    await page.getByLabel("Message").fill("Build a website for my bakery"); await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Wrote the home page").waitFor({ timeout: 60_000 }); await page.getByText("Checks passed", { exact: true }).waitFor(); const frame = page.frameLocator("iframe[title=Preview]"); await frame.getByRole("heading", { name: "Sunrise Bakery" }).waitFor(); await page.screenshot({ path: `${SHOTS}/workspace.png` });
    await page.getByRole("button", { name: "Edit", exact: true }).click(); await frame.locator("h1").click(); await page.getByLabel("Text", { exact: true }).fill("Moonlight Bakery"); await page.screenshot({ path: `${SHOTS}/visual-editor.png` }); await page.getByRole("button", { name: "Save text" }).click(); await frame.getByRole("heading", { name: "Moonlight Bakery" }).waitFor();
    await page.getByRole("button", { name: /^Undo/ }).click(); await frame.getByRole("heading", { name: "Sunrise Bakery" }).waitFor(); await page.getByRole("button", { name: /^Redo/ }).click(); await frame.getByRole("heading", { name: "Moonlight Bakery" }).waitFor();
    await page.getByRole("button", { name: "mobile" }).click(); await expect.poll(async () => Math.round((await page.locator("iframe[title=Preview]").boundingBox())!.width)).toBe(390); await page.getByRole("button", { name: "desktop" }).click();
    await page.getByRole("button", { name: "index.html" }).click(); const code = page.locator(".cm-content"); await code.waitFor(); await expect.poll(() => code.innerText()).toContain("Moonlight Bakery"); await code.click(); await page.keyboard.press("Control+End"); await page.keyboard.type("<!-- by hand -->"); await page.screenshot({ path: `${SHOTS}/code.png` }); await page.keyboard.press("Control+s"); await expect.poll(async () => (await u.file(id, "index.html")).text).toContain("by hand");
    await page.getByRole("tab", { name: "History" }).click(); await page.getByRole("button", { name: "Restore" }).first().waitFor(); await page.getByRole("button", { name: "Publish" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Publish" }).first().click(); const link = page.getByRole("dialog").getByRole("link", { name: "Open" }); await link.waitFor(); await page.screenshot({ path: `${SHOTS}/publish.png` });
    const live = await ctx.newPage(); await live.goto((await link.getAttribute("href"))!); expect(await live.locator("h1").innerText()).toBe("Moonlight Bakery"); await live.close();
  });
  it("shows a full-stack application running in the preview", async () => {
    const { id } = await u.ok("POST", "/projects", { name: "Clinic records", kind: "APP" }); await page.goto(`${APP}/projects/${id}`); await page.getByRole("button", { name: "Run", exact: true }).click(); await page.getByText("Building your application").waitFor(); await page.screenshot({ path: `${SHOTS}/app-building.png` });
    const frame = page.frameLocator("iframe[title=Preview]"); await frame.getByLabel("Email").waitFor({ timeout: 120_000 }); await page.screenshot({ path: `${SHOTS}/app.png` });
    // The application's own sign-in must work inside the preview frame.
    await frame.getByRole("button", { name: "Create an account instead" }).click(); await frame.getByLabel("Name").fill("Ama"); await frame.getByLabel("Email").fill("ama@example.com"); await frame.getByLabel("Password").fill("a long password"); await frame.getByLabel("Password").press("Enter"); await frame.getByRole("button", { name: "Sign out" }).first().waitFor(); await page.screenshot({ path: `${SHOTS}/app-signed-in.png` });
  });
  it.each(["dashboard", "billing", "account", "support", "admin"])("opens %s", async (p) => { await page.goto(`${APP}/${p}`); await page.locator("h1").waitFor(); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${SHOTS}/${p}.png`, fullPage: true }); });
  it("opens every admin section and project settings", async () => {
    await page.goto(`${APP}/admin`); for (const t of ["Users", "Projects", "Support", "Errors", "Payments", "Plans", "AI models", "Audit log", "Settings"]) { await page.getByRole("tab", { name: t }).click(); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${SHOTS}/admin-${t.replace(" ", "-").toLowerCase()}.png`, fullPage: true }); }
    const { projects } = await u.ok("GET", "/projects"); await page.goto(`${APP}/projects/${projects.find((p: { kind: string }) => p.kind === "WEBSITE").id}/settings`); await page.getByRole("heading", { name: "Integrations" }).waitFor(); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${SHOTS}/project-settings.png`, fullPage: true });
  });
  it.each([["phone", 390, 844], ["tablet", 820, 1180]])("fits a %s without sideways scrolling", async (name, width, height) => {
    const overflow: string[] = [], c = await open({ width, height }), p = await c.newPage(); watch(p); const { projects } = await u.ok("GET", "/projects"), id = projects.find((x: { kind: string }) => x.kind === "WEBSITE").id;
    for (const path of ["", "login", "dashboard", "billing", "account", "support", "admin", `projects/${id}`, `projects/${id}/settings`]) { await p.goto(`${APP}/${path}`); await p.waitForLoadState(path.startsWith("projects") ? "load" : "networkidle"); await p.waitForTimeout(400); const wide = await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth ? [] : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`).slice(0, 8)); overflow.push(...wide.map((w) => `${path}: ${w}`)); await p.screenshot({ path: `${SHOTS}/${name}-${path.split("/").map((x) => (x === id ? "project" : x)).join("-") || "landing"}.png` }); }
    await c.close(); expect(overflow).toEqual([]);
  });
  it("logs no browser errors", () => { expect([...new Set(problems)]).toEqual([]); });
});
