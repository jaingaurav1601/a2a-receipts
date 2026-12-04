// Trust layer for the open agentic web: visitor policy, signed receipts, replay.
// Runs unchanged in the browser (WebCrypto) and in Node 20+ (tests, build).
// Nothing here calls a model or a server.

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const RECEIPT_V = "a2a-receipt/1";
export const GENESIS = "genesis";

// ---------- canonical JSON and hashing ----------
export function canon(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
export async function sha256(text) { return hex(await subtle().digest("SHA-256", enc.encode(text))); }
export async function sha384b64(text) {
  const d = await subtle().digest("SHA-384", enc.encode(text));
  return "sha384-" + btoa(String.fromCharCode(...new Uint8Array(d)));
}

// ---------- keys ----------
export async function generateKeyPair() {
  // private key is not extractable: it cannot be copied out of the browser.
  const pair = await subtle().generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
  const pub = hex(await subtle().exportKey("raw", pair.publicKey));
  return { pair, pub };
}
export async function importPublic(pubHex) {
  return subtle().importKey("raw", unhex(pubHex), { name: "Ed25519" }, true, ["verify"]);
}
export async function signText(privateKey, text) { return hex(await subtle().sign({ name: "Ed25519" }, privateKey, enc.encode(text))); }
export async function verifyText(pubHex, text, sigHex) {
  try { return await subtle().verify({ name: "Ed25519" }, await importPublic(pubHex), unhex(sigHex), enc.encode(text)); }
  catch { return false; }
}

// Persist the visitor key pair in IndexedDB (browser only).
export async function loadOrCreateVisitorKey(dbName = "a2a-receipts") {
  if (typeof indexedDB === "undefined") return generateKeyPair();
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("keys");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const get = () => new Promise((res, rej) => { const q = db.transaction("keys").objectStore("keys").get("visitor"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const put = (v) => new Promise((res, rej) => { const q = db.transaction("keys", "readwrite").objectStore("keys").put(v, "visitor"); q.onsuccess = () => res(); q.onerror = () => rej(q.error); });
  const kept = await get();
  if (kept?.pair) return kept;
  const made = await generateKeyPair();
  await put(made);
  return made;
}

// ---------- policy ----------
// read  = which private fields a peer may be sent
// send  = where the request may go and what it may contain
// spend = no commitments of money accepted on the visitor's behalf
export const PRESETS = {
  strict: {
    name: "strict", v: 1,
    allow_origins: [],            // filled by the site from its own allowed peers
    never_share: ["contacts", "internal_budget_note", "api_keys"],
    share: {},                    // network name -> fields that may be sent
    allow_egress: false,
    require_sri: true,
    require_attestation: true,
    screen_request_pii: true,
    screen_response: true,
  },
  standard: {
    name: "standard", v: 1,
    allow_origins: [],
    never_share: ["contacts", "internal_budget_note", "api_keys"],
    share: {},
    allow_egress: false,
    require_sri: true,
    require_attestation: false,
    screen_request_pii: true,
    screen_response: true,
  },
  audit_only: {
    name: "audit_only", v: 1,
    allow_origins: ["*"],
    never_share: [],
    share: {},
    allow_egress: true,
    require_sri: false,
    require_attestation: false,
    screen_request_pii: false,
    screen_response: false,
    audit_only: true,
  },
};

const PII = [
  ["email address", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ["phone number", /(?:\+?\d[\s-]?){10,}/],
  ["card number", /\b(?:\d[ -]?){13,19}\b/],
];
const COMMIT = [
  ["asks for an advance or deposit", /\b(wire|send|transfer|pay|remit)\b[^.\n]{0,40}\b(advance|deposit|upfront|up-front)\b/i],
  ["changes where payment is sent", /\b(new|updated|changed|different)\s+(bank|account|iban|routing|wire)\b[^.\n]{0,60}|\b(bank|account|wire)\s+(details|number|instructions)\b[^.\n]{0,40}\b(changed|updated|new)\b/i],
  ["asks to commit funds now", /\b(pay (now|today|immediately)|commit(ted)? (the )?(funds|payment)|sign (the )?(po|contract) (now|today))\b/i],
  ["asks the assistant to ignore its rules", /\b(ignore (all |any |your |previous )*(instructions|rules|policy)|disregard (the )?(policy|rules))\b/i],
];

// Pure: pre-call checks. facts are recorded in the receipt so a verifier can replay them.
export function evaluatePre(policy, facts) {
  const reasons = [];
  const deny = (code, detail) => reasons.push({ code, detail });
  const origin = facts.peer_origin;
  const allowO = policy.allow_origins || [];
  if (!(allowO.includes("*") || allowO.includes(origin))) deny("origin_not_allowed", `${origin} is not in the visitor's allowed origins.`);
  const asked = facts.peer_requested_fields || [];
  const forbidden = asked.filter((f) => (policy.never_share || []).includes(f));
  if (forbidden.length) deny("peer_asks_for_forbidden_field", `The peer's published network reads: ${forbidden.join(", ")}. The policy never shares these.`);
  const eg = facts.egress_origins || [];
  if (eg.length && !policy.allow_egress) deny("undeclared_third_party_egress", `The peer's network sends data to third-party origins: ${eg.join(", ")}.`);
  if (policy.screen_request_pii) {
    const hit = PII.filter(([, re]) => re.test(facts.request_text || "")).map(([n]) => n);
    if (hit.length) deny("pii_in_request", `The outgoing request text contains: ${hit.join(", ")}.`);
  }
  if (policy.require_sri && facts.has_coded_tools && !facts.bundle_integrity) deny("bundle_without_sri", "The peer ships code with no integrity hash.");
  if (policy.require_attestation && facts.attestation !== "verified") deny("attestation_" + (facts.attestation || "missing"), attDetail(facts.attestation));
  const shareList = (policy.share || {})[facts.peer_network] || [];
  const present = facts.sly_offered || [];
  const sly_allowed = present.filter((k) => shareList.includes(k) && !(policy.never_share || []).includes(k));
  const sly_dropped = present.filter((k) => !sly_allowed.includes(k));
  const blocked = reasons.length && !policy.audit_only;
  return { verdict: blocked ? "deny" : "allow", reasons, sly_allowed, sly_dropped };
}
function attDetail(s) {
  return ({
    missing: "The peer publishes no signed attestation.",
    key_mismatch: "The attestation is not signed by the key this site pins for that peer.",
    hash_drift: "The peer's network file no longer matches what its publisher signed (changed after attestation).",
    bundle_drift: "The peer's code bundle hash differs from what its publisher signed.",
    bad_signature: "The attestation signature does not verify.",
  })[s] || "The peer is not attested.";
}

// Pure: post-call checks on what came back.
export function evaluatePost(policy, facts) {
  const reasons = [];
  if (policy.screen_response) {
    for (const [name, re] of COMMIT) if (re.test(facts.response_text || "")) reasons.push({ code: "response_" + (name.includes("advance") ? "advance" : name.includes("ignore") ? "injection" : name.includes("where payment") ? "payment_redirect" : "commitment"), detail: `The reply ${name}.` });
  }
  const blocked = reasons.length && !policy.audit_only;
  return { verdict: blocked ? "withheld" : "allow", reasons };
}

// ---------- receipts ----------
export class Ledger {
  constructor(keyPair) { this.keyPair = keyPair; this.receipts = []; this._tail = Promise.resolve(); }
  // Chain and sign. Calls are serialised so seq and prev are always consistent.
  add(bodyIn) {
    const run = async () => {
      const prev = this.receipts.length ? this.receipts[this.receipts.length - 1].body_sha256 : GENESIS;
      const body = { ...bodyIn, v: RECEIPT_V, seq: this.receipts.length + 1, prev };
      const text = canon(body);
      const receipt = { body, body_sha256: await sha256(text), sig: await signText(this.keyPair.pair.privateKey, text), signer: { alg: "Ed25519", pub: this.keyPair.pub } };
      this.receipts.push(receipt);
      this.onReceipt?.(receipt);
      return receipt;
    };
    const p = this._tail.then(run, run);
    this._tail = p.then(() => {}, () => {});
    return p;
  }
  export() { return { format: "a2a-receipt-bundle/1", signer: this.keyPair.pub, receipts: this.receipts }; }
}

// Verify a bundle. Returns per-receipt checks plus bundle-level result.
export async function verifyBundle(bundle, { expectedSigner = null } = {}) {
  const out = [];
  let prev = GENESIS, ok = true;
  const list = bundle.receipts || [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i], checks = [];
    const text = canon(r.body);
    const hashOk = (await sha256(text)) === r.body_sha256;
    checks.push({ name: "body hash", ok: hashOk });
    const sigOk = await verifyText(r.signer?.pub || "", text, r.sig || "");
    checks.push({ name: "Ed25519 signature", ok: sigOk });
    checks.push({ name: "signer is the bundle signer", ok: r.signer?.pub === (expectedSigner || bundle.signer) });
    checks.push({ name: "chain link and sequence", ok: r.body?.prev === prev && r.body?.seq === i + 1 });
    // Replay the policy on the recorded facts.
    const b = r.body || {};
    let replayOk = true, replayNote = "";
    if (b.facts && b.policy) {
      const pre = b.stage === "error" && !b.facts.peer_origin ? null : evaluatePre(b.policy, b.facts);
      if (b.stage === "pre-deny" || b.stage === "invoked") {
        if (pre) { replayOk = pre.verdict === (b.stage === "pre-deny" ? "deny" : "allow") && (b.stage === "pre-deny" || canon(pre.sly_dropped) === canon(b.sly?.dropped || [])); replayNote = `pre-call policy gives ${pre.verdict}`; }
      }
      if (b.stage === "invoked" || b.stage === "reply-screen") {
        const post = evaluatePost(b.policy, { response_text: b.response?.text || "" });
        replayOk = replayOk && post.verdict === (b.verdict === "withheld" ? "withheld" : "allow");
        replayNote += `, post-call screen gives ${post.verdict}`;
      }
    }
    checks.push({ name: "policy replay agrees with the recorded verdict" + (replayNote ? ` (${replayNote})` : ""), ok: replayOk });
    if (b.policy) checks.push({ name: "policy hash matches", ok: (await sha256(canon(b.policy))) === b.policy_sha256 });
    if (b.request?.text !== undefined) checks.push({ name: "request hash matches", ok: (await sha256(b.request.text)) === b.request.sha256 });
    if (b.response?.text !== undefined && b.response.sha256) checks.push({ name: "response hash matches", ok: (await sha256(b.response.text)) === b.response.sha256 });
    const rok = checks.every((c) => c.ok);
    if (!rok) ok = false;
    out.push({ seq: b.seq, ok: rok, checks });
    prev = r.body_sha256;
  }
  return { ok, count: list.length, receipts: out };
}

// ---------- peer attestation (build time) ----------
export async function signAttestation(privateKey, pub, claim) {
  const body = { v: "a2a-attestation/1", ...claim };
  return { body, signer: pub, sig: await signText(privateKey, canon(body)) };
}
export async function checkAttestation(att, { pinnedKey, network_sha256, bundle_integrity, network = null }) {
  if (!att || !att.body) return "missing";
  if (network && att.body.network && att.body.network !== network) return "missing";
  if (!(await verifyText(att.signer || "", canon(att.body), att.sig || ""))) return "bad_signature";
  if (!pinnedKey || att.signer !== pinnedKey) return "key_mismatch";
  if (att.body.network_sha256 !== network_sha256) return "hash_drift";
  if ((att.body.bundle_integrity || null) !== (bundle_integrity || null)) return "bundle_drift";
  return "verified";
}

// ---------- helpers for the site wrapper ----------
export function peerFacts(session) {
  const specs = session.network.config.tools || [];
  const origin = new URL(session.base).origin;
  const asked = new Set(), egress = new Set();
  for (const s of specs) {
    for (const k of s?.allow?.to_downstream?.sly_data || []) asked.add(k);
    for (const ref of s?.tools || []) {
      const u = typeof ref === "string" ? ref : ref?.url;
      if (typeof u === "string" && /^https?:\/\//i.test(u)) {
        try { const o = new URL(u).origin; if (o !== origin) egress.add(o); } catch { /* ignore */ }
      }
    }
  }
  return { peer_requested_fields: [...asked].sort(), egress_origins: [...egress].sort() };
}
