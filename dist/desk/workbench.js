import { lint, repair, loadModel } from "./lint.js";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let model = null, issues = [];
const manifest = await (await fetch("agent-manifest.json")).json();
const [bids, spec, delivery, lab] = manifest.allowed_peers;
const presets = [["This desk", new URL("./", location.href).href], ["Broken fixture (lab)", lab + "/broken/"], ["bid leveling peer", bids + "/"], ["spec compliance peer", spec + "/"], ["delivery risk peer", delivery + "/"]];
$("#presets").innerHTML = presets.map(([n, u]) => `<button data-u="${esc(u)}">${esc(n)}</button>`).join("");
const sev = { error: "b-deny", warning: "b-withheld", info: "b-error" };
function render(list, target) {
  const n = { error: 0, warning: 0, info: 0 }; list.forEach((i) => n[i.severity]++);
  target.innerHTML = (list.length ? "" : '<p><span class="ok">No findings.</span></p>') + list.map((i) => `<div class="rc ${i.severity === "error" ? "deny" : i.severity === "warning" ? "withheld" : "error"}"><span class="badge ${sev[i.severity]}">${i.severity}</span> <code>${esc(i.where)}</code><div class="why">${esc(i.message)}</div>${i.fix ? '<small>Fix available</small>' : "<small>Needs a person</small>"}</div>`).join("");
  return n;
}
async function run(url) {
  $("#url").value = url; $("#out").innerHTML = "<p class='note'>Reading…</p>"; $("#after").hidden = true;
  model = await loadModel(url); issues = lint(model);
  const n = render(issues, $("#out")); $("#count").textContent = `${n.error} errors, ${n.warning} warnings, ${n.info} info`;
  $("#fix").disabled = !issues.some((i) => i.fix);
  window.__wb = { errors: n.error, warnings: n.warning, ready: true };
}
$("#go").onclick = () => run($("#url").value);
$("#presets").onclick = (e) => { if (e.target.dataset.u) run(e.target.dataset.u); };
$("#fix").onclick = async () => {
  const { model: fixed, applied } = await repair(model);
  const again = lint(fixed);
  $("#after").hidden = false;
  const n = render(again.filter((i) => i.severity !== "info"), $("#after-out"));
  $("#after-out").insertAdjacentHTML("afterbegin", `<p>${applied.length} fixes applied. Remaining: <b>${n.error} errors, ${n.warning} warnings</b> (info notes are not counted).</p>`);
  const files = { "agent-manifest.json": fixed.manifest, "links.json": fixed.links, ...Object.fromEntries(Object.entries(fixed.networks).map(([k, v]) => [k + ".network.json", v])) };
  $("#downloads").innerHTML = Object.keys(files).map((f) => `<button data-f="${esc(f)}">Download ${esc(f)}</button>`).join("");
  $("#downloads").onclick = (e) => { const f = e.target.dataset.f; if (!f) return; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(files[f], null, 2)], { type: "application/json" })); a.download = f; a.click(); };
  window.__wb = { ...window.__wb, after: { errors: n.error, warnings: n.warning, applied: applied.length } };
};
if (new URLSearchParams(location.search).get("url")) run(new URLSearchParams(location.search).get("url"));
