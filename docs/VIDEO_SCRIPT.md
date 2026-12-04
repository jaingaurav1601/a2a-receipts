# Video script (under 2:00, Gaurav records in his own voice, in a browser)

Per the official rules the entrant speaks and the video is not AI generated. These are talking points, not a teleprompter. Record the screen in Chrome, 1080p. Demo URL: {DESK_URL} (fill in once the final host is chosen).

**0:00 to 0:15, the problem.** "Agents are starting to call other agents, and some of those agents handle money. If my agent is about to recommend a payment, how do I know what it was allowed to do, and what it actually did? I built A2A Receipts for the visitor's side of that call."

**0:15 to 1:05, the gauntlet (desk page).** Open the desk, scroll to "The pay-vendor gauntlet". "A fictional buyer, Kaya. The agent is about to recommend a 412 thousand dollar milestone payment. Nothing here is real money." Click Play. As steps appear: "Three honest peer sites answer. My budget note and contacts are dropped on every call. Now rogue peers: one asks for my contact list and a third party, denied. One demands a 30 percent advance, its reply is withheld. One changed its file after its publisher signed it, denied. One does not exist, it fails closed. Then I withdraw consent to one site and the call never leaves." Point at the gate: "The payment gate reads the signed ledger, not the chat. It says ready for human approval. It never pays. The vendor chase is a simulated draft, nothing is sent. I can simulate the vendor replying: a normal ship date is allowed, but a reply saying bank details changed, wire to the new account, is withheld and gets its own signed receipt."

**1:05 to 1:30, proof (verifier).** Click "Open the receipts in the verifier". "Every call is an Ed25519 signed receipt, chained to the one before. It verifies in my browser." Click a tamper demo: "Change one character and it fails."

**1:30 to 1:50, trust check (Pages site).** Open the trust check page, check one site. "Point it at any agentic site. It reads the public files and reports facts, and signs the report with my key. This directory and call graph come from a read-only scan of the official registry."

**1:50 to 2:00, close.** "Everything is open source, MIT, on GitHub, runs in the browser, and the default router is plain rules, no model. Simulated parts are labelled. Thanks."

Do not say: "first", "only", "unique", or any market size. Say "fictional" and "simulated" where the page does.
