import { parse, type DefaultTreeAdapterTypes as T } from "parse5";
import postcss from "postcss";
import { transform } from "esbuild";
import { posix } from "node:path";

export type Problem = { path: string; line?: number; message: string; severity: "error" | "warning" };
type El = T.Element;

export function* elements(node: T.ParentNode | T.Document): Generator<El> {
  for (const c of node.childNodes) if ("tagName" in c) { yield c; yield* elements(c.tagName === "template" ? (c as T.Template).content : c); }
}
export const attr = (el: El, name: string) => el.attrs.find((a) => a.name === name)?.value;

function resolveRef(from: string, ref: string, files: Map<string, Buffer>): boolean {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(ref) || !ref.trim() || ref.startsWith("/__forms/")) return true;
  let p: string;
  try { p = decodeURIComponent(ref.split(/[?#]/)[0]); } catch { return false; }
  if (!p) return true;
  p = p.startsWith("/") ? p.slice(1) : posix.join(posix.dirname(from), p);
  p = posix.normalize(p).replace(/^\.\/?$/, "").replace(/\/$/, "");
  return [p, `${p}.html`, p ? `${p}/index.html` : "index.html"].some((x) => files.has(x));
}

/** Checks that need no execution. `runtime` STATIC also checks pages and links. */
export async function validateStatic(files: Map<string, Buffer>, runtime: string): Promise<Problem[]> {
  const out: Problem[] = [];
  const add = (path: string, message: string, line?: number, severity: Problem["severity"] = "error") => out.push({ path, message, line, severity });
  if (runtime === "STATIC" && !files.has("index.html")) add("index.html", "The website has no index.html home page");

  for (const [path, data] of files) {
    const ext = path.split(".").pop()!.toLowerCase();
    if (ext === "json") {
      try { JSON.parse(data.toString()); } catch (e) { add(path, `Invalid JSON: ${(e as Error).message}`); }
    } else if (["js", "mjs", "cjs", "jsx", "ts", "tsx"].includes(ext)) {
      try { await transform(data.toString(), { loader: ext === "ts" ? "ts" : ext === "tsx" ? "tsx" : "jsx", logLevel: "silent" }); }
      catch (e) { for (const x of (e as { errors?: { text: string; location?: { line: number } }[] }).errors ?? []) add(path, x.text, x.location?.line); }
    } else if (ext === "css") {
      try {
        postcss.parse(data.toString()).walkDecls((d) => {
          for (const m of d.value.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) if (runtime === "STATIC" && !resolveRef(path, m[2], files)) add(path, `Missing file: ${m[2]}`, d.source?.start?.line);
        });
      } catch (e) { const x = e as { reason?: string; line?: number }; add(path, x.reason ?? String(e), x.line); }
    } else if (ext === "html" && runtime === "STATIC") {
      const doc = parse(data.toString(), { sourceCodeLocationInfo: true });
      let title = false, viewport = false;
      const ids = new Set<string>();
      for (const el of elements(doc)) {
        const line = el.sourceCodeLocation?.startLine;
        if (el.tagName === "title") title = true;
        if (el.tagName === "meta" && attr(el, "name") === "viewport") viewport = true;
        const id = attr(el, "id");
        if (id) { if (ids.has(id)) add(path, `Duplicate id "${id}"`, line, "warning"); ids.add(id); }
        if (el.tagName === "img" && attr(el, "alt") === undefined) add(path, "Image has no alt text", line, "warning");
        const ref = attr(el, el.tagName === "a" || el.tagName === "link" ? "href" : "src");
        if (ref !== undefined && ["a", "link", "img", "script", "source", "iframe", "video"].includes(el.tagName) && !resolveRef(path, ref, files))
          add(path, `Broken ${el.tagName === "a" ? "link" : "reference"}: ${ref}`, line);
      }
      if (!title) add(path, "Page has no <title>", undefined, "warning");
      if (!viewport) add(path, "Page has no viewport meta tag, so it will not adapt to phones", undefined, "warning");
    }
  }
  return out;
}

const SEMVER = /^(npm:(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*@)?[\^~<>=v\s\d.*xX|a-z+-]*$/i;
/** Every key with a text value, at any depth. */
function strings(data: Buffer, bad: (path: string, message: string) => void, path: string): [string, string][] {
  const out: [string, string][] = [];
  const walk = (o: unknown) => { for (const [k, v] of Object.entries((o ?? {}) as object)) if (typeof v === "string") out.push([k, v]); else if (typeof v === "object") walk(v); };
  try { walk(JSON.parse(data.toString())); } catch { bad(path, "Invalid JSON"); }
  return out;
}
/** Refuses dependency sources other than the public registries: the install step has network access. */
export function checkDependencies(files: Map<string, Buffer>): Problem[] {
  const out: Problem[] = [];
  const bad = (path: string, message: string) => out.push({ path, message, severity: "error" });
  for (const [path, data] of files) {
    const name = path.split("/").pop()!;
    if (name === "package.json") {
      let pkg: Record<string, unknown>;
      try { pkg = JSON.parse(data.toString()); } catch { bad(path, "Invalid JSON"); continue; }
      const walk = (o: unknown, field: string) => {
        for (const [k, v] of Object.entries((o ?? {}) as object)) {
          if (typeof v === "object") walk(v, field);
          else if (typeof v !== "string" || !SEMVER.test(v) || v.includes("/") && !v.startsWith("npm:")) bad(path, `${field}: ${k} must use a version from the npm registry, not "${v}"`);
        }
      };
      for (const f of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"]) walk(pkg[f], f);
      if (pkg.workspaces) bad(path, "npm workspaces are not supported in the sandbox");
    } else if (name === "package-lock.json" || name === "npm-shrinkwrap.json") {
      // Read as JSON, not as text: escaped key names would pass a text search.
      const outside = strings(data, bad, path).find(([k, v]) => (k === "resolved" && !v.startsWith("https://registry.npmjs.org/")) || (k === "version" && !/^[\w.+-]*$/.test(v) && !v.startsWith("npm:")));
      if (outside) bad(path, `Lockfile points outside the npm registry: ${outside[1].slice(0, 100)}`);
    } else if (name === "composer.lock") {
      const outside = strings(data, bad, path).find(([k, v]) => k === "url" && /^[a-z+]+:|^[/.]|@/i.test(v) && !/^https:\/\/(api\.github\.com\/repos|codeload\.github\.com|github\.com)\//.test(v));
      if (outside) bad(path, `Lockfile points outside the public package sources: ${outside[1].slice(0, 100)}`);
    } else if (/^requirements.*\.txt$/.test(name)) {
      for (const l of data.toString().split("\n").map((x) => x.replace(/(^|\s)#.*/, "").trim()).filter(Boolean))
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*(\[[\w,\s-]+\])?\s*([<>=!~]=?[^@/\\]*)?$/.test(l)) bad(path, `Unsupported requirement: ${l.slice(0, 80)}`);
    } else if (name === "composer.json") {
      try { if (JSON.parse(data.toString()).repositories) bad(path, "Custom composer repositories are not allowed"); } catch { bad(path, "Invalid JSON"); }
    }
  }
  return out;
}

/** Statements that can destroy stored data. */
export function destructiveSql(sql: string): string | null {
  const s = sql.replace(/'(?:[^']|'')*'|--.*$|\/\*[\s\S]*?\*\//gm, (m) => (m[0] === "'" ? "''" : " ")); // One pass, so "--" inside a string hides nothing.
  for (const st of s.split(";")) {
    const t = st.replace(/\s+/g, " ").trim();
    if (/\bdrop (table|schema|database|column|owned)\b/i.test(t) || /\btruncate\b/i.test(t) || /\balter table\b.*\bdrop (?!constraint|default|not null|index)/i.test(t)
      || (/\bdelete from\b/i.test(t) && !/\bwhere\b/i.test(t)) || (/^update\b.*=\s*null\b/i.test(t) && !/\bwhere\b/i.test(t)) || /\balter column\b.*\btype\b/i.test(t)) return t.slice(0, 160);
  }
  return null;
}
