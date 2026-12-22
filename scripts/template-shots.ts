/** Regenerates public/templates/*.webp from the website templates: `npx tsx scripts/template-shots.ts`. */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { contentType } from "../src/lib/paths";
import { templateList, websiteTemplate } from "../src/server/projects/templates";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const NAMES: Record<string, string> = { business: "Kestrel Advisory", corporate: "Baobab Holdings", ngo: "Clear Water Trust", education: "Open Skills Centre", school: "Hillside School", hospital: "Riverside Clinic", church: "Grace Chapel", portfolio: "Nia Studio", blog: "Field Notes", shop: "Loom & Clay", landing: "Fieldbook", news: "The Morning Post", hotel: "Palm Bay Hotel", restaurant: "Mama Efua's", realestate: "Keystone Homes" };
mkdirSync("public/templates", { recursive: true });
const browser = await chromium.launch();
await Promise.all(templateList().map(async ({ id }) => {
  const name = NAMES[id], files = new Map(websiteTemplate(id, name)!.map((f) => [f.path, f.content!]));
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.route("**/*", (r) => { const p = new URL(r.request().url()).pathname.slice(1) || "index.html", c = files.get(p); return c ? r.fulfill({ body: Buffer.from(c), contentType: contentType(p) }) : r.fulfill({ status: 404 }); });
  await page.goto("http://template.test/");
  writeFileSync(`public/templates/${id}.webp`, await sharp(await page.screenshot()).resize(960).webp({ quality: 80 }).toBuffer());
  await page.close();
}));
await browser.close();
