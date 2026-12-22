import { z } from "zod";

/** `aib.json` at the project root tells the sandbox how to run a project. */
const Config = z.object({
  build: z.string().max(500).optional(),
  test: z.string().max(500).optional(),
  start: z.string().min(1).max(500),
  port: z.number().int().min(1024).max(65535).default(3000),
  healthPath: z.string().startsWith("/").max(200).default("/"),
  database: z.boolean().default(false),
});
export type SandboxConfig = z.infer<typeof Config>;

export function readConfig(files: Map<string, Buffer>): SandboxConfig {
  const raw = files.get("aib.json");
  if (raw) {
    const r = Config.safeParse(JSON.parse(raw.toString()));
    if (!r.success) throw new Error(`aib.json is invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    return r.data;
  }
  const pkg = files.get("package.json");
  if (pkg) {
    const p = JSON.parse(pkg.toString()) as { scripts?: Record<string, string> };
    if (p.scripts?.start) return Config.parse({ start: "npm start", build: p.scripts.build && "npm run build", test: p.scripts.test && "npm test" });
  }
  throw new Error('Add an aib.json file that says how to run this project, for example {"start":"node server.js","port":3000}');
}
