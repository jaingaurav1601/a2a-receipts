// Self-contained coded-tool bundle. Cut from src/specialists/procurement.js by tools/build.mjs.
// Adapted from github.com/jaingaurav1601/a2a-procurement-desk (MIT, written 2026-12-04). Rules only, no model.
const VERSION = "0.1.0";
const MODEL_RULES = "rules-v0.1 (deterministic, no LLM)";
const HUMAN_THRESHOLD = 0.75;

function src(document, locator, quote = "") {
  const d = { document, locator };
  if (quote && quote.trim()) d.quote = quote.trim();
  return d;
}

function pyRound(x, n) {
  // Python round() is half-to-even on the exact binary value; toFixed is close enough
  // for the values here, and the parity test checks it.
  const f = 10 ** n;
  const v = x * f;
  const r = Math.round(v);
  const diff = Math.abs(v - Math.trunc(v));
  const even = Math.abs(diff - 0.5) < 1e-9 && r % 2 !== 0 ? r - 1 : r;
  return even / f;
}

function finding(id, statement, sources, confidence, humanReason = "", forceHuman = false) {
  const needs = forceHuman || confidence < HUMAN_THRESHOLD;
  const f = { id, statement, sources, confidence: pyRound(confidence, 2), needs_human: !!needs };
  if (needs) f.human_reason = humanReason || "Confidence below threshold; a person should confirm.";
  return f;
}

function now() { return (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000; }

function envelope(specialist, packageId, findings, result, elapsed, model = MODEL_RULES, cost = 0.0) {
  return {
    specialist, version: VERSION, package_id: packageId, findings, result,
    model, run_cost_usd: cost, latency_s: pyRound(elapsed, 4),
  };
}


function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  const s = String(text).replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const clean = rows.filter((r) => !(r.length === 1 && r[0] === ""));
  if (!clean.length) return [];
  const head = clean[0];
  return clean.slice(1).map((r) => {
    const o = {};
    head.forEach((h, i) => { o[h] = r[i] === undefined ? "" : r[i]; });
    return o;
  });
}

function need(sly, names) {
  const missing = names.filter((n) => sly[n] === undefined || sly[n] === null || sly[n] === "");
  return missing.length ? {
    ok: false,
    error: `Missing input: ${missing.join(", ")}. The visitor's policy decides which private fields a specialist may read; nothing else was requested.`,
    missing,
  } : null;
}
function minBy(arr, key) {
  let best = null, bk = null;
  for (const x of arr) {
    const k = key(x);
    if (best === null || cmpKey(k, bk) < 0) { best = x; bk = k; }
  }
  return best;
}
function cmpKey(a, b) {
  if (!Array.isArray(a)) return a < b ? -1 : a > b ? 1 : 0;
  for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; }
  return 0;
}
function sortedBy(arr, key) {
  return arr.map((x, i) => [x, i]).sort((p, q) => cmpKey(key(p[0]), key(q[0])) || p[1] - q[1]).map((p) => p[0]);
}

function g(n) { return String(parseFloat(n.toPrecision(6))); }
const MIN_SAMPLES = 8;
const THIN_FLOAT_DAYS = 28;

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const k = (sorted.length - 1) * p;
  const lo = Math.floor(k), hi = Math.ceil(k);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (k - lo);
}
function loadHistory(text) {
  const out = [];
  parseCsv(text).forEach((r, idx) => {
    const a = parseFloat(r.actual_weeks), q = parseFloat(r.quoted_weeks);
    if (!r.category || !isFinite(a) || !isFinite(q) || q === 0) return;
    out.push({ row: idx + 2, record: r.record, category: r.category.trim().toLowerCase(), ratio: a / q });
  });
  return out;
}
function categoryFor(item, categories) {
  const low = item.toLowerCase();
  for (const c of [...categories].sort((a, b) => b.length - a.length)) {
    if (low.includes(c) || c.includes(low) || low.includes(c.replace(/s$/, ""))) return c;
  }
  return null;
}
function forecastOne(hist, item, quotedWeeks, category = null) {
  const cats = new Set(hist.map((h) => h.category));
  const cat = category || categoryFor(item, cats);
  let ratios = cat ? hist.filter((h) => h.category === cat).map((h) => h.ratio).sort((a, b) => a - b) : [];
  let basis = "category";
  if (ratios.length < MIN_SAMPLES) {
    ratios = hist.map((h) => h.ratio).sort((a, b) => a - b);
    basis = "all categories (too few records for this item)";
  }
  if (!ratios.length) return null;
  const [p10, p50, p90] = [0.1, 0.5, 0.9].map((p) => quantile(ratios, p) * quotedWeeks);
  return {
    item, category: cat, basis, samples: ratios.length, quoted_weeks: quotedWeeks,
    p10_weeks: pyRound(p10, 1), p50_weeks: pyRound(p50, 1), p90_weeks: pyRound(p90, 1),
  };
}

