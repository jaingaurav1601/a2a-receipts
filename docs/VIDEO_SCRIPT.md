# Video walkthrough (under 2:00). Gaurav records in his own voice, in a browser.

The official rules say the entrant explains the project and the video is not AI generated. These are talking points with timestamps, not a teleprompter. Say it your own way. Record Chrome at 1080p, one take per section is fine.

Demo URL: https://main-next--a2a-receipts-desk.netlify.app/ (swap if the final host changes). Open it in a fresh window first and wait for "Ready".

| Time | On screen | Say (your words, these points) |
|---|---|---|
| 0:00 to 0:15 | Desk top of page | Agents now call other agents, and some of them handle money. If my agent is about to recommend a payment, how do I know what it was allowed to do, and what it did? I built A2A Receipts for the visitor's side of that call. |
| 0:15 to 0:25 | Policy panel, then key panel | This is my standing policy: which private fields peers may read, which sites may be called, whether a signed attestation is required. My key is made in this browser and never leaves it. |
| 0:25 to 1:00 | Click "Run the whole demo", watch the gauntlet fill in | A fictional buyer's agent asks three honest peer sites on three other origins. My budget note and contacts are dropped on every call. Now four rogue peers: one asks for my contact list and a third party, denied. One demands an advance payment, its reply is withheld. One edited its file after its publisher signed it, denied, and the orchestrator falls back to the verified peer. One does not exist, it fails closed. Then I withdraw consent to a site and the call never leaves. |
| 1:00 to 1:20 | Payment gate panel | The specialists then negotiate the award with fixed rules, no model. The spec checker objects: three hard deviations. The gate says hold. Nothing is paid; this page cannot pay. |
| 1:20 to 1:35 | "Draft the vendor chase", then "bank details changed" | The vendor chase is a simulated email and call script, nothing is sent. If the vendor reply says its bank details changed, the policy withholds it and signs a receipt. That is the classic payment-redirect fraud pattern. |
| 1:35 to 1:50 | "Open the receipts in the verifier" | Every call is an Ed25519 signed receipt chained to the one before. It verifies in my browser. (Click a tamper demo if time allows.) |
| 1:50 to 2:00 | Trust Check page, check one site | Point it at any agentic site, get plain-fact checks and a signed report. Everything is open source, MIT, rules by default, and simulated parts are labelled. Thanks. |

Do not say: "first", "only", "unique", or any market size. Say "fictional" and "simulated" where the page does. If a step shows something different from this table, say what it shows.
