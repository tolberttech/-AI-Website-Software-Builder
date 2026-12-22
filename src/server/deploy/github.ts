import { slugify } from "@/lib/paths";
import { http } from "./index";

const API = process.env.GITHUB_API ?? "https://api.github.com";

/** Commits all files to the user's repository on top of its history. Creates a private repository the first time. */
export async function pushToGithub(c: { projectId: string; name: string; files: Map<string, Buffer>; token: string; log: (s: string) => void; previousId?: string; message: string }) {
  const gh = (path: string, method = "GET", json?: unknown) => http(`${API}${path}`, { token: c.token, method, json, headers: { accept: "application/vnd.github+json" } });
  let repo = c.previousId;
  if (repo) await gh(`/repos/${repo}`).catch(() => { repo = undefined; });
  if (!repo) {
    const made = await gh("/user/repos", "POST", { name: `${slugify(c.name)}-${c.projectId.slice(-5)}`, private: true, auto_init: true, description: "Built with AI Builder Africa" });
    repo = made.full_name as string;
    c.log(`Created private repository ${repo}`);
  }
  const { default_branch: branch } = await gh(`/repos/${repo}`);
  const parent = (await gh(`/repos/${repo}/git/ref/heads/${branch}`)).object.sha as string;
  const entries = [...c.files], tree: object[] = [];
  for (let i = 0; i < entries.length; i += 8) {
    tree.push(...(await Promise.all(entries.slice(i, i + 8).map(async ([path, d]) => ({ path, mode: "100644", type: "blob", sha: (await gh(`/repos/${repo}/git/blobs`, "POST", { content: d.toString("base64"), encoding: "base64" })).sha })))));
  }
  c.log(`Uploaded ${entries.length} files`);
  const t = await gh(`/repos/${repo}/git/trees`, "POST", { tree });
  const commit = await gh(`/repos/${repo}/git/commits`, "POST", { message: c.message, tree: t.sha, parents: [parent] });
  // Not forced, so earlier commits, including ones made on GitHub, stay in the history.
  await gh(`/repos/${repo}/git/refs/heads/${branch}`, "PATCH", { sha: commit.sha, force: false });
  return { url: `https://github.com/${repo}`, externalId: repo };
}

export async function downloadRepo(repo: string, token?: string): Promise<Buffer> {
  const r = await fetch(`${API}/repos/${repo}/zipball`, { headers: { accept: "application/vnd.github+json", "user-agent": "ai-builder", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(r.status === 404 ? "Repository not found. For a private repository, connect GitHub first." : `GitHub replied ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 60_000_000) throw new Error("The repository is larger than 60 MB");
  return b;
}
