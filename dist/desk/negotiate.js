// Negotiation among the specialists: each states a position on a proposed award, the conductor resolves with fixed,
// listed rules (gate G1 to G7). Rules only, no model. Port of gate.py and debate.py from
// github.com/jaingaurav1601/a2a-procurement-desk (MIT), adapted 2026-12-04. Pre-qualification and catalog
// specialists are not ported, so rules G2 and G3 never fire here.
const src = (document, locator, quote = "") => { const d = { document, locator }; if (quote && quote.trim()) d.quote = quote.trim(); return d; };
export const RULES = { G1: ["HOLD", "Vendor's own submittal deviates from the spec"], G2: ["HOLD", "Vendor fails a pre-qualification criterion"], G3: ["REVIEW", "A pre-qualification fact is not stated"], G4: ["REVIEW", "Bid does not cover the full RFQ scope"], G5: ["REVIEW", "Bid carries payment or delivery conditions that need negotiation"], G6: ["REVIEW", "A purchase order for this vendor is forecast to miss its need date"], G7: ["REVIEW", "Findings for this vendor still need a person"] };

export function vendorOfSubmittal(submittalText, bids) {
  const first = submittalText ? submittalText.split(/\r?\n/)[0].toLowerCase() : "";
  for (const r of bids) { const name = r.vendor.split("(")[0].trim().toLowerCase(); if (name && first.includes(name)) return r.bid; }
  return null;
}
export function evaluate(vendor, parts, submittalVendor = null) {
  const hits = [];
  const add = (rid, why, sources, conf = 0.85) => hits.push({ rule: rid, level: RULES[rid][0], title: RULES[rid][1], why, sources, confidence: conf });
  const bl = parts.bid_leveling;
  const row = bl ? bl.result.bids.find((r) => r.bid === vendor) : null;
  const sc = parts.spec_compliance;
  if (sc && submittalVendor === vendor && sc.result.deviations) {
    const devs = sc.result.clauses.filter((c) => c.status === "deviation");
    const ids = new Set(devs.map((c) => "spec-" + c.clause));
    const srcs = sc.findings.filter((f) => ids.has(f.id)).flatMap((f) => f.sources).slice(0, 3);
    add("G1", `${devs.length} hard deviation(s) from the spec: ` + devs.slice(0, 4).map((c) => `clause ${c.clause} (${c.topic})`).join(", "), srcs.length ? srcs : [src("submittal", "whole")], 0.9);
  }
  if (row && row.missing_scope.length) add("G4", `covers ${row.scope_covered} of ${row.scope_total} items; missing ` + row.missing_scope.join(", "), [src(`${vendor}.txt`, "Scope list")], 0.9);
  if (row) {
    const conds = row.terms.filter((t) => ["payment", "schedule", "delivery"].includes(t.impact) || t.text.toLowerCase().includes("advance") || t.text.toLowerCase().includes("contingent"));
    if (conds.length) add("G5", conds.slice(0, 3).map((t) => t.text).join("; "), [src(`${vendor}.txt`, "Commercial conditions", conds[0].text)], 0.8);
  }
  const dr = parts.delivery_risk;
  if (dr) {
    const late = dr.result.pos.filter((p) => p.vendor === vendor && (["late", "at_risk"].includes(p.status) || p.float_days < 0));
    if (late.length) add("G6", late.map((p) => `${p.po} ${p.item}: float ${p.float_days} d` + (p.p90_float_days != null ? `, P90 ${p.p90_float_days} d` : "")).join("; "), late.map((p) => src("purchase_orders.csv", p.po)).slice(0, 3), 0.85);
  }
  const all = Object.values(parts).flatMap((p) => p.findings);
  const human = all.filter((f) => f.needs_human && f.id !== "award-recommendation" && (f.statement + " " + f.sources.map((s) => s.document).join(" ")).includes(vendor));
  if (human.length && !hits.length) add("G7", `${human.length} finding(s) for ${vendor} are flagged for a person`, human[0].sources.slice(0, 2), 0.6);
  return hits;
}
export const decide = (hits) => { const l = new Set(hits.map((h) => h.level)); return l.has("HOLD") ? "HOLD" : l.has("REVIEW") ? "REVIEW" : "PASS"; };

