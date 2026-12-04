import { installRulesRouter } from "./trust/rules-router.js";
import { loadOrCreateVisitorKey, Ledger, PRESETS, canon } from "./trust/trust.js";
import { attachGuard, makePolicy } from "./trust/guard.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (h) => (h ? h.slice(0, 10) + "…" : "");

const SHARE = {
  bid_leveling: ["package_id", "rfq_scope", "bids"],
  bid_leveling_v2: ["package_id", "rfq_scope", "bids"],
  spec_compliance: ["package_id", "spec_name", "spec_text", "submittal_name", "submittal_text"],
  delivery_risk: ["package_id", "purchase_orders", "schedule", "history"],
  dealfinder_desk: ["package_id"],
  fasttrack_desk: ["package_id"],
};

async function main() {
  installRulesRouter();
  const status = $("#boot-status");
  let key;
  try { key = await loadOrCreateVisitorKey(); } catch (e) { status.textContent = "This browser has no Ed25519 in WebCrypto (" + e.message + "). Use a current Chrome, Edge, Firefox or Safari."; return; }
  $("#pubkey").textContent = key.pub;
  const ledger = new Ledger(key);
  const manifest = await (await fetch("agent-manifest.json")).json();
  const peers = manifest.allowed_peers;
  const labOrigin = peers[3];
  const names = ["bids", "spec", "delivery", "lab"];
  const index = await (await fetch("data/index.json")).json();
  let data = null;

  // ---- case file ----
  const ds = $("#dataset");
  index.datasets.forEach((d) => ds.add(new Option(d.label, d.id)));
  async function loadCase() {
    data = await (await fetch(`data/${ds.value}.json`)).json();
    $("#case-fields").innerHTML = index.sly_fields.map((f) => {
      const never = ["contacts", "internal_budget_note"].includes(f);
      const v = data[f]; const n = typeof v === "string" ? v.length : JSON.stringify(v || "").length;
      return `<span class="fld ${never ? "dropped" : ""}" title="${never ? "No policy lets a peer read this" : "Sent only to peers the policy lists"}">${esc(f)} <small>${n} chars</small></span>`;
    }).join("") + `<p class="note">Struck-through fields are never shared. The desk offers every field to every peer on purpose, and the policy drops what that peer may not read.</p>`;
  }
  ds.onchange = loadCase; await loadCase();

  // ---- policy ----
  const originBox = $("#origins");
  originBox.innerHTML = peers.map((o, i) => `<label class="chk"><input type="checkbox" data-o="${esc(o)}" checked> ${esc(o.replace(/^https?:\/\//, ""))} <span class="note">${["bid leveling", "spec compliance", "delivery risk", "lab (misbehaving peers)"][i]}</span></label>`).join("");
  let policy;
  function buildPolicy() {
    const allowed = [...originBox.querySelectorAll("input:checked")].map((i) => i.dataset.o);
    policy = makePolicy(PRESETS[$("#preset").value], { allow_origins: allowed, share: SHARE });
    $("#policy-json").textContent = JSON.stringify(policy, null, 2);
    $("#policy-sum").innerHTML = policy.audit_only ? "Audit only: every call is recorded, none is blocked."
      : `Never shared: <b>${policy.never_share.join(", ")}</b>. Third-party egress: ${policy.allow_egress ? "allowed" : "blocked"}. Signed attestation: ${policy.require_attestation ? "required" : "not required"}. PII in requests: ${policy.screen_request_pii ? "blocked" : "allowed"}. Replies screened for payment demands and instruction overrides.`;
  }
  $("#preset").onchange = buildPolicy; originBox.onchange = buildPolicy; buildPolicy();

  // ---- runtime ----
  const { boot } = await import("./runtime/index.js");
  const siteBase = new URL("./", import.meta.url).href;
  const booted = await boot("#agent-app", { originUrl: siteBase, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href });
  const engine = booted.engine;
  window.__engine = engine; window.__ledger = ledger;
  attachGuard(engine, {
    ledger, getPolicy: () => policy, getSly: () => ({ ...data }),
    onEvent: (e) => { if (e.type === "receipt") renderLedger(); },
    onResult: (r) => renderFinding(r),
  });
  status.textContent = "Ready. No key needed: the default router is deterministic rules. Pick a button below or type a request.";

  // ---- ledger ----
  const led = $("#ledger");
  function renderLedger() {
    $("#led-count").textContent = ledger.receipts.length;
    led.innerHTML = [...ledger.receipts].reverse().map((r) => {
      const b = r.body;
      const sent = (b.sly?.allowed || []).map((f) => `<span class="fld sent">${esc(f)}</span>`).join("");
      const dropped = (b.sly?.dropped || []).map((f) => `<span class="fld dropped">${esc(f)}</span>`).join("");
      const why = (b.reasons || []).map((x) => `<div class="why">${esc(x.detail)} <small class="mono">${esc(x.code)}</small></div>`).join("");
      return `<article class="rc ${esc(b.verdict)}"><div><span class="badge b-${esc(b.verdict)}">${esc(b.verdict)}</span> <b>#${b.seq}</b> ${esc(b.peer?.network)} <small>${esc(b.peer?.origin)}</small></div>
      ${why}
      ${b.sly && (sent || dropped) ? `<div><small>Private fields sent:</small> ${sent || "<small>none</small>"} <small>dropped:</small> ${dropped || "<small>none</small>"}</div>` : ""}
      <div><small>Stage ${esc(b.stage)} · attestation ${esc(b.facts?.attestation)} · signed by your key · receipt <span class="mono">${short(r.body_sha256)}</span> · prev <span class="mono">${short(b.prev)}</span></small></div>
      <details><summary>Receipt JSON</summary><pre>${esc(JSON.stringify(r, null, 2).slice(0, 6000))}</pre></details></article>`;
    }).join("") || led.innerHTML;
    try { localStorage.setItem("a2a-last-bundle", JSON.stringify(ledger.export())); } catch { /* quota */ }
  }
  $("#dl").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(ledger.export(), null, 2)], { type: "application/json" }));
    a.download = "a2a-receipts-bundle.json"; a.click();
  };
  $("#verify").onclick = () => { renderLedger(); location.href = "verify.html?bundle=last"; };
  $("#clear").onclick = () => { ledger.receipts.length = 0; led.innerHTML = '<p class="note">Cleared. A new chain starts at genesis.</p>'; $("#led-count").textContent = "0"; $("#findings").innerHTML = ""; localStorage.removeItem("a2a-last-bundle"); };

  // ---- findings ----
  function renderFinding({ peer, origin, seq, data: d }) {
    const envs = d.specialists ? d.specialists : [d];
    const html = envs.map((e) => {
      const rows = (e.findings || []).map((f) => `<tr><td>${esc(f.statement)}${f.needs_human ? ` <span class="badge b-withheld">needs a person</span>` : ""}<br><small>${(f.sources || []).map((s) => esc(s.document + " " + s.locator)).join("; ")}</small></td><td>${f.confidence}</td></tr>`).join("");
      return `<h3 style="font-size:.95rem;margin:10px 0 4px">${esc(e.specialist)} <small class="note">from ${esc(origin)} · receipt #${seq} · ${esc(e.model)}</small></h3><table><thead><tr><th>Finding</th><th>Conf.</th></tr></thead><tbody>${rows}</tbody></table>`;
    }).join("");
    const box = $("#findings"); if (box.querySelector("p.note")) box.innerHTML = "";
    box.insertAdjacentHTML("afterbegin", html);
  }

  // ---- quick buttons drive the runtime's own chat box ----
  document.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => {
    const input = document.querySelector("#ns-input"), send = document.querySelector("#ns-send");
    if (!input || !send) return;
    input.value = b.dataset.q; input.dispatchEvent(new Event("input", { bubbles: true })); send.click();
    document.querySelector("#h-chat").scrollIntoView({ behavior: "smooth" });
  }));
  window.__a2a = { ready: true, labOrigin, canon };
}
main().catch((e) => { $("#boot-status").textContent = "Could not start: " + e.message; console.error(e); });
