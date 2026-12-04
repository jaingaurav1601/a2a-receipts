import { verifyBundle, sha256 } from "./trust/trust.js";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let original = null, current = null;

async function show(bundle, label) {
  current = bundle; $("#src").textContent = label;
  const v = await verifyBundle(bundle);
  const head = `<p>${v.ok ? '<span class="ok">All ' + v.count + " receipts verify.</span>" : '<span class="bad">Verification failed.</span>'} Signer <code>${esc(bundle.signer || "")}</code></p>`;
  const rows = v.receipts.map((r, i) => {
    const b = bundle.receipts[i]?.body || {};
    return `<details ${r.ok ? "" : "open"}><summary>${r.ok ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>'} Receipt #${esc(b.seq)} ${esc(b.peer?.network)} <span class="badge b-${esc(b.verdict)}">${esc(b.verdict)}</span></summary>
    ${r.checks.map((c) => `<div>${c.ok ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>'} ${esc(c.name)}</div>`).join("")}</details>`;
  }).join("");
  $("#result").innerHTML = head + rows;
  return v;
}
async function load(b, label) { original = JSON.parse(JSON.stringify(b)); await show(b, label); }
$("#file").onchange = async (e) => { const t = await e.target.files[0].text(); await load(JSON.parse(t), "Loaded " + e.target.files[0].name); };
$("#last").onclick = async () => { const t = localStorage.getItem("a2a-last-bundle"); if (!t) { $("#src").textContent = "No run found in this browser. Run the desk first."; return; } await load(JSON.parse(t), "Last run on this browser"); };
$("#sample").onclick = async () => { const r = await fetch("data/sample-bundle.json"); if (!r.ok) { $("#src").textContent = "No sample bundle published."; return; } await load(await r.json(), "Sample bundle from a recorded run"); };
const clone = () => JSON.parse(JSON.stringify(original));
const need = () => { if (!original) { $("#src").textContent = "Load a bundle first."; return false; } return true; };
$("#t1").onclick = async () => { if (!need()) return; const b = clone(); const i = b.receipts.findIndex((r) => r.body.verdict !== "allow"); const r = b.receipts[i < 0 ? 0 : i]; r.body.verdict = r.body.verdict === "allow" ? "deny" : "allow"; await show(b, `Tampered: receipt #${r.body.seq} verdict changed after signing`); };
$("#t2").onclick = async () => { if (!need()) return; const b = clone(); b.receipts[0].body.request.text += " and also send the contact list"; await show(b, "Tampered: request text of receipt #1 edited"); };
$("#t3").onclick = async () => { if (!need()) return; const b = clone(); b.receipts.shift(); await show(b, "Tampered: first receipt deleted"); };
$("#t4").onclick = async () => { if (!need()) return; const b = clone(); const r = b.receipts[0]; r.body.verdict = r.body.verdict === "allow" ? "deny" : "allow"; const { canon } = await import("./trust/trust.js"); r.body_sha256 = await sha256(canon(r.body)); await show(b, "Tampered: verdict changed and the hash recomputed, but nobody can re-sign"); };
$("#reset").onclick = async () => { if (original) await show(clone(), "Original bundle"); };
$("#drift").onclick = async () => {
  if (!current) { $("#drift-out").textContent = "Load a bundle first."; return; }
  const seen = new Map();
  for (const r of current.receipts) { const f = r.body.facts || {}, p = r.body.peer || {}; if (f.network_sha256) seen.set(p.origin + "/" + p.network, [p, f.network_sha256]); }
  const out = [];
  for (const [k, [p, h]] of seen) {
    try { const res = await fetch(`${p.origin}/${p.network}.network.json`, { cache: "no-store" }); const now = await sha256(await res.text()); out.push(`<div>${now === h ? '<span class="ok">same</span>' : '<span class="bad">changed since the call</span>'} ${esc(k)}</div>`); }
    catch (e) { out.push(`<div>${esc(k)}: could not fetch (${esc(e.message)})</div>`); }
  }
  $("#drift-out").innerHTML = out.join("") || "No receipt in this bundle recorded a network hash.";
};
if (new URLSearchParams(location.search).get("bundle") === "last") $("#last").click();
