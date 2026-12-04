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
