// Procurement specialists, rules based, no model, no network.
//
// Ported from the Python specialists in github.com/jaingaurav1601/a2a-procurement-desk
// (MIT, written 2026-12-04 for another challenge, ported and adapted here for the Open
// Agentic Web Challenge). The logic and result format are the same; tests/parity.test.mjs
// compares this port with the Python output on the sample and unseen data.
//
// The build (tools/build.mjs) cuts this file at the region markers and ships one
// self-contained coded-tool bundle per specialist site. A bundle must not import anything:
// it runs in the runtime's sandbox worker, which has no network and no module loading.

//#region common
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

// Minimal CSV reader with quoted fields, enough for DictReader-style input.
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
//#endregion common

//#region bids
const SCOPE_LINE = /^\s*[-*]?\s*([A-Za-z]{0,3}\d+)\s*[:.)]\s*(.+?)\s*$/;
const EXCL_LINE = /^\s*[-*]\s*(.+?)\s*$/;
const ID_IN_TEXT = /\(([A-Za-z]{0,3}\d+)\)/g;

const TERM_PATTERNS = [
  [/advance payment|\d+\s*%\s*(advance|deposit|down)/i, "advance payment", "cash flow"],
  [/index adjust|escalat|subject to .*(price|index)/i, "price escalation clause", "price"],
  [/contingent|conditional on|subject to receipt/i, "delivery contingent on buyer action", "schedule"],
  [/excludes? (freight|insurance|tax|duty|duties)/i, "price excludes freight/tax/insurance", "price"],
  [/limited to \d+ attendee|only \d+ attendee/i, "witness attendance limited", "quality"],
  [/by others/i, "work left to others", "scope"],
  [/valid\w*\s+(\d+)\s*days/i, "price validity", "price"],
];

function parseScopeCsv(text) {
  const out = {};
  for (const r of parseCsv(text)) out[r.scope_id.trim()] = r.description.trim();
  return out;
}

function parseBid(name, text) {
  const bid = { bid: name, vendor: "", price_usd: null, lead_weeks: null, included: {}, excluded: [], conditions: [] };
  let section = null;
  const lines = String(text).split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const i = idx + 1;
    const line = lines[idx].replace(/\s+$/, "");
    const s = line.trim();
    if (!s) continue;
    const up = s.toUpperCase();
    if (up.startsWith("BID ")) {
      const m = /^BID\s+[^:]+:\s*(.+)/i.exec(s);
      bid.vendor = m ? m[1].trim() : s;
      continue;
    }
    let m = /total price.*?:\s*\$?([\d,.]+)/i.exec(s);
    if (m) { bid.price_usd = parseFloat(m[1].replace(/,/g, "")); continue; }
    m = /lead time.*?:\s*(\d+)\s*weeks/i.exec(s);
    if (m) { bid.lead_weeks = parseInt(m[1], 10); continue; }
    if (up.startsWith("SCOPE INCLUDED")) { section = "inc"; continue; }
    if (up.startsWith("EXCLUSIONS")) { section = "exc"; continue; }
    if (up.startsWith("COMMERCIAL")) { section = "com"; continue; }
    if (section === "inc") {
      m = SCOPE_LINE.exec(line);
      if (m) bid.included[m[1]] = { text: m[2], line: i };
    } else if (section === "exc") {
      m = EXCL_LINE.exec(line);
      if (m && !/^none/i.test(m[1])) {
        const ids = [...m[1].matchAll(ID_IN_TEXT)].map((x) => x[1]);
        bid.excluded.push({ text: m[1], ids, line: i });
      }
    } else if (section === "com") {
      m = EXCL_LINE.exec(line);
      if (m) bid.conditions.push({ text: m[1], line: i });
    }
  }
  return bid;
}

function fmtMoney(n) { return Math.round(n).toLocaleString("en-US"); }

