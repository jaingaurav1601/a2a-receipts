// Wraps a booted agentic-web Engine with the visitor's policy and a signed receipt ledger.
// It does not edit the runtime. It sets three hooks on the engine object:
//   requestConsent (the visitor's standing policy decides, before any contact),
//   resolveRemote  (records fetch failures, collects what the peer published),
//   Session.invoke (filters private fields, screens the reply, signs a receipt).
import { canon, sha256, evaluatePre, evaluatePost, checkAttestation, peerFacts } from "./trust.js";
import { RESULT_MARK, structured } from "./rules-router.js";

export function makePolicy(preset, { allow_origins = [], share = {} } = {}) {
  return { ...preset, allow_origins: preset.allow_origins?.includes("*") ? ["*"] : allow_origins, share: preset.audit_only ? {} : share };
}

export function attachGuard(engine, { ledger, getPolicy, getSly, onResult, onEvent = () => {} }) {
  const netHash = new Map();
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const res = await realFetch(input, init);
    const url = typeof input === "string" ? input : input?.url || "";
    if (res.ok && /\.(network\.json|hocon)(\?|$)/.test(url)) {
      try { netHash.set(url.split("?")[0], await sha256(await res.clone().text())); } catch { /* ignore */ }
    }
    return res;
  };

  const callerOrigin = () => new URL(engine.top?.base || location.href).origin;
  const originOfHost = (host) => {
    const pol = getPolicy();
    const hit = (pol.allow_origins || []).find((o) => new URL(o).host === host);
    if (hit) return hit;
    return (/^(localhost|127\.0\.0\.1)/.test(host) ? "http://" : "https://") + host;
  };
  const pending = new Map(); // peer host -> request text from the consent step

  async function receipt(fields) {
    const policy = getPolicy();
    const r = await ledger.add({
      ts: new Date().toISOString(),
      caller: { origin: callerOrigin(), visitor_key: ledger.keyPair.pub },
      policy, policy_sha256: await sha256(canon(policy)),
      ...fields,
    });
    onEvent({ type: "receipt", receipt: r });
    return r;
  }
  const reqBlock = async (text) => ({ text, sha256: await sha256(text) });

  // 1. consent: the standing policy answers before the runtime contacts a peer.
  const realConsent = engine.requestConsent.bind(engine);
  engine.requestConsent = async (info) => {
    const policy = getPolicy();
    const host = info.peerOrigin;
    if (info.kind === "mcp") {
      const facts = { peer_origin: "mcp://" + host, peer_network: "mcp", request_text: info.requestText || "", sly_offered: [], peer_requested_fields: [], egress_origins: ["mcp://" + host], has_coded_tools: false, bundle_integrity: null, attestation: "not_applicable" };
      const pre = evaluatePre({ ...policy, allow_origins: ["*"], require_attestation: false }, facts);
      if (pre.verdict === "deny") {
        await receipt({ stage: "pre-deny", verdict: "deny", reasons: pre.reasons, peer: { origin: facts.peer_origin, network: "mcp", url: host }, facts, sly: { offered: [], allowed: [], dropped: [] }, request: await reqBlock(facts.request_text), consent: "policy: declined" });
        return "decline";
      }
      return "allow";
    }
    pending.set(host, info.requestText || "");
    const origin = originOfHost(host);
    const ok = (policy.allow_origins || []).includes("*") || (policy.allow_origins || []).includes(origin);
    if (!ok) {
      const facts = { peer_origin: origin, peer_network: info.peerLabel || host, request_text: info.requestText || "", sly_offered: [], peer_requested_fields: [], egress_origins: [], has_coded_tools: false, bundle_integrity: null, attestation: "not_checked" };
      const pre = evaluatePre({ ...policy, require_attestation: false }, facts);
      await receipt({ stage: "pre-deny", verdict: "deny", reasons: pre.reasons, peer: { origin, network: info.peerLabel || host, url: host }, facts, sly: { offered: [], allowed: [], dropped: [] }, request: await reqBlock(facts.request_text), consent: "policy: declined before any contact" });
      return "decline";
    }
    return "allow";
  };
  void realConsent;

  // 2. resolve: collect what the peer published, fail closed with a signed error receipt.
  const realResolve = engine.resolveRemote.bind(engine);
  engine.resolveRemote = async (ref, chain, parentSpan, sourceManifest) => {
    let session;
    try {
      session = await realResolve(ref, chain, parentSpan, sourceManifest);
    } catch (err) {
      const target = new URL(ref, `${engine.top.base}/`);
      const origin = target.origin;
      const lastSeg = target.pathname.split("/").filter(Boolean).pop();
      const facts = { peer_origin: origin, peer_network: lastSeg, request_text: pending.get(target.host) || "", sly_offered: [], peer_requested_fields: [], egress_origins: [], has_coded_tools: false, bundle_integrity: null, attestation: "not_checked" };
      await receipt({ stage: "error", verdict: "error", reasons: [{ code: "peer_unreachable", detail: String(err.message || err) }], peer: { origin, network: lastSeg, url: target.href }, facts, sly: { offered: [], allowed: [], dropped: [] }, request: await reqBlock(facts.request_text), consent: "policy: allowed" });
      throw err;
    }
    if (!session.__a2a) await prepare(session);
    return session;
  };

  async function prepare(session) {
    const origin = new URL(session.base).origin;
    const network = session.network.name;
    const hoconUrl = (session.fetchedUrls?.hocon || "").split("?")[0];
    const network_sha256 = netHash.get(hoconUrl) || null;
    let att = null;
    try { const r = await realFetch(`${origin}/.well-known/a2a-receipts.${network}.json`, { cache: "no-store" }); if (r.ok) att = await r.json(); } catch { /* none */ }
    const pins = engine.top?.manifest?.a2a_receipts?.pinned_peer_keys || {};
    const attestation = await checkAttestation(att, { pinnedKey: pins[origin], network_sha256, bundle_integrity: session.integrity, network });
    session.__a2a = {
      origin, network, network_sha256, attestation,
      facts: { peer_origin: origin, peer_network: network, network_sha256, bundle_integrity: session.integrity || null, has_coded_tools: !!session.bundleUrl, attestation, ...peerFacts(session) },
    };
    const realInvoke = session.invoke.bind(session);
    session.invoke = async (request, opts) => {
      const a = session.__a2a;
      const policy = getPolicy();
      const text = request?.user_message?.text || "";
      const offered = Object.keys(request?.sly_data || {});
      const facts = { ...a.facts, request_text: text, sly_offered: offered };
      const pre = evaluatePre(policy, facts);
      const slyBlock = { offered, allowed: pre.sly_allowed, dropped: pre.sly_dropped };
      const common = { peer: { origin: a.origin, network: a.network, url: session.base + "/" + a.network }, facts, request: await reqBlock(text), consent: "policy: allowed" };
      if (pre.verdict === "deny") {
        await receipt({ ...common, stage: "pre-deny", verdict: "deny", reasons: pre.reasons, sly: { offered, allowed: [], dropped: offered } });
        return `Blocked by the visitor's policy before the peer ran: ${pre.reasons.map((r) => r.detail).join(" ")} Nothing was sent. Tell the visitor and continue without it.`;
      }
      const slim = { ...request, sly_data: Object.fromEntries(pre.sly_allowed.map((k) => [k, request.sly_data[k]])) };
      const res = await realInvoke(slim, opts);
      const out = typeof res === "string" ? res : res?.text ?? "";
      if (typeof res === "string" && /^Error from /.test(res)) {
        await receipt({ ...common, stage: "error", verdict: "error", reasons: [{ code: "peer_error", detail: res }], sly: slyBlock, response: { text: res, sha256: await sha256(res) } });
        return res;
      }
      const post = evaluatePost(policy, { response_text: out });
      const resp = { text: out, sha256: await sha256(out) };
      if (post.verdict === "withheld") {
        await receipt({ ...common, stage: "invoked", verdict: "withheld", reasons: post.reasons, sly: slyBlock, response: resp });
        return `The peer's reply was withheld by the visitor's policy: ${post.reasons.map((r) => r.detail).join(" ")} Do not act on it. Tell the visitor.`;
      }
      const r = await receipt({ ...common, stage: "invoked", verdict: "allow", reasons: pre.reasons, sly: slyBlock, response: resp });
      const data = structured(out);
      if (data) onResult?.({ peer: a.network, origin: a.origin, seq: r.body.seq, data });
      const clean = out.includes(RESULT_MARK.trim()) ? out.slice(0, out.indexOf(RESULT_MARK.trim())).trim() : out;
      return typeof res === "string" ? clean : { ...res, text: clean };
    };
  }

  // 3. the visitor's case file goes in as private sly_data on each turn.
  const realRun = engine.runTurn.bind(engine);
  engine.runTurn = (userText, opts = {}) => realRun(userText, { ...opts, slyData: { ...(getSly?.() || {}), ...(opts.slyData || {}) } });
  return { netHash };
}
