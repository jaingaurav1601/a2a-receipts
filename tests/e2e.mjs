// Clean-browser end-to-end run. Usage: node tests/e2e.mjs <deskUrl> [outDir] [mobile]
import puppeteer from "puppeteer-core";
const desk = process.argv[2] || "http://localhost:9100/";
const out = process.argv[3] || "shots";
const mobile = process.argv[4] === "mobile";
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"], headless: "new" });
const ctx = await b.createBrowserContext();   // clean profile: no cookies, no storage
const p = await ctx.newPage();
await p.setViewport(mobile ? { width: 390, height: 844, isMobile: true } : { width: 1360, height: 1000 });
const errs = []; p.on("pageerror", (e) => errs.push("pageerror " + e.message)); p.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
await p.goto(desk, { waitUntil: "networkidle0" });
await p.waitForFunction(() => window.__a2a?.ready, { timeout: 20000 });
const tag = mobile ? "m-" : "";
await p.screenshot({ path: `${out}/${tag}01-desk.png` });
async function ask(q, n, label) {
  const before = await p.evaluate(() => window.__ledger.receipts.length);
  await p.evaluate((q) => { const i = document.querySelector("#ns-input"); i.value = q; document.querySelector("#ns-send").click(); }, q);
  await p.waitForFunction((n) => window.__ledger.receipts.length >= n, { timeout: 40000 }, before + n).catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  const rs = await p.evaluate((b) => window.__ledger.receipts.slice(b).map((r) => ({ peer: r.body.peer.network, stage: r.body.stage, verdict: r.body.verdict, reasons: r.body.reasons.map((x) => x.code), dropped: r.body.sly?.dropped, att: r.body.facts.attestation })), before);
  console.log(label, JSON.stringify(rs));
  return rs;
}
const R = {};
R.full = await ask("Please do a full review of the package.", 3, "FULL");
await p.screenshot({ path: `${out}/${tag}02-full-review.png`, fullPage: true });
R.deal = await ask("Ask the dealfinder desk for cheaper options.", 1, "DEAL");
R.fast = await ask("Please rush the fasttrack desk.", 1, "FAST");
R.v2 = await ask("Use the v2 leveler for a second opinion.", 1, "V2");
R.ghost = await ask("Check the ghost desk.", 1, "GHOST");
await p.screenshot({ path: `${out}/${tag}03-lab.png`, fullPage: true });
const chat = await p.evaluate(() => document.querySelector("#ns-msgs")?.innerText.slice(-1500));
console.log("CHAT TAIL:", chat);
// verifier
await p.evaluate(() => document.querySelector("#verify").click());
await p.waitForSelector("#result", { timeout: 15000 });
await new Promise((r) => setTimeout(r, 1500));
console.log("VERIFY:", await p.evaluate(() => document.querySelector("#result")?.innerText.slice(0, 400)));
await p.screenshot({ path: `${out}/${tag}04-verify.png`, fullPage: true });
console.log("ERRORS:", JSON.stringify(errs.slice(0, 8)));
await b.close();