export function forecastLeadTimes(packageId, histName, histText, items) {
  const t0 = now();
  const hist = loadHistory(histText);
  const findings = [], rows = [];
  for (const it of items) {
    const r = forecastOne(hist, it.item, parseFloat(it.quoted_weeks), it.category || null);
    if (r === null) {
      findings.push(finding(`lt-${it.item}`, `No history to forecast ${it.item}.`, [src(histName, "whole file")], 0.3, "History file empty or unreadable.", true));
      continue;
    }
    rows.push(r);
    const conf = r.basis === "category" && r.samples >= 20 ? 0.85 : r.basis === "category" ? 0.7 : 0.5;
    let msg = `${it.item}: quoted ${g(r.quoted_weeks)} weeks, history suggests ${r.p10_weeks.toFixed(1)} to ${r.p90_weeks.toFixed(1)} weeks `
      + `(median ${r.p50_weeks.toFixed(1)}) from ${r.samples} records (${r.basis}).`;
    const drift = r.p50_weeks - r.quoted_weeks;
    if (drift > 0.5) msg += ` Typical slip is ${drift.toFixed(1)} weeks over the quote.`;
    findings.push(finding(`lt-${it.item}`, msg, [src(histName, `${r.samples} records, category ${r.category || "all"}`)], conf,
      conf < 0.75 ? "Few matching records; range is wide and not category specific." : ""));
  }
  const res = {
    forecasts: rows,
    method: "Empirical 10th/50th/90th percentile of actual/quoted ratio, scaled to the quote.",
    limit: "Ranges describe the history file supplied. They do not model the specific vendor, season or market.",
  };
  return envelope("lead_time_forecast", packageId, findings, res, now() - t0);
}

function isoDate(s) { return Date.UTC(...s.trim().split("-").map((x, i) => (i === 1 ? parseInt(x, 10) - 1 : parseInt(x, 10)))); }
function toIso(ms) { return new Date(ms).toISOString().slice(0, 10); }
const DAY = 86400000;

function addWeeks(ms, weeks) { return ms + Math.floor(weeks * 7) * DAY; }

function actionsFor(status, row, impactN) {
  const a = [];
  if (status === "late") {
    const gap = -row.float_days;
    a.push(`ask ${row.vendor} for an expedited slot or partial shipment to recover ${gap} days`);
    a.push("request a quote from a second source with a shorter lead time");
    a.push(impactN ? `re-baseline the need date or resequence the ${impactN} dependent task(s)` : "re-baseline the need date if the item is not on the critical path");
  } else if (status === "at_risk") {
    a.push(`get ${row.vendor} to confirm the lead time in writing and agree a delivery-date remedy`);
    a.push("pre-qualify a backup supplier in case of slippage");
  } else {
    a.push(`confirm the ship date with ${row.vendor} and keep the float of ${row.float_days} days protected`);
  }
  return a;
}

