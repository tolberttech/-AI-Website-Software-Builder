import JSZip from "jszip";
import { cleanPath, MAX_FILE, MAX_FILES } from "@/lib/paths";
import { ApiError } from "../errors";
import type { Write } from "./files";

export async function makeZip(files: Map<string, Buffer>) {
  const z = new JSZip();
  for (const [p, d] of files) z.file(p, d);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Reads an uploaded project. Sizes are counted while inflating, so a zip bomb stops early. */
export async function readZip(data: Buffer): Promise<{ writes: Write[]; skipped: string[] }> {
  const z = await JSZip.loadAsync(data).catch(() => { throw new ApiError(400, "This is not a valid zip file"); });
  let entries = Object.values(z.files).filter((f) => !f.dir && !/(^|\/)(__MACOSX|\.DS_Store|node_modules|\.git|\.next|dist|vendor|__pycache__|\.venv)(\/|$)/.test(f.name));
  if (entries.length > MAX_FILES) throw new ApiError(413, `The project has more than ${MAX_FILES} files`);
  // Exports from GitHub and most tools wrap everything in one folder.
  const top = entries[0]?.name.split("/")[0], strip = entries.length && entries.every((f) => f.name.startsWith(`${top}/`)) ? top!.length + 1 : 0;
  const writes: Write[] = [], skipped: string[] = [];
  let total = 0;
  for (const f of entries) {
    let path: string;
    try { path = cleanPath(f.name.slice(strip)); } catch { skipped.push(f.name.slice(strip)); continue; }
    const parts: Buffer[] = []; let size = 0, big = false;
    await new Promise<void>((ok, no) => {
      const s = f.nodeStream("nodebuffer") as NodeJS.ReadableStream & { destroy?: () => void };
      s.on("data", (c: Buffer) => {
        size += c.length; total += c.length;
        if (total > 100_000_000) { s.pause(); no(new ApiError(413, "The project is larger than 100 MB when unpacked")); }
        else if (size > MAX_FILE) { big = true; s.pause(); ok(); } else parts.push(c);
      });
      s.on("end", () => ok()); s.on("error", () => no(new ApiError(400, "The zip file is damaged")));
    });
    if (big) skipped.push(path); else writes.push({ path, content: Buffer.concat(parts) });
  }
  entries = [];
  if (!writes.length) throw new ApiError(400, "No usable files were found");
  return { writes, skipped };
}
export function guessRuntime(paths: string[]) {
  const has = (p: string) => paths.includes(p);
  if (has("package.json")) return "NODE" as const;
  if (has("requirements.txt") || has("manage.py") || has("app.py")) return "PYTHON" as const;
  if (has("composer.json") || paths.some((p) => p.endsWith(".php"))) return "PHP" as const;
  return "STATIC" as const;
}