function recommend(rows) {
  const priced = rows.filter((r) => r.price_usd !== null);
  if (!priced.length) return { award: null, reasons: [], finding: null };
  const full = priced.filter((r) => !r.missing_scope.length);
  const lowest = minBy(priced, (r) => r.price_usd);
  const flagged = (r) => r.terms.filter((t) => ["price", "schedule", "cash flow"].includes(t.impact) && t.term !== "price validity");
  const sources = priced.map((r) => src(`${r.bid}.txt`, "Total price and scope list"));
  if (!full.length) {
    const names = priced.map((r) => r.bid).join(", ");
    const reasons = ["No bid covers the full RFQ scope.", "Issue clarifications to all bidders for the missing items and re-level before award."];
    const f = finding("award-recommendation", `No award yet: none of ${names} covers the full scope. Send a clarification round first.`,
      sources, 0.8, "Award is a person's decision; gaps cannot be priced from these bids.", true);
    return { award: null, reasons, finding: f };
  }
  const best = minBy(full, (r) => [flagged(r).length, r.price_usd]);
  const reasons = [`${best.bid} covers all ${best.scope_total} scope items; no exclusions or silent gaps.`];
  if (lowest.bid !== best.bid) {
    const prem = (best.price_usd / lowest.price_usd - 1) * 100;
    reasons.push(`It costs ${prem.toFixed(1)}% more than the lowest quote (${lowest.bid}, $${fmtMoney(lowest.price_usd)}), `
      + `which covers only ${lowest.scope_covered}/${lowest.scope_total} items. The premium is not a like-for-like gap because the missing items were not priced.`);
  }
  if (full.length > 1) reasons.push(`${full.length} bids cover the full scope; ranked by fewest price/schedule/cash-flow conditions, then price.`);
  for (const t of flagged(best)) reasons.push(`Negotiate before award: ${t.term} (${t.text}).`);
  const ranking = sortedBy(priced, (r) => [r.missing_scope.length, flagged(r).length, r.price_usd]);
  const f = finding("award-recommendation",
    `Recommend ${best.bid} (${best.vendor}) subject to negotiating its conditions. ` + reasons.slice(1, 2).join(" "),
    sources, 0.8, "Award is a person's decision; confirm conditions and the unpriced scope of cheaper bids.", true);
  return { award: best.bid, reasons, ranking: ranking.map((r) => r.bid), finding: f };
}

