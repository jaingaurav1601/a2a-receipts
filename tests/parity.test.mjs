import fs from "node:fs";
import assert from "node:assert/strict";
import { levelBids, checkSubmittal, assessDelivery, forecastLeadTimes, parseCsvForTests as parseCsv } from "../src/specialists/procurement.js";
const rd = (p) => fs.readFileSync(new URL("../data/" + p, import.meta.url), "utf8");
const strip = (o) => { o = JSON.parse(JSON.stringify(o)); delete o.latency_s; return o; };
function run(dir, pid, spec, sub, hist) {
  const bids = {};
  for (const f of fs.readdirSync(new URL(`../data/${dir}/bids`, import.meta.url)).sort()) if (f.endsWith(".txt")) bids[f.slice(0, -4)] = rd(`${dir}/bids/${f}`);
  const a = levelBids(pid, rd(`${dir}/bids/rfq_scope.csv`), bids);
  const b = checkSubmittal(pid, spec.split("/").pop(), rd(`${dir}/${spec}`), sub.split("/").pop(), rd(`${dir}/${sub}`));
  const h = hist ? rd(`${dir}/${hist}`) : null;
  const c = assessDelivery(pid, "purchase_orders.csv", rd(`${dir}/schedule/purchase_orders.csv`), "schedule.csv", rd(`${dir}/schedule/schedule.csv`), "lead_time_history.csv", h);
  const parts = [a, b, c];
  if (h) {
    const rows = parseCsv(rd(`${dir}/schedule/purchase_orders.csv`));
    const items = rows.flatMap((r) => { const m = /(\d+)/.exec(r.lead_note || ""); return m ? [{ item: r.item, quoted_weeks: parseInt(m[1], 10) }] : []; });
    parts.push(forecastLeadTimes(pid, "lead_time_history.csv", h, items));
  }
  return parts;
}
const py = (f) => JSON.parse(fs.readFileSync(new URL("../data/" + f, import.meta.url)));
let bad = 0;
for (const [dir, pid, spec, sub, hist, pyf] of [
  ["sample", "PKG-SWGR-480", "spec/spec_26_24_13.txt", "spec/submittal_C_revA.txt", "history/lead_time_history.csv", "py_sample.json"],
  ["unseen", "PKG-PNL-208", "spec/spec.txt", "spec/submittal.txt", null, "py_unseen.json"]]) {
  const p = py(pyf).result.specialists;
  const mine = run(dir, pid, spec, sub, hist).filter(Boolean);
  mine.forEach((m, i) => {
    try { assert.deepEqual(strip(m), strip(p[i])); console.log("OK ", dir, m.specialist); }
    catch (e) { bad++; console.log("DIFF", dir, m.specialist, "\n", e.message.split("\n").slice(0, 30).join("\n")); }
  });
}
process.exit(bad ? 1 : 0);
