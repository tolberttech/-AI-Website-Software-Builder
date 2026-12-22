// Trusted sidecar, run next to an untrusted app container.
// 1. Exposes the app's TCP port as a unix socket for the gateway.
// 2. Offers an outbound CONNECT proxy limited to ALLOW_HOSTS (exact names, port 443).
const net = require("node:net"), http = require("node:http"), fs = require("node:fs"), dns = require("node:dns");
const [port, allow] = [Number(process.env.APP_PORT), new Set((process.env.ALLOW_HOSTS || "").split(",").filter(Boolean))];
const SOCK = "/sock/app.sock";
try { fs.unlinkSync(SOCK); } catch {}
const pipe = (a, b) => { a.pipe(b); b.pipe(a); const end = () => { a.destroy(); b.destroy(); }; a.on("error", end); b.on("error", end); a.on("close", end); b.on("close", end); };
const s = net.createServer((c) => { c.on("error", () => {}); pipe(c, net.connect(port, "app")); });
s.maxConnections = 200;
s.listen(SOCK, () => fs.chmodSync(SOCK, 0o666));
const isPrivate = (ip) => /^(0|10|127|169\.254|192\.168|22[4-9]|23\d|24\d|25[0-5])\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
if (allow.size) {
  const p = http.createServer((q, r) => { r.writeHead(405); r.end("CONNECT only"); });
  p.on("connect", (q, c, head) => {
    c.on("error", () => {});
    const [host, prt] = q.url.split(":");
    const deny = (why) => { console.log("blocked", q.url, why); c.end("HTTP/1.1 403 Forbidden\r\n\r\n"); };
    if (prt !== "443" || !allow.has(host.toLowerCase())) return deny("host is not enabled for this project");
    dns.lookup(host, { family: 4 }, (e, ip) => {
      if (e || isPrivate(ip)) return deny("cannot resolve");
      const u = net.connect(443, ip, () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); u.write(head); pipe(c, u); });
      u.on("error", () => c.destroy());
    });
  });
  p.listen(3128);
}