export function levelBids(packageId, scopeCsv, bids) {
  const t0 = now();
  const scope = parseScopeCsv(scopeCsv);
  const parsed = {};
  for (const [n, txt] of Object.entries(bids)) parsed[n] = parseBid(n, txt);
  const findings = [], rows = [];
  const scopeIds = Object.keys(scope);
  for (const [name, b] of Object.entries(parsed)) {
    const doc = `${name}.txt`;
    const missing = scopeIds.filter((sid) => !(sid in b.included));
    const exclIds = new Set(b.excluded.flatMap((e) => e.ids));
    const explicit = missing.filter((s) => exclIds.has(s));
    const silent = missing.filter((s) => !exclIds.has(s));
    const cov = scopeIds.length ? (scopeIds.length - missing.length) / scopeIds.length : 1.0;
    const row = {
      bid: name, vendor: b.vendor, price_usd: b.price_usd, lead_weeks: b.lead_weeks,
      scope_covered: scopeIds.length - missing.length, scope_total: scopeIds.length,
      coverage_pct: pyRound(cov * 100, 1), missing_scope: missing, terms: [],
    };
    for (const sid of explicit) {
      const ex = b.excluded.find((e) => e.ids.includes(sid));
      findings.push(finding(`${name}-excl-${sid}`,
        `${b.vendor} excludes ${sid} (${scope[sid]}). Price is not comparable until this is priced.`,
        [src(doc, `line ${ex.line} (Exclusions)`, ex.text), src("rfq_scope.csv", sid, scope[sid])], 0.95));
    }
    for (const sid of silent) {
      findings.push(finding(`${name}-silent-${sid}`,
        `${b.vendor} does not mention ${sid} (${scope[sid]}), neither included nor excluded. Ask in an RFI.`,
        [src(doc, "Scope included list (absent)"), src("rfq_scope.csv", sid, scope[sid])],
        0.7, "Silent omission: the bidder may have forgotten it or priced it elsewhere."));
    }
    for (const c of b.conditions) {
      for (const [pat, label, impact] of TERM_PATTERNS) {
        if (pat.test(c.text)) {
          row.terms.push({ term: label, impact, text: c.text });
          if (label === "price validity") continue;
          findings.push(finding(`${name}-term-${row.terms.length}`,
            `${b.vendor} commercial term affects ${impact}: ${label}.`,
            [src(doc, `line ${c.line} (Commercial conditions)`, c.text)], 0.9));
          break;
        }
      }
    }
    rows.push(row);
  }
  const full = rows.filter((r) => !r.missing_scope.length);
  for (const r of rows) r.comparable_as_quoted = !r.missing_scope.length;
  const priced = rows.filter((r) => r.price_usd !== null);
  const cheapest = priced.length ? minBy(priced, (r) => r.price_usd) : null;
  if (cheapest && cheapest.missing_scope.length) {
    findings.push(finding("cheapest-not-comparable",
      `Lowest quote ${cheapest.bid} (${cheapest.vendor}, $${fmtMoney(cheapest.price_usd)}) `
      + `covers ${cheapest.scope_covered}/${cheapest.scope_total} scope items. `
      + "It is not the lowest price for the full scope. No unit prices were given, so the gap cannot be priced here.",
      [src(`${cheapest.bid}.txt`, "Total price and scope list")], 0.9));
  }
  const rec = recommend(rows);
  if (rec.finding) findings.push(rec.finding);
  const recommendation = {};
  for (const [k, v] of Object.entries(rec)) if (k !== "finding") recommendation[k] = v;
  const summary = {
    recommendation, scope_items: scopeIds.length, bids: rows,
    fully_scoped_bids: full.map((r) => r.bid),
    lowest_fully_scoped: full.length && full.every((r) => r.price_usd) ? minBy(full, (r) => r.price_usd).bid : null,
    note: "Scope gaps are not priced: bids carry no unit prices, so adjustments would be guesses.",
  };
  return envelope("bid_leveling", packageId, findings, summary, now() - t0);
}

export class BidLeveling {
  async asyncInvoke(args, sly) {
    const bad = need(sly, ["rfq_scope", "bids"]);
    if (bad) return bad;
    return levelBids(sly.package_id || "PKG", sly.rfq_scope, sly.bids);
  }
}
//#endregion bids

//#region spec
const CLAUSE = /^\s*(\d+(?:\.\d+){2,})\s+(.+?)\s*$/;
const ITEM = /^\s*(\d+)[.)]\s+(.+?)\s*$/;

function parseSpec(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    const m = CLAUSE.exec(line);
    if (m) out.push({ clause: m[1], text: m[2], line: i + 1 });
  });
  return out;
}
function parseSubmittal(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    const m = ITEM.exec(line);
    if (m) out.push({ item: m[1], text: m[2], line: i + 1 });
  });
  return out;
}
function findItem(items, ...words) {
  for (const it of items) {
    const low = it.text.toLowerCase();
    if (words.every((w) => low.includes(w))) return it;
  }
  return null;
}
function material(t) {
  t = t.toLowerCase();
  if (t.includes("copper")) return "copper";
  if (/alumin/.test(t)) return "aluminum";
  return null;
}
function num(pattern, t) {
  const m = new RegExp(pattern, "i").exec(t);
  return m ? parseFloat(m[1]) : null;
}
function topicOf(text) {
  const t = text.toLowerCase();
  if ((t.includes("bus") && material(t) !== null) || t.includes("main bus")) return "bus";
  if (t.includes("short-circuit") || t.includes("short circuit") || /\bka\b/.test(t)) return "sccr";
  if (t.includes("ground-fault") || t.includes("ground fault")) return "ground_fault";
  if (t.includes("meter")) return "metering";
  if (t.includes("nema") || t.includes("enclosure")) return "enclosure";
  if (t.includes("seismic")) return "seismic";
  if (t.includes("witness") || t.includes("factory test")) return "witness";
  if (t.includes("breaker")) return "breaker";
  if (t.includes("voltage")) return "voltage";
  return "other";
}

