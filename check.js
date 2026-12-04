import { lint, loadModel } from "./lint.js";
import { loadOrCreateVisitorKey, signText, verifyText, canon, sha256 } from "./trust/trust.js";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sb = await (await fetch("data/scoreboard.json")).json();
const host = (u) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
const calledBy = {};
for (const s of sb.sites) for (const o of s.calls || []) (calledBy[o] ||= []).push(s.name);

// ---- check any site ----
const NAMES = { manifest: "Publishes agent-manifest.json", cors: "CORS lets other origins read it", network: "Network file readable", closed_peer_policy: "Peer policy is closed", peers_declared: "Declares allowed peers", sri_on_bundle: "Pins its code bundle (SRI)", no_secret_in_network: "No secret in network file", https_only: "Calls only https", links_json: "links.json present" };
function facts(model, issues, cors) {
  const m = model.manifest || {};
  const calls = new Set();
  for (const n of Object.values(model.networks)) for (const t of n.tools || []) for (const r of t.tools || []) { const u = typeof r === "string" ? r : r?.url; try { const o = new URL(u).origin; if (o !== new URL(model.base).origin) calls.add(o); } catch { /* skip */ } }
  const C = { manifest: !!model.manifest, cors, network: Object.keys(model.networks).length > 0, closed_peer_policy: m.peer_policy?.mode === "closed", peers_declared: Array.isArray(m.allowed_peers), sri_on_bundle: m.coded_tools?.bundle ? !!m.coded_tools.integrity : null, no_secret_in_network: !issues.some((i) => /^secret_/.test(i.id)), https_only: !issues.some((i) => /^http_/.test(i.id)), links_json: !!model.links };
  return { checks: C, calls: [...calls], networks: (m.networks || []).map((n) => n.name) };
}
async function run(url) {
  url = url.trim(); if (!/^https?:\/\//.test(url)) url = "https://" + url;
  $("#url").value = url; $("#out").innerHTML = '<p class="note">Reading…</p>';
  const base = url.replace(/\/$/, "");
  let cors = false; try { const r = await fetch(base + "/agent-manifest.json", { cache: "no-store" }); cors = r.ok; } catch { cors = false; }
  if (!cors) { $("#out").innerHTML = `<div class="rc deny"><span class="badge b-deny">cannot read</span> ${esc(base)}/agent-manifest.json could not be fetched from a browser. Either it does not exist or it does not allow other origins (CORS). A browser-based agent on another origin cannot use this site either.</div>`; window.__check = { ready: true, cors: false }; return; }
  const model = await loadModel(base); const issues = lint(model); const f = facts(model, issues, cors);
  const report = { v: "a2a-trust-check/1", url: base, checked_at: new Date().toISOString(), checks: f.checks, calls: f.calls, networks: f.networks, findings: issues.filter((i) => i.severity !== "info").map((i) => ({ severity: i.severity, where: i.where, message: i.message })), method: "Browser read of the site's public agent files. Facts about those files only." };
  const key = await loadOrCreateVisitorKey("a2a-trust-check"); const text = canon(report);
  const signed = { report, report_sha256: await sha256(text), signer: key.pub, sig: await signText(key.pair.privateKey, text) };
  $("#out").innerHTML = `<h3>${esc(host(base))}</h3><table><tbody>${Object.entries(f.checks).map(([k, v]) => `<tr><td>${esc(NAMES[k])}</td><td>${v === null ? '<span class="note">not applicable (no bundle)</span>' : v ? '<span class="badge b-allow">yes</span>' : '<span class="badge b-withheld">no</span>'}</td></tr>`).join("")}</tbody></table>
  <p><b>Calls other origins:</b> ${f.calls.length ? f.calls.map((c) => `<code>${esc(host(c))}</code>`).join(" ") : "none"}</p>
  ${report.findings.length ? report.findings.map((i) => `<div class="rc ${i.severity === "error" ? "deny" : "withheld"}"><span class="badge b-${i.severity === "error" ? "deny" : "withheld"}">${i.severity}</span> <code>${esc(i.where)}</code><div class="why">${esc(i.message)}</div></div>`).join("") : '<p><span class="ok">No lint findings.</span></p>'}
  <div class="row"><button id="dl">Download signed report</button><button id="vr">Verify it again</button><span class="note" id="vr-out"></span></div><small class="mono">signed by your key ${esc(key.pub.slice(0, 16))}…</small>`;
  $("#dl").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(signed, null, 2)], { type: "application/json" })); a.download = "a2a-trust-report.json"; a.click(); };
  $("#vr").onclick = async () => { const ok = await verifyText(signed.signer, canon(signed.report), signed.sig); const bad = await verifyText(signed.signer, canon({ ...signed.report, url: "https://tampered.example" }), signed.sig); $("#vr-out").textContent = `Signature on the report: ${ok ? "valid" : "INVALID"}. The same report with the URL edited: ${bad ? "valid (bug)" : "rejected"}.`; };
  window.__check = { ready: true, cors: true, checks: f.checks, calls: f.calls.length, findings: report.findings.length, signed: await verifyText(signed.signer, text, signed.sig) };
}
$("#go").onclick = () => run($("#url").value);
$("#presets").innerHTML = ["https://a2a-receipts-desk.netlify.app/", "https://a2a-peer-lab.netlify.app/", "https://agent-atlas-phi.vercel.app/", "https://pecopeko.github.io/aegisweave/"].map((u) => `<button data-u="${esc(u)}">${esc(host(u))}</button>`).join("");
$("#presets").onclick = (e) => { if (e.target.dataset.u) run(e.target.dataset.u); };

