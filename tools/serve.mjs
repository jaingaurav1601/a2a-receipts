// Static server for dist/<site> on the local ports in sites.json, honouring _headers.
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../dist");
const sites = JSON.parse(fs.readFileSync(path.resolve(root, "../sites.json"), "utf8")).local;
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".txt": "text/plain", ".woff2": "font/woff2" };
for (const [name, url] of Object.entries(sites)) {
  const dir = path.join(root, name); if (!fs.existsSync(dir)) continue;
  const rules = []; let cur = null;
  for (const line of fs.readFileSync(path.join(dir, "_headers"), "utf8").split("\n")) {
    if (/^\S/.test(line) && line.trim()) { cur = { pat: line.trim(), h: {} }; rules.push(cur); } else if (cur && line.trim()) { const [k, ...v] = line.trim().split(":"); cur.h[k.trim()] = v.join(":").trim(); }
  }
  http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
    const f = path.join(dir, p);
    const h = {};
    for (const r of rules) if (r.pat === "/*" || r.pat === p) Object.assign(h, r.h);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, h); return res.end("not found"); }
    res.writeHead(200, { ...h, "Content-Type": types[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(f).pipe(res);
  }).listen(Number(new URL(url).port), "127.0.0.1");
}
console.log("serving", Object.values(sites).join(" "));