function checkTopic(topic, sp, sub) {
  const s = sp.text, u = sub.text, sl = s.toLowerCase(), ul = u.toLowerCase();
  if (topic === "bus") {
    const a = material(s), b = material(u);
    if (a && b && a !== b) return ["deviation", `Main bus material is ${b} in the submittal but the spec requires ${a}.`, 0.97, ""];
    if (a && b) return ["ok", `Main bus material matches (${a}).`, 0.95, ""];
  }
  if (topic === "sccr") {
    const nd = num("(\\d+(?:\\.\\d+)?)\\s*kA", s), got = num("(\\d+(?:\\.\\d+)?)\\s*kA", u);
    if (nd !== null && got !== null) {
      if (got < nd) return ["deviation", `Short-circuit rating ${g(got)}kA is below the ${g(nd)}kA minimum.`, 0.97, ""];
      return ["ok", `Short-circuit rating ${g(got)}kA meets the ${g(nd)}kA minimum.`, 0.95, ""];
    }
  }
  if (topic === "ground_fault") {
    const wantsFeeders = sl.includes("feeder");
    if (wantsFeeders && (ul.includes("main only") || (!ul.includes("feeder") && ul.includes("main")))) {
      return ["deviation", "Ground-fault protection is offered on the main only; the spec requires it on feeders at or above the stated rating too.", 0.93, ""];
    }
    if (wantsFeeders && ul.includes("feeder")) return ["ok", "Ground-fault protection covers feeders as required.", 0.8, ""];
  }
  if (topic === "metering") {
    const nd = num("class\\s*(\\d+(?:\\.\\d+)?)", s), got = num("class\\s*(\\d+(?:\\.\\d+)?)", u);
    if (nd !== null && got !== null) {
      if (got > nd) return ["deviation", `Metering accuracy is class ${g(got)}; the spec requires class ${g(nd)} or better (lower is more accurate).`, 0.96, ""];
      return ["ok", `Metering class ${g(got)} meets class ${g(nd)}.`, 0.95, ""];
    }
  }
  if (topic === "enclosure") {
    const ns = /nema\s*(\w+)/.exec(sl), nu = /nema\s*(\w+)/.exec(ul);
    if (ns && nu && ns[1] !== nu[1]) return ["deviation", `Enclosure is NEMA ${nu[1].toUpperCase()}; spec requires NEMA ${ns[1].toUpperCase()}.`, 0.95, ""];
    if (sl.includes("front-accessible") || sl.includes("front accessible")) {
      if (ul.includes("rear")) return ["unclear", "Submittal adds rear access where the spec calls for front-accessible equipment. Rear access can change room clearances and layout.", 0.6, "Needs an engineer to confirm the electrical room can take rear access."];
      return ["ok", "Enclosure type and access match.", 0.85, ""];
    }
  }
  if (topic === "seismic") {
    const zs = /zone\s*(\d)/.exec(sl), zu = /zone\s*(\d)/.exec(ul);
    if (zs && zu) {
      if (parseInt(zu[1], 10) < parseInt(zs[1], 10)) return ["deviation", `Seismic certification is Zone ${zu[1]}, below the required zone ${zs[1]}.`, 0.95, ""];
      return ["ok", `Seismic certification Zone ${zu[1]} meets the requirement (Zone 4 equivalent).`, 0.9, ""];
    }
    if (sl.includes("category d") && zu && parseInt(zu[1], 10) >= 4) return ["ok", "Seismic Zone 4 matches Design Category D equivalence as the spec states.", 0.85, ""];
  }
  if (topic === "witness") {
    const n = num("(\\d+)\\s*attendee", u);
    if (ul.includes("offer") || ul.includes("witness")) {
      const extra = n !== null ? ` Attendance is limited to ${Math.trunc(n)}; the spec sets no limit, so ask whether that suits the owner and engineer.` : "";
      return [n !== null ? "unclear" : "ok", "Factory witness test is offered." + extra, n !== null ? 0.7 : 0.9, n !== null ? "Attendance limit is a commercial point for the owner." : ""];
    }
  }
  if (topic === "breaker") {
    const a = num("(\\d{3,5})\\s*A\\b", s), b = num("(\\d{3,5})\\s*A\\b", u);
    if (a !== null && b !== null && a !== b) return ["deviation", `Breaker rating ${g(b)}A differs from the specified ${g(a)}A.`, 0.9, ""];
    if (a !== null && b !== null) return ["ok", `Breaker rating ${g(b)}A matches.`, 0.9, ""];
  }
  return ["unclear", "A related submittal line exists but could not be compared automatically.", 0.5, "Automatic check could not decide; compare by hand."];
}