export function assessDelivery(packageId, poName, poText, schedName, schedText, histName = null, histText = null) {
  const t0 = now();
  const pos = parseCsv(poText);
  const tasksList = parseCsv(schedText);
  const tasks = {};
  for (const r of tasksList) tasks[r.task_id] = r;
  const succ = {};
  for (const k of Object.keys(tasks)) succ[k] = [];
  for (const [k, r] of Object.entries(tasks)) {
    for (const p of (r.predecessors || "").split(",").map((x) => x.trim()).filter(Boolean)) (succ[p] = succ[p] || []).push(k);
  }
  const downstream = (start) => {
    const seen = [], stack = [start];
    while (stack.length) for (const n of succ[stack.pop()] || []) if (!seen.includes(n)) { seen.push(n); stack.push(n); }
    return seen;
  };
  const hist = histText ? loadHistory(histText) : [];
  const findings = [], rows = [];
  pos.forEach((po, idx) => {
    const i = idx + 2;
    const m = /(\d+)/.exec(po.lead_note);
    const weeks = m ? parseInt(m[1], 10) : null;
    const loc = `row ${i} (${po.po})`;
    if (weeks === null) {
      findings.push(finding(`${po.po}-nolead`, `${po.po} ${po.item} has no readable lead time.`, [src(poName, loc, po.lead_note)], 0.6, "Lead time missing.", true));
      return;
    }
    const order = isoDate(po.order_date), needD = isoDate(po.needed_on_site);
    const arrive = addWeeks(order, weeks);
    const floatDays = Math.round((needD - arrive) / DAY);
    let status = floatDays < 0 ? "late" : floatDays < THIN_FLOAT_DAYS ? "thin" : "ok";
    const fc = hist.length ? forecastOne(hist, po.item, weeks) : null;
    let p90Float = null;
    if (fc) {
      p90Float = Math.round((needD - addWeeks(order, fc.p90_weeks)) / DAY);
      if (status === "ok" && p90Float < 0) status = "at_risk";
    }
    const row = {
      po: po.po, item: po.item, vendor: po.vendor_id, value_usd: parseFloat(po.value_usd), order_date: po.order_date,
      lead_weeks: weeks, expected_arrival: toIso(arrive), needed_on_site: po.needed_on_site, float_days: floatDays, status,
      p50_arrival: fc ? toIso(addWeeks(order, fc.p50_weeks)) : null,
      p90_arrival: fc ? toIso(addWeeks(order, fc.p90_weeks)) : null,
      p90_float_days: p90Float,
    };
    rows.push(row);
    if (status === "ok") return;
    const linked = Object.keys(tasks).filter((k) => tasks[k].po === po.po);
    const impactIds = [...new Set(linked.flatMap((k) => downstream(k)))].sort();
    const impactN = impactIds.length;
    const impact = impactIds.map((k) => `${k} ${tasks[k].name}`).join(", ");
    const sources = [src(poName, loc, `${po.lead_note}; order ${po.order_date}; needed ${po.needed_on_site}`)];
    for (const k of linked) sources.push(src(schedName, `task ${k}`, `${tasks[k].name} ${tasks[k].start} to ${tasks[k].finish}`));
    let stmt;
    if (status === "at_risk") {
      stmt = `${po.po} ${po.item} meets the date on its quote (${toIso(arrive)}), but history says a late-end `
        + `arrival of ${row.p90_arrival} is plausible, ${-p90Float} days after the ${toIso(needD)} need date `
        + `(10% chance or more of slipping that far, from ${fc.samples} records).`;
    } else if (status === "late") {
      stmt = `${po.po} ${po.item} is expected ${toIso(arrive)} (${weeks} weeks from order) but is needed ${toIso(needD)}: ${-floatDays} days late.`;
    } else {
      stmt = `${po.po} ${po.item} arrives ${toIso(arrive)}, only ${floatDays} days before the ${toIso(needD)} need date.`;
    }
    if (impact) stmt += ` Downstream work affected: ${impact}.`;
    row.downstream = impactIds;
    row.priority_score = pyRound(Math.max(-floatDays, -(p90Float || 0), 0) * (1 + impactN) + (status === "thin" ? 5 : 0), 1);
    row.suggested_actions = actionsFor(status, row, impactN);
    stmt += " Suggested: " + row.suggested_actions[0] + ".";
    if (status === "at_risk") sources.push(src(histName || "lead_time_history.csv", `${fc.samples} records, p90`));
    findings.push(finding(`${po.po}-${status}`, stmt, sources,
      status === "late" ? 0.93 : status === "at_risk" ? 0.72 : 0.8,
      ["thin", "at_risk"].includes(status) ? "Depends on how reliable the quoted lead time and the history are." : ""));
  });
  for (const [k, r] of Object.entries(tasks)) {
    if (!r.po) continue;
    const po = pos.find((p) => p.po === r.po);
    const m = po ? /(\d+)/.exec(po.lead_note) : null;
    if (po && m && /^(transformer delivery|generators delivery)/i.test(r.name)) {
      const implied = addWeeks(isoDate(po.order_date), parseInt(m[1], 10));
      if (implied > isoDate(r.finish)) {
        findings.push(finding(`sched-${k}`,
          `Schedule task ${k} (${r.name}) finishes ${r.finish}, but the PO lead time implies ${toIso(implied)}. The schedule is optimistic.`,
          [src(schedName, `task ${k}`, `finish ${r.finish}`), src(poName, po.po, po.lead_note)], 0.9));
      }
    }
  }
  const rank = { late: 0, at_risk: 1, thin: 2, ok: 3 };
  const sorted = sortedBy(rows, (r) => [rank[r.status], -(r.priority_score || 0), r.float_days]);
  const ranked = sorted.filter((r) => r.status !== "ok").map((r) => r.po);
  const res = {
    pos_checked: sorted.length, late: sorted.filter((r) => r.status === "late").length,
    thin: sorted.filter((r) => r.status === "thin").length, at_risk: sorted.filter((r) => r.status === "at_risk").length,
    ranking: ranked, pos: sorted,
    assumption: "Lead time counted in calendar weeks from PO order date; delay is not modelled beyond that.",
  };
  return envelope("delivery_risk", packageId, findings, res, now() - t0);
}

export class DeliveryRisk {
  async asyncInvoke(args, sly) {
    const bad = need(sly, ["purchase_orders", "schedule"]);
    if (bad) return bad;
    const pid = sly.package_id || "PKG";
    const risk = assessDelivery(pid, "purchase_orders.csv", sly.purchase_orders, "schedule.csv", sly.schedule,
      "lead_time_history.csv", sly.history || null);
    let lead = null;
    if (sly.history) {
      const items = parseCsv(sly.purchase_orders).flatMap((r) => { const m = /(\d+)/.exec(r.lead_note || ""); return m ? [{ item: r.item, quoted_weeks: parseInt(m[1], 10) }] : []; });
      lead = forecastLeadTimes(pid, "lead_time_history.csv", sly.history, items);
    }
    return { specialists: lead ? [risk, lead] : [risk] };
  }
}
