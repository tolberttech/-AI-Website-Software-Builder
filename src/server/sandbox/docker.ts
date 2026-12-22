import { spawn } from "node:child_process";

export type Exec = { code: number; output: string; timedOut: boolean };

/** Runs the docker CLI without a shell. Output is bounded; on timeout the CLI is killed (callers remove the container). */
export function docker(args: string[], opts: { input?: Uint8Array; timeoutMs?: number; maxOutput?: number; onOutput?: (s: string) => void; env?: Record<string, string> } = {}): Promise<Exec> {
  const max = opts.maxOutput ?? 200_000;
  return new Promise((resolve, reject) => {
    const p = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...opts.env } });
    let output = "", timedOut = false;
    const take = (d: Buffer) => {
      const s = d.toString();
      opts.onOutput?.(s);
      output += s;
      if (output.length > max * 1.5) output = `${output.slice(0, max * 0.3)}\n… output shortened …\n${output.slice(-max * 0.7)}`;
    };
    p.stdout.on("data", take); p.stderr.on("data", take);
    const timer = setTimeout(() => { timedOut = true; p.kill("SIGKILL"); }, opts.timeoutMs ?? 30_000);
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => { clearTimeout(timer); resolve({ code: timedOut ? 124 : code ?? 1, output, timedOut }); });
    p.stdin.on("error", () => {});
    p.stdin.end(opts.input ? Buffer.from(opts.input) : undefined);
  });
}
export async function must(args: string[], opts?: Parameters<typeof docker>[1]) {
  const r = await docker(args, opts);
  if (r.code !== 0) throw new Error(`docker ${args[0]} failed: ${r.output.slice(-1500)}`);
  return r.output.trim();
}

/** Minimal ustar writer: regular files only, all owned by uid 1000. */
export function tar(files: Iterable<[string, Uint8Array]>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, data] of files) {
    const h = Buffer.alloc(512);
    let base = name, prefix = "";
    if (Buffer.byteLength(name) > 100) {
      const cut = name.indexOf("/", Math.max(0, name.length - 100));
      if (cut < 0 || Buffer.byteLength(name.slice(0, cut)) > 155 || Buffer.byteLength(name.slice(cut + 1)) > 100) throw new Error(`File path is too long: ${name}`);
      prefix = name.slice(0, cut); base = name.slice(cut + 1);
    }
    h.write(base, 0); h.write("0000644\0", 100); h.write("0001750\0", 108); h.write("0001750\0", 116);
    h.write(data.length.toString(8).padStart(11, "0") + "\0", 124); h.write("00000000000\0", 136);
    h.write("        ", 148); h.write("0", 156); h.write("ustar\x0000", 257); h.write(prefix, 345);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h, Buffer.from(data), Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