const TOPIC_KW = {
  bus: ["bus"], sccr: ["short-circuit"], ground_fault: ["ground-fault"], metering: ["meter"],
  enclosure: ["nema"], seismic: ["seismic"], witness: ["witness"], breaker: ["breaker"], voltage: ["voltage"],
};

export function checkSubmittal(packageId, specName, specText, subName, subText) {
  const t0 = now();
  const spec = parseSpec(specText), sub = parseSubmittal(subText);
  const findings = [], rows = [];
  for (const sp of spec) {
    const topic = topicOf(sp.text);
    const kw = TOPIC_KW[topic];
    let match = null;
    if (kw) {
      match = findItem(sub, ...kw);
      if (match === null && topic === "sccr") match = findItem(sub, "ka");
      if (match === null && topic === "enclosure") match = findItem(sub, "enclosure");
      if (match === null && topic === "witness") match = findItem(sub, "factory");
    }
    const spSrc = src(specName, `clause ${sp.clause}`, sp.text);
    if (match === null) {
      rows.push({ clause: sp.clause, topic, status: "not_addressed" });
      findings.push(finding(`spec-${sp.clause}`, `Clause ${sp.clause} is not addressed in the submittal.`,
        [spSrc], 0.85, "Submittal is silent on a spec requirement.", true));
      continue;
    }
    const [status, stmt, conf, why] = checkTopic(topic, sp, match);
    const subSrc = src(subName, `item ${match.item}`, match.text);
    rows.push({ clause: sp.clause, topic, status, submittal_item: match.item });
    if (status !== "ok") findings.push(finding(`spec-${sp.clause}`, stmt, [spSrc, subSrc], conf, why, status === "unclear"));
  }
  const dev = rows.filter((r) => r.status === "deviation");
  const res = {
    clauses_checked: rows.length, compliant: rows.filter((r) => r.status === "ok").length,
    deviations: dev.length, needs_review: rows.filter((r) => ["unclear", "not_addressed"].includes(r.status)).length,
    clauses: rows,
    recommendation: dev.length ? "Do not approve as submitted." : "No hard deviations found; review the flagged items.",
  };
  return envelope("spec_compliance", packageId, findings, res, now() - t0);
}

export class SpecCompliance {
  async asyncInvoke(args, sly) {
    const bad = need(sly, ["spec_text", "submittal_text"]);
    if (bad) return bad;
    return checkSubmittal(sly.package_id || "PKG", sly.spec_name || "spec.txt", sly.spec_text,
      sly.submittal_name || "submittal.txt", sly.submittal_text);
  }
}
//#endregion spec

//#region delivery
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
// python date + timedelta drops the fraction of a day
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
//#endregion delivery
export const parseCsvForTests = parseCsv;
