# A2A Receipts

[![SPONSORED BY E2B FOR STARTUPS](https://img.shields.io/badge/SPONSORED%20BY-E2B%20FOR%20STARTUPS-ff3001?style=for-the-badge&labelColor=black)](https://e2b.dev/startups)

Receipts for the open agentic web. A trust layer that runs in the browser runtime of the [agentic web profile](https://github.com/cognizant-ai-labs/agentic-web): a visitor's policy is checked before any peer agent site is called, and every call returns an Ed25519-signed receipt of who authorised what.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

## License

MIT, Copyright (c) 2026 Gaurav Jain. See [LICENSE](LICENSE). `vendor/agentify-website` and the `runtime/` folders in `dist/` are the reference runtime from the agentic-web repo, Apache-2.0, with its `LICENSE.txt` kept intact beside it. That code remains under its own licence.

## What is in it

One entry, three parts, one story: a buyer's desk (fictional buyer "Kaya") that asks peer sites for help, and can prove what happened.

1. **Receipts (core).** `src/trust/`. Visitor policy (read, send, spend), Ed25519 receipts with WebCrypto, hash-chained, with a verifier that replays the policy on the recorded facts. Peers publish a build-time signed attestation that the desk pins.
2. **Procurement peers.** Three separate origins (bid leveling, spec compliance, delivery risk) that the buyer's browser orchestrates. Each is a published network plus a self-contained coded-tool bundle with an SRI digest, run in the runtime's sandbox worker.
3. **Workbench.** `src/desk/lint.js`. Lints an agentic site (manifest, network, links, bundle, secrets, allowed peers) and applies fixes to an in-memory copy. The desk lints clean. A broken fixture on the lab origin is repaired in the page.
4. **Lab.** Peers that misbehave on purpose: `dealfinder_desk` (reads a contact list, declares third-party egress), `fasttrack_desk` (its reply demands an advance payment), `bid_leveling_v2` (network file edited after it was signed), `ghost_desk` (listed but never published).

## Origins (Netlify)

| Site | URL |
|---|---|
| Desk, verifier, workbench | https://a2a-receipts-desk.netlify.app |
| Bid leveling peer | https://a2a-peer-bids.netlify.app |
| Spec compliance peer | https://a2a-peer-spec.netlify.app |
| Delivery risk peer | https://a2a-peer-delivery.netlify.app |
| Lab | https://a2a-peer-lab.netlify.app |

`dist/<site>/` is the exact folder to deploy for each site (no build step; `_headers` is needed for CORS and for the sandbox worker CSP).

## Honest labelling

- **No language model by default.** The default router is a deterministic rules router (`src/trust/rules-router.js`) that picks tools by keyword and copies facts from tool results. The desk page labels this "Rules router, no LLM" and hides the runtime's own "LLM" badge, which could not tell a rules router from a model. A visitor can add their own key.
- **Synthetic data.** Everything about Kaya, its vendors and its documents is invented and marked "(fictional)".
- **Adapted code.** The three specialists are a JavaScript port of the Python specialists in [a2a-procurement-desk](https://github.com/jaingaurav1601/a2a-procurement-desk) (MIT, written 2026-12-04, after the challenge period began on 2026-11-11). They are new work adapted for this entry. `tests/parity.test.mjs` compares the port with the Python output on the sample and an unseen package.
- **Runtime.** `vendor/agentify-website` is the reference runtime from the agentic-web repo (Apache-2.0, see its LICENSE.txt), used unchanged. The desk wraps three engine hooks (`requestConsent`, `resolveRemote`, `Session.invoke`) and `runTurn`; it edits no runtime file.
- **Linter note.** The skill's linter rejects every class tool because it targets sites with site actions. MVP spec 2.2 allows coded-tool bundles, so peers with a bundle are built with a temporary copy of the linter where only that one check is a note (`tools/build.mjs`). The desk itself has no coded tool and passes the unmodified linter.
- Fetching a peer's published files is not calling it. Policy is applied before the peer's code runs and before any private field is sent, but a denied peer's public files have been read.
- Attestation keys are build-time keys. The private key is not in this repo, so a clone can rebuild peers only with its own key.

## Tests

```
npm test            # trust layer, router, parity with the Python specialists
node tests/lint.test.mjs
node tools/build.mjs --env local && node tools/serve.mjs   # five local ports, then:
node tests/e2e.mjs http://localhost:9100/ shots            # clean-browser run, needs puppeteer-core and Chrome
```

## Layout

`src/trust` trust layer, guard, router · `src/specialists` ported specialists · `src/desk` desk, verifier, workbench · `tools/build.mjs` builds `dist/` · `data/` synthetic data and Python reference output · `vendor/` reference runtime.

## More

- Context and sources: [docs/MARKET.md](docs/MARKET.md)
- Video talking points: [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md)
- Devpost text draft: [docs/DEVPOST.md](docs/DEVPOST.md)
- Trust Check, directory and scoreboard (static, `dist/check`, published on GitHub Pages): https://jaingaurav1601.github.io/a2a-receipts/ . Regenerate the scan with `node tools/scan.mjs > data/scoreboard.json`.