export function debate(parts, submittalText = "", candidate = null) {
  const bl = parts.bid_leveling;
  const rec = bl.result.recommendation;
  const cand = candidate || rec.award || null;
  const sv = vendorOfSubmittal(submittalText, bl.result.bids);
  const say = [];
  const post = (agent, stance, claim, conf = null, ev = []) => say.push({ agent, stance, claim, confidence: conf, evidence: ev });
  if (cand) post("bid_leveling", "PROPOSE", `Award ${cand}. ` + (rec.award === cand ? rec.reasons[0] : ""), 0.8, [src(`${cand}.txt`, "Scope list")]);
  const hits = cand ? evaluate(cand, parts, sv) : [];
  const by = (r) => hits.filter((h) => h.rule === r);
  if (parts.spec_compliance) {
    if (by("G1").length) post("spec_compliance", "OBJECT", `${cand}'s own submittal fails the spec: ${by("G1")[0].why}.`, 0.9, by("G1")[0].sources);
    else post("spec_compliance", "SUPPORT", `No hard spec deviations found for ${cand}'s submittal.`, 0.8);
  }
  const lt = parts.lead_time_forecast, dr = parts.delivery_risk;
  const fmt0 = (x) => (Math.round(x * 1) === x ? x.toFixed(0) : x.toFixed(0)); // Python's :.0f rounds half to even
  const f0 = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 ? (Math.floor(x) % 2 === 0 ? Math.floor(x) : Math.ceil(x)).toFixed(0) : r.toFixed(0); };
  void fmt0;
  if (lt && dr) {
    for (const p of dr.result.pos.filter((p) => p.vendor === cand)) {
      const fc = lt.result.forecasts.find((f) => f.item === p.item);
      if (fc) post("lead_time_forecast", fc.p90_weeks > fc.quoted_weeks * 1.1 ? "CONDITION" : "SUPPORT", `${p.item}: quoted ${f0(fc.quoted_weeks)} weeks, history suggests ${f0(fc.p10_weeks)} to ${f0(fc.p90_weeks)} weeks (median ${f0(fc.p50_weeks)}).`, 0.8);
    }
  }
  if (dr && cand) {
    if (by("G6").length) post("delivery_risk", "OBJECT", `Schedule impact: ${by("G6")[0].why}. ` + (dr.result.pos.find((p) => p.vendor === cand && p.suggested_actions.length)?.suggested_actions.slice(0, 1) || []).join("; "), 0.85, by("G6")[0].sources);
    else post("delivery_risk", "SUPPORT", `No late POs for ${cand} on the current schedule.`, 0.8);
  }
  if (by("G4").length) post("bid_leveling", "CONDITION", `${cand}: ${by("G4")[0].why}.`, 0.9, by("G4")[0].sources);
  if (by("G5").length) post("bid_leveling", "CONDITION", `Negotiate before award: ${by("G5")[0].why}.`, 0.8, by("G5")[0].sources);
  const decision = decide(hits);
  const conflicts = say.filter((s) => s.stance === "OBJECT").map((o) => `${o.agent} objects to the award that bid_leveling proposes`);
  const verdict = decision === "HOLD" ? `HOLD the award to ${cand}. The agents block it and chase a revised submittal and the failed criteria, then re-run the gate.`
    : decision === "REVIEW" ? `REVIEW: ${cand} is the best candidate. The agents hold the award, chase the open items and re-run the gate when they arrive.`
      : `PASS: no rule objects to awarding ${cand}. The agents proceed (simulated).`;
  return { candidate: cand, positions: say, conflicts, resolution: { rule: "gate G1-G7", decision, verdict, rules_hit: hits.map((h) => h.rule) }, note: "Positions come from each specialist's own findings. The conductor resolves with fixed, listed rules, not a model." };
}
