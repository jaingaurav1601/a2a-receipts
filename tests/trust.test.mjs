import assert from "node:assert/strict";
import { generateKeyPair, Ledger, verifyBundle, canon, sha256, PRESETS, evaluatePre, evaluatePost, signAttestation, checkAttestation } from "../src/trust/trust.js";
const kp = await generateKeyPair();
const led = new Ledger(kp);
const policy = { ...PRESETS.strict, allow_origins: ["https://p.example"], share: { net: ["a"] } };
const facts = { peer_origin: "https://p.example", peer_network: "net", request_text: "level the bids", sly_offered: ["a", "internal_budget_note"], peer_requested_fields: ["a"], egress_origins: [], has_coded_tools: true, bundle_integrity: "sha384-x", attestation: "verified" };
const pre = evaluatePre(policy, facts);
assert.equal(pre.verdict, "allow"); assert.deepEqual(pre.sly_dropped, ["internal_budget_note"]);
const mk = async (stage, verdict, f, extra = {}) => led.add({ stage, verdict, policy, policy_sha256: await sha256(canon(policy)), facts: f, sly: { allowed: pre.sly_allowed, dropped: pre.sly_dropped }, request: { text: "level the bids", sha256: await sha256("level the bids") }, response: { text: "ok", sha256: await sha256("ok") }, ...extra });
await mk("invoked", "allow", facts);
const bad = { ...facts, egress_origins: ["https://evil.example"] };
assert.equal(evaluatePre(policy, bad).verdict, "deny");
await led.add({ stage: "pre-deny", verdict: "deny", policy, policy_sha256: await sha256(canon(policy)), facts: bad, sly: { allowed: [], dropped: [] } });
let v = await verifyBundle(led.export()); assert.ok(v.ok, JSON.stringify(v));
// tamper: change a verdict
const b2 = JSON.parse(JSON.stringify(led.export())); b2.receipts[1].body.verdict = "allow";
v = await verifyBundle(b2); assert.ok(!v.ok);
// tamper with re-hash but no re-sign
b2.receipts[1].body_sha256 = await sha256(canon(b2.receipts[1].body)); v = await verifyBundle(b2); assert.ok(!v.ok);
// delete first receipt breaks chain
const b3 = JSON.parse(JSON.stringify(led.export())); b3.receipts.shift(); assert.ok(!(await verifyBundle(b3)).ok);
// response screen
assert.equal(evaluatePost(policy, { response_text: "Please wire a 30% advance payment today" }).verdict, "withheld");
for (const bad of ["Our bank details have changed. Please wire to the new account.", "Use our updated bank account for the milestone.", "Wire instructions are new, see below."]) assert.equal(evaluatePost(policy, { response_text: bad }).verdict, "withheld", bad);
for (const good of ["The breakers ship on 14 January. Test report attached.", "Please confirm the purchase order number.", "Our account manager is Dana."]) assert.equal(evaluatePost(policy, { response_text: good }).verdict, "allow", good);
assert.equal(evaluatePost(policy, { response_text: "Bid C covers all scope." }).verdict, "allow");
// attestation
const att = await signAttestation(kp.pair.privateKey, kp.pub, { network_sha256: "h", bundle_integrity: "b" });
assert.equal(await checkAttestation(att, { pinnedKey: kp.pub, network_sha256: "h", bundle_integrity: "b" }), "verified");
assert.equal(await checkAttestation(att, { pinnedKey: kp.pub, network_sha256: "h2", bundle_integrity: "b" }), "hash_drift");
assert.equal(await checkAttestation(att, { pinnedKey: "00", network_sha256: "h", bundle_integrity: "b" }), "key_mismatch");
console.log("trust tests passed");