// ---- directory ----
const listDir = (q = "") => {
  q = q.toLowerCase();
  const rows = sb.sites.filter((s) => !q || (s.name + " " + (s.description || "") + " " + (s.calls || []).join(" ")).toLowerCase().includes(q));
  $("#dir-list").innerHTML = rows.map((s) => `<div class="rc"><b><a href="${esc(s.url)}">${esc(s.name)}</a></b> <small class="mono">${esc(host(s.url))}</small> <a class="chk-btn" href="https://main-next--a2a-receipts-desk.netlify.app/workbench.html?url=${encodeURIComponent(s.url)}">Lint in workbench</a> <button class="chk-btn" data-check="${esc(s.url)}">Check now</button><div class="why">${esc((s.description || "").slice(0, 220))}</div>${(s.calls || []).length ? `<small>calls:</small> ${s.calls.map((c) => `<code>${esc(host(c))}</code>`).join(" ")}` : ""}${(calledBy[s.url.replace(/\/$/, "")] || []).length ? ` <small>called by:</small> ${calledBy[s.url.replace(/\/$/, "")].map(esc).join(", ")}` : ""}</div>`).join("") || '<p class="note">No match.</p>';
};
$("#dir-list").onclick = (e) => { const u = e.target.dataset.check; if (u) { run(u); $("#check").scrollIntoView(); } };
$("#q").oninput = (e) => listDir(e.target.value);
const callers = sb.sites.filter((s) => (s.calls || []).length).length;
$("#dir-count").textContent = sb.count;
$("#graph-sum").textContent = `${sb.count} sites in the registry on ${sb.scanned_at.slice(0, 10)}; ${callers} of them publish a network that calls other origins.`;
listDir();

// ---- scoreboard ----
const cols = Object.keys(NAMES);
$("#board-note").innerHTML = `${esc(sb.method)} Scanned ${esc(sb.scanned_at.slice(0, 16).replace("T", " "))} UTC from <a href="${esc(sb.registry)}">the registry</a>. Re-run with <code>node tools/scan.mjs</code>. A site that fails a check may do it another way; tell us and we fix the check.`;
$("#board-table").innerHTML = `<thead><tr><th>Site</th>${cols.map((c) => `<th>${esc(NAMES[c])}</th>`).join("")}</tr></thead><tbody>${sb.sites.map((s) => `<tr><td><a href="${esc(s.url)}">${esc(s.name)}</a></td>${cols.map((c) => { const v = s.checks?.[c]; return `<td>${v === null || v === undefined ? "–" : v ? "✓" : "✗"}</td>`; }).join("")}</tr>`).join("")}</tbody>`;
window.__checkReady = true;
