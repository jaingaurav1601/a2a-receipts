# Devpost text (draft, for Gaurav to edit and submit)

**A2A Receipts: the visitor's side of every agent call**

When one agent calls another, the person behind it has no record of what the agent was allowed to do or what it did. A2A Receipts is an open agentic website where a visitor's standing policy (what private fields peers may read, which origins may be called, whether a signed attestation is required, whether payment demands in a reply are accepted) is checked before any peer agent is contacted, and every call returns an Ed25519 signed receipt, chained to the one before. A verifier page replays the receipts and the policy and shows what a tampered receipt looks like.

**What you can try**
- The desk (conforming open agentic website: manifest, network file, runtime, chat interface). A "pay-vendor gauntlet" runs a fictional buyer's agent through three honest peer sites and four rogue ones across five origins, plus a revoked consent. Each stop is a signed receipt. A simulated vendor can reply with a normal ship date (allowed) or a bank-details change (withheld, a classic payment-fraud pattern). After the run the specialists negotiate the award by fixed rules (gate G1 to G7, ported from the earlier repo, parity-tested against its Python output) and an orchestrator falls back to a verified peer when a tampered one is refused. A payment gate reads the ledger and the negotiation, and holds. The payment and the vendor chase are simulated and labelled; nothing is paid, emailed or called.
- The verifier: re-checks signatures, chain and policy in the browser; tamper demos.
- The workbench: lints an agentic site against the published profile and repairs what can be repaired.
- Trust Check (separate origin): point it at any agentic site, get plain-fact checks and a signed report. A directory and call graph and a scoreboard come from a read-only scan of the official registry. Facts about published files, not a quality ranking.

**How it is built.** The Cognizant agentic-web runtime is vendored unchanged and wrapped by hooks. Signing uses WebCrypto Ed25519 with a non-extractable key in IndexedDB. The default router is deterministic rules (no model, no key). A bring-your-own-key router can replace it. Three procurement specialists (bid leveling, spec compliance, delivery risk) are separate peer sites running as SRI-pinned coded-tool bundles; their logic is adapted from my earlier repo jaingaurav1601/a2a-procurement-desk, rewritten in JavaScript on 2026-12-04 and parity-tested against the Python outputs. All data is fictional.

**Honest limits.** Peers using coded tools are linted with a temporary patched copy of the skill linter (the stock one rejects class tools); the desk passes the unmodified linter. Pre-qualification and catalog specialists from the earlier repo are not ported, so gate rules G2 and G3 never fire. Rules cannot catch every unsafe reply: the screen covers advance or commitment demands and instruction overrides. We have not claimed novelty: other trust and audit tools are in the registry (see docs/MARKET.md).

Open source, MIT. Repo: https://github.com/jaingaurav1601/a2a-receipts
