# Why this exists: context and sources

Every claim here links to the page it came from. We did not find a source for a market size of "agent-to-agent commerce" and we do not state one.

**Vendor payments are a proven fraud target.** The FBI's Internet Crime Complaint Center reports $2,770,151,146 in Business Email Compromise losses for 2024, out of $16.6 billion total reported losses (2024 IC3 Annual Report: https://www.ic3.gov/AnnualReport/Reports/2024_IC3Report.pdf). BEC is the crime where a payer is tricked into paying the wrong party. An agent that can recommend or make payments inherits this exposure.

**Prompt injection and excessive agency are named top risks for LLM apps.** The OWASP Top 10 for LLM Applications 2026 lists Prompt Injection as LLM01 and Excessive Agency as LLM03 (https://github.com/GenAI-Security-Project/GenAI-LLM-Top10, entry page https://genai.owasp.org/llmrisk/llm01-prompt-injection/). A peer agent's reply is untrusted input to the calling agent.

**Buyers are cautious about agent projects.** Gartner predicts over 40% of agentic AI projects will be canceled by the end of 2027 due to escalating costs, unclear business value or inadequate risk controls (https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027). Evidence of what an agent did, and did not do, is part of risk control.

**The challenge asks for this layer.** The official resources list "A trust or identity component that lets agents verify who they're talking to" and "An agentic website that books, compares or negotiates on your behalf by talking to other agentic websites or agents" as inspiration (https://cognizant-agenticweb.devpost.com/resources).

## What exists already (so we do not overclaim)

The official registry (https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md) already lists trust and audit tools, for example Agent Atlas, Agent Customs, FactGate, AegisWeave and ScopeGate Studio. We read their one-line descriptions, not their code. A2A Receipts does not claim to be the only one. What it tries to do well is the visitor's side of the call: a standing policy checked before any peer is contacted, an Ed25519 signed receipt for each call, and a verifier anyone can run.

## Who it is for

Teams that let an agent touch money or private files and need to show a reviewer what the agent was allowed to do and what it actually did. The demo uses a fictional procurement desk (Kaya) because procurement has clear private fields (budget ceiling, contacts) and clear commitments (payments).
