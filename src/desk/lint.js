// Lint and repair for agentic sites. Pure: works on a model {base, manifest, networks, links, bundle}.
// Runs in the browser (workbench) and in Node (tests).
import { sha384b64 } from "./trust/trust.js";

const SECRET = /(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._-]{16,}|otk_[A-Za-z0-9_]{12,}|password\s*[:=]\s*\S+)/;
const LOOP = ["localhost", "127.0.0.1", "[::1]"];
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };
const isUrl = (s) => typeof s === "string" && /^https?:\/\//i.test(s);

export function lint(model) {
  const issues = [];
  const add = (id, severity, where, message, fix = null) => issues.push({ id, severity, where, message, fix });
  const m = model.manifest;
  if (!m) { add("manifest_missing", "error", "agent-manifest.json", "The site publishes no readable agent-manifest.json."); return issues; }
  for (const f of ["brand", "networks", "llm_router", "allowed_peers", "peer_policy"]) {
    if (m[f] === undefined) {
      const def = { brand: m.networks?.[0]?.name || "Agent site", llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" }, allowed_peers: [], peer_policy: { mode: "closed", deny_origins: [], note: "Closed by default." }, networks: [] }[f];
      add("manifest_field_" + f, "error", "agent-manifest.json", `Manifest has no "${f}".`, f === "networks" ? null : { kind: "set_manifest", path: f, value: def });
    }
  }
  if (m.peer_policy && m.peer_policy.mode !== "closed") add("peer_policy_open", "warning", "agent-manifest.json", `peer_policy.mode is "${m.peer_policy.mode}". A closed policy that lists origins is safer.`, { kind: "set_manifest", path: "peer_policy.mode", value: "closed" });
  const entries = m.networks || [];
  if (!entries.length) add("no_networks", "error", "agent-manifest.json", "The manifest lists no networks.");
  const allowed = new Set((m.allowed_peers || []).map(originOf).filter(Boolean));
  for (const e of entries) {
    const net = model.networks?.[e.name];
    if (!e.name || !e.front_man || !e.hocon) add("entry_fields_" + e.name, "error", "agent-manifest.json", `A network entry is missing name, front_man or hocon (${e.name || "unnamed"}).`);
    if (!net) { add("network_unreadable_" + e.name, "error", e.hocon || e.name, `The network file for ${e.name} could not be read.`); continue; }
    const tools = net.tools || [];
    const byName = new Map(tools.map((t) => [t.name, t]));
    if (!byName.has(e.front_man)) add("front_missing_" + e.name, "error", e.hocon, `front_man "${e.front_man}" is not an agent in the network.`);
    const qs = net.metadata?.sample_queries || [];
    if (JSON.stringify(qs) !== JSON.stringify(e.sample_queries || [])) add("queries_" + e.name, "warning", "agent-manifest.json", "Manifest sample_queries differ from the network's metadata.sample_queries.", { kind: "set_manifest", path: `networks.${entries.indexOf(e)}.sample_queries`, value: qs });
    const labels = net.link_labels || {};
    for (const t of tools) {
      if (!t.function?.description) add(`desc_${t.name}`, "warning", e.hocon, `Tool "${t.name}" has no description, so a caller's model cannot tell when to use it.`, { kind: "set_network", network: e.name, path: `tools.${tools.indexOf(t)}.function`, value: { ...(t.function || {}), description: `Handles ${String(t.name).replace(/_/g, " ")} requests for this site.` } });
      if (t.instructions && SECRET.test(t.instructions)) add(`secret_${t.name}`, "error", e.hocon, `Instructions of "${t.name}" contain what looks like a secret (key, token or password). Network files are public.`, { kind: "redact_instructions", network: e.name, tool: t.name });
      for (const s of t.allow?.to_downstream?.sly_data || []) if (s === "*") add(`sly_star_${t.name}`, "warning", e.hocon, `"${t.name}" passes every sly_data field downstream ("*"). List the fields.`);
      for (const ref of t.tools || []) {
        const url = typeof ref === "string" ? ref : ref?.url;
        if (!isUrl(url)) continue;
        const o = originOf(url);
        const host = new URL(url).hostname;
        if (new URL(url).protocol === "http:" && !LOOP.includes(host)) add(`http_${url}`, "error", e.hocon, `${url} uses plain http on a non-loopback host.`, { kind: "https_url", network: e.name, from: url });
        if (o && o !== originOf(model.base) && !allowed.has(o)) add(`peer_not_allowed_${o}`, "error", "agent-manifest.json", `The network calls ${o} but allowed_peers does not list it.`, { kind: "allow_peer", origin: o });
        if (!(url in labels) && typeof ref === "string") add(`label_${url}`, "warning", e.hocon, `No link_labels entry for ${url}, so the consent card shows only a host.`, { kind: "set_label", network: e.name, url, value: String(url.split("/").pop()).replace(/_/g, " ") });
      }
    }
  }
  const cm = m.coded_tools;
  if (cm?.bundle) {
    if (model.bundle == null) add("bundle_unreadable", "error", cm.bundle, "The coded-tool bundle declared in the manifest could not be read.");
    else {
      if (/(^|[\n;])\s*import\b[\s"'{*]|\bimport\s*[(.]/.test(model.bundle)) add("bundle_imports", "error", cm.bundle, "The bundle contains import statements. The sandbox needs a self-contained module.");
      if (!cm.integrity) add("bundle_no_sri", "error", "agent-manifest.json", "coded_tools has no integrity digest, so a swapped bundle would run.", { kind: "compute_sri" });
    }
  }
  if (!model.links) add("links_missing", "warning", "links.json", "No links.json.", { kind: "set_links" });
  else for (const e of entries) if (!(model.links.networks || {})[e.name]) add("links_net_" + e.name, "warning", "links.json", `links.json has no entry for network ${e.name}.`, { kind: "set_links" });
  if (!model.attestation) add("no_attestation", "info", ".well-known/a2a-receipts.<network>.json", "No signed attestation. Callers that pin your key cannot tell whether your network file changed after you published it.");
  return issues;
}

export async function applyFixes(model, issues) {
  const m = JSON.parse(JSON.stringify(model));
  const setPath = (obj, p, v) => { const k = p.split("."); let o = obj; k.slice(0, -1).forEach((x) => { if (o[x] === undefined) o[x] = {}; o = o[x]; }); o[k.at(-1)] = v; };
  const applied = [];
  for (const i of issues) {
    const f = i.fix; if (!f) continue;
    if (f.kind === "set_manifest") setPath(m.manifest, f.path, f.value);
    else if (f.kind === "set_network") setPath(m.networks[f.network], f.path, f.value);
    else if (f.kind === "set_label") { const n = m.networks[f.network]; n.link_labels = n.link_labels || {}; n.link_labels[f.url] = f.value; }
    else if (f.kind === "allow_peer") { m.manifest.allowed_peers = [...new Set([...(m.manifest.allowed_peers || []), f.origin])]; }
    else if (f.kind === "https_url") {
      const to = f.from.replace(/^http:/, "https:");
      const net = m.networks[f.network];
      for (const t of net.tools) t.tools = (t.tools || []).map((r) => (r === f.from ? to : r));
      if (net.link_labels?.[f.from]) { net.link_labels[to] = net.link_labels[f.from]; delete net.link_labels[f.from]; }
      m.manifest.allowed_peers = (m.manifest.allowed_peers || []).map((o) => (o === new URL(f.from).origin ? new URL(to).origin : o));
    } else if (f.kind === "redact_instructions") {
      const t = m.networks[f.network].tools.find((x) => x.name === f.tool);
      t.instructions = t.instructions.replace(new RegExp(SECRET.source, "g"), "[removed]");
    } else if (f.kind === "compute_sri") m.manifest.coded_tools.integrity = await sha384b64(m.bundle);
    else if (f.kind === "set_links") { m.links = m.links || { version: 1, networks: {} }; for (const e of m.manifest.networks || []) m.links.networks[e.name] = m.links.networks[e.name] || {}; }
    else continue;
    applied.push(i.id);
  }
  return { model: m, applied };
}

export async function loadModel(base) {
  base = base.replace(/\/$/, "");
  const get = async (p, as = "json") => { try { const r = await fetch(`${base}/${p}`, { cache: "no-store" }); if (!r.ok) return null; return as === "json" ? await r.json() : await r.text(); } catch { return null; } };
  const manifest = await get("agent-manifest.json");
  const model = { base, manifest, networks: {}, links: await get("links.json"), bundle: null, attestation: null };
  for (const e of manifest?.networks || []) {
    const net = await get(String(e.hocon || "").replace(/^\.\//, ""));
    if (net) model.networks[e.name] = net;
    if (!model.attestation) model.attestation = await get(`.well-known/a2a-receipts.${e.name}.json`);
  }
  if (manifest?.coded_tools?.bundle) model.bundle = await get(String(manifest.coded_tools.bundle).replace(/^\.\//, ""), "text");
  return model;
}

// Apply fixes until nothing more can be fixed (one fix can reveal another, such as http to https).
export async function repair(model) {
  let cur = model, applied = [];
  for (let round = 0; round < 4; round++) {
    const r = await applyFixes(cur, lint(cur));
    if (!r.applied.length) break;
    cur = r.model; applied = applied.concat(r.applied);
  }
  return { model: cur, applied };
}
