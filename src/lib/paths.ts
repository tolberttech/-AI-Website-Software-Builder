export const MAX_FILE = 5 * 1024 * 1024;
export const MAX_FILES = 1500;

const RESERVED = /(^|\/)(node_modules|\.git|\.next|vendor|__pycache__|\.venv)(\/|$)/;
// These can make a package manager run code or fetch from elsewhere during the networked install step.
const FORBIDDEN = /(^|\/)(\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.cjs|pip\.conf|\.pypirc|auth\.json|\.env(\.(local|production|development))?)$/i;

/** Validates a project-relative path; throws with a message fit for users and the AI. */
export function cleanPath(input: string): string {
  const p = input.replace(/\\/g, "/").replace(/^(\.?\/)+/, "").normalize("NFC");
  if (!p || p.length > 240 || p.endsWith("/")) throw new Error(`Invalid file path: ${input.slice(0, 80)}`);
  if (/[\x00-\x1f\x7f<>:"|?*]/.test(p)) throw new Error(`File path has unsupported characters: ${p.slice(0, 80)}`);
  if (p.split("/").some((s) => s === "" || s === "." || s === "..")) throw new Error(`File path must stay inside the project: ${p.slice(0, 80)}`);
  if (RESERVED.test(p)) throw new Error(`${p} is in a generated or reserved folder`);
  if (FORBIDDEN.test(p)) throw new Error(`${p} is not allowed. Use project environment variables for settings and secrets.`);
  return p;
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json", xml: "application/xml", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", webmanifest: "application/manifest+json",
};
export const contentType = (path: string) => TYPES[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
export const isText = (path: string) => !/\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|pdf|mp[34]|webm|zip|gz|wasm)$/i.test(path);
export const slugify = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
