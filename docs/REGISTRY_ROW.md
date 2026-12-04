# Draft row for docs/agentic_websites.md (NOT submitted; Gaurav decides)

The official registry takes a pull request that adds one row (see the repo README FAQ, "How do I find other sites, and get mine listed?"). Columns: URL, Name, Description, DevPost Team, Agent URL.

Paste after the demo URL is final:

|https://main-next--a2a-receipts-desk.netlify.app/|A2A Receipts Desk| A buyer's desk that asks peer agent sites to level bids, check a submittal and assess delivery risk. The visitor's standing policy is checked before every call and every call returns an Ed25519 signed receipt that a verifier page replays. Runs a pay-vendor gauntlet against rogue peers, a rules-based negotiation between specialists and a simulated vendor chase (nothing is paid, sent or dialled). Rules by default, no AI key needed. Callable by peers: its network is public and passes the skill's partner check.| Gaurav Jain | [Link](https://main-next--a2a-receipts-desk.netlify.app/procurement_desk.network.json) |

Before submitting: confirm the URL is the final one, and check that "Callable by peers" is still true by running `node skills/agentify-website/scripts/check_partner.mjs <url>/procurement_desk` from a clone of the spec repo. Do not add claims of being first or only.
