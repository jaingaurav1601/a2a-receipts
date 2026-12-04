// Reads the public registry of agentic sites and runs read-only, factual checks on each.
//   node tools/scan.mjs [registry.md] > data/scoreboard.json
// Fetches only public files a site publishes for agents (agent-manifest.json, its network files, links.json,
// attestation if any). 4 requests per site at most, 3 sites at a time, identifies itself. No scores that rank people:
// each check is a yes/no fact with the file it came from.
import fs from "node:fs";
import { lint } from "../dist/desk/lint.js";
const md = fs.readFileSync(process.argv[2] || "/tmp/aw/docs/agentic_websites.md", "utf8");
const sites = [...md.matchAll(/^\|(https?:\/\/[^|\s]+)\|([^|]*)\|([^|]*)\|/gm)].map((m) => ({ url: m[1], name: m[2].trim(), desc: m[3].trim() }));
const UA = { "User-Agent": "a2a-receipts-scan/0.1 (read-only; public agent files only; github.com/jaingaurav1601/a2a-receipts)" };
const ctl = () => AbortSignal.timeout(8000);
async function get(base, p, as = "json") {
  try { const r = await fetch(new URL(p, base), { headers: UA, signal: ctl(), cache: "no-store" });
    if (!r.ok) return { ok: false, status: r.status };
    const cors = r.headers.get("access-control-allow-origin");
    const body = as === "json" ? await r.json().catch(() => null) : await r.text();
    return { ok: body != null, status: r.status, cors, body };
  } catch (e) { return { ok: false, status: 0, err: String(e.message || e) }; }
}
async function check(site) {
  const base = site.url.endsWith("/") ? site.url : site.url + "/";
  const man = await get(base, "agent-manifest.json");
  const row = { name: site.name, url: site.url, checks: {}, findings: [], reachable: man.status !== 0 };
  const C = row.checks;
  C.manifest = !!man.ok;
  if (!man.ok) { row.findings.push({ sev: "error", msg: man.status ? `agent-manifest.json returned ${man.status}` : "site not reachable" }); return row; }
  C.cors = man.cors === "*" || !!man.cors;
  if (!C.cors) row.findings.push({ sev: "warning", msg: "agent-manifest.json has no CORS header, so browser-based agents on other origins cannot read it" });
  const m = man.body; const model = { base: base.replace(/\/$/, ""), manifest: m, networks: {}, links: null, bundle: null, attestation: null };
  const first = (m.networks || [])[0];
  if (first) { const n = await get(base, String(first.hocon || "").replace(/^\.\//, "")); if (n.ok) model.networks[first.name] = n.body; C.network = !!n.ok; } else C.network = false;
  const l = await get(base, "links.json"); model.links = l.ok ? l.body : null;
  if (m.coded_tools?.bundle) { const b = await get(base, String(m.coded_tools.bundle).replace(/^\.\//, ""), "text"); model.bundle = b.ok ? b.body : null; }
  // lint only the files we fetched (first network): skip findings about networks we did not read
  const issues = lint({ ...model, manifest: { ...m, networks: first ? [first] : [] } });
  const calls = new Set();
  for (const n of Object.values(model.networks)) for (const t of n.tools || []) for (const r of t.tools || []) { const u = typeof r === "string" ? r : r?.url; try { const o = new URL(u).origin; if (o !== new URL(base).origin) calls.add(o); } catch { /* not a url */ } }
  row.calls = [...calls]; row.description = site.desc; row.brand = m.brand || null; row.networks = (m.networks || []).map((x) => x.name);
  C.closed_peer_policy = m.peer_policy?.mode === "closed";
  C.peers_declared = Array.isArray(m.allowed_peers);
  C.sri_on_bundle = m.coded_tools?.bundle ? !!m.coded_tools.integrity : null;  // null: no bundle, not applicable
  C.no_secret_in_network = !issues.some((i) => /^secret_/.test(i.id));
  C.https_only = !issues.some((i) => /^http_/.test(i.id));
  C.signed_attestation = null; // not asked: attestation is our convention, not part of the profile
  C.links_json = !!model.links;
  for (const i of issues) if (i.severity !== "info") row.findings.push({ sev: i.severity, msg: i.message });
  const real = Object.entries(C).filter(([k, v]) => v !== null && k !== "signed_attestation");
  row.passed = real.filter(([, v]) => v).length; row.total = real.length;
  return row;
}
const out = []; let i = 0;
await Promise.all([0, 1, 2].map(async () => { while (i < sites.length) { const s = sites[i++]; out[sites.indexOf(s)] = await check(s); } }));
out.sort((a, b) => (b.passed ?? -1) / (b.total || 1) - (a.passed ?? -1) / (a.total || 1) || a.name.localeCompare(b.name));
console.log(JSON.stringify({ scanned_at: new Date().toISOString(), registry: "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md", method: "Read-only GET of each site's public agent files. Checks are facts about those files, not a quality ranking. A fail can mean a site does it another way.", count: out.length, sites: out }, null, 1));
