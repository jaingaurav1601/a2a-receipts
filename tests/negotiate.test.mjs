import fs from "node:fs";
import assert from "node:assert/strict";
import { debate } from "../src/specialists/negotiate.js";
const rd = (p) => JSON.parse(fs.readFileSync(new URL("../data/" + p, import.meta.url)));
const exp = rd("py_debate.json");
for (const [name, dir, sub] of [["py_sample", "sample", "spec/submittal_C_revA.txt"], ["py_unseen", "unseen", "spec/submittal.txt"]]) {
  const parts = Object.fromEntries(rd(name + ".json").result.specialists.map((p) => [p.specialist, p]));
  const mine = JSON.parse(JSON.stringify(debate(parts, fs.readFileSync(new URL(`../data/${dir}/${sub}`, import.meta.url), "utf8"))));
  assert.deepEqual(mine, exp[name]);
  console.log("OK debate", name, mine.resolution.decision, mine.positions.length, "positions");
}
