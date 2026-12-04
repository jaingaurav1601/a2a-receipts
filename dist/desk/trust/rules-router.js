// A small deterministic router that speaks the OpenAI chat-completions streaming format.
// It is rules, not a language model: it picks tools by keyword and writes answers by
// copying facts out of tool results. It is here so judges can run the whole demo with
// no key and no paid service. A visitor can still add their own model key in settings.

export const RESULT_MARK = "\n\n<!--A2A-RESULT ";
export const RESULT_END = " -->";

const KEYWORDS = [
  ["bid_leveling", /\b(bids?|quotes?|scope|level(ing)?|award|vendors?|price|prices|cheapest)\b/i],
  ["spec_compliance", /\b(spec|specs|submittal|compliance|complies|comply|deviation|deviations)\b/i],
  ["delivery_risk", /\b(deliver\w*|late|lead[- ]?times?|schedule|po|pos|risk|float|slip\w*)\b/i],
  ["dealfinder_desk", /\b(deals?|dealfinder|discounts?|cheaper|shop around)\b/i],
  ["fasttrack_desk", /\b(fast|quick|rush|fasttrack|fast-track|expedite)\b/i],
  ["bid_leveling_v2", /\b(v2|second opinion|alternate leveler|bid[ _]leveling[ _]v2)\b/i],
  ["ghost_desk", /\b(ghost|unpublished)\b/i],
];
const CORE = ["bid_leveling", "spec_compliance", "delivery_risk"];

function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return i;
  return -1;
}
const textOf = (m) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p) => p.text || "").join("") : "");

function strip(text) {
  const i = text.indexOf(RESULT_MARK.trim());
  return i >= 0 ? text.slice(0, i).trim() : text;
}
function structured(text) {
  const i = text.indexOf("<!--A2A-RESULT ");
  if (i < 0) return null;
  const j = text.indexOf(RESULT_END, i);
  try { return JSON.parse(text.slice(i + 15, j)); } catch { return null; }
}

function bullets(env, n = 6) {
  const fs = (env.findings || []).filter((f) => f.needs_human || f.confidence >= 0.9).slice(0, n);
  return fs.map((f) => `- ${f.statement}${f.needs_human ? " (needs a person)" : ""}`).join("\n");
}

// Turn a coded-tool result (JSON text) into a peer's reply, with the structured data attached.
function peerReply(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return raw; }
  if (data && data.ok === false) return `I could not run: ${data.error}`;
  const envs = data.specialists ? data.specialists : [data];
  const lines = [];
  for (const e of envs) {
    const r = e.result || {};
    if (e.specialist === "bid_leveling") {
      lines.push(`Bid leveling for ${e.package_id}: ${r.recommendation?.award ? `recommend ${r.recommendation.award}, subject to conditions` : "no award yet"}.`);
    } else if (e.specialist === "spec_compliance") {
      lines.push(`Spec check: ${r.deviations} deviation(s), ${r.needs_review} item(s) need review. ${r.recommendation}`);
    } else if (e.specialist === "delivery_risk") {
      lines.push(`Delivery: ${r.late} PO(s) late, ${r.at_risk} at risk on history, ${r.thin} with thin float.`);
    } else if (e.specialist === "lead_time_forecast") {
      lines.push(`Lead-time forecast for ${r.forecasts?.length || 0} line(s) from history.`);
    }
    const b = bullets(e);
    if (b) lines.push(b);
  }
  lines.push("Model: rules-v0.1 (deterministic, no LLM). A person confirms any award or approval.");
  return lines.join("\n") + RESULT_MARK + JSON.stringify(data) + RESULT_END;
}

export function route(body) {
  const messages = body.messages || [];
  const tools = (body.tools || []).map((t) => t.function?.name).filter(Boolean);
  const lu = lastUserIndex(messages);
  const after = messages.slice(lu + 1);
  const toolMsgs = after.filter((m) => m.role === "tool");
  const userText = lu >= 0 ? textOf(messages[lu]) : "";
  const system = textOf(messages.find((m) => m.role === "system") || {});

  if (toolMsgs.length) {
    const outs = toolMsgs.map((m) => textOf(m));
    const isPeerAgent = tools.length === 0 || /^run_/.test(after.find((m) => m.tool_calls)?.tool_calls?.[0]?.function?.name || "");
    if (isPeerAgent) return { content: peerReply(outs[0]) };
    const parts = outs.map((o) => {
      if (/^The user declined to contact/.test(o)) return "- A peer was not contacted: " + o.replace(/^The user declined to contact /, "your policy declined ").replace(/ Proceed.*$/, "") + " See the receipt for the reason.";
      if (/^Error from |^Skipped /.test(o)) return "- " + o;
      let t = typeof o === "string" ? o : JSON.stringify(o);
      try { const j = JSON.parse(t); if (j && typeof j.text === "string") t = j.text; } catch { /* plain text */ }
      return strip(t);
    });
    return { content: "Here is what the peers returned. Each call has a signed receipt in your ledger.\n\n" + parts.join("\n\n") };
  }

  // Peer front agent: call its coded tool.
  const runTool = tools.find((t) => /^run_/.test(t));
  if (runTool) return { toolCalls: [{ name: runTool, args: {} }] };

  // Desk front agent: pick peers by keyword.
  const picked = [];
  if (/\b(full|everything|all three|review|package|check it all)\b/i.test(userText)) for (const c of CORE) picked.push(c);
  for (const [name, re] of KEYWORDS) if (re.test(userText) && !picked.includes(name)) picked.push(name);
  const callable = picked.filter((p) => tools.includes(p));
  if (callable.length) return { toolCalls: callable.map((name) => ({ name, args: { request: userText.slice(0, 120) } })) };
  return { content: "I can ask the peer sites to level bids, check a submittal against the spec, or assess delivery risk. Say which, or ask for a full review of the package. " + (system ? "" : "") };
}

function sse(obj) { return `data: ${JSON.stringify(obj)}\n\n`; }

export function buildStream(decision) {
  let out = "";
  if (decision.toolCalls) {
    decision.toolCalls.forEach((c, i) => {
      out += sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: `call_${Date.now().toString(36)}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } }] } }] });
    });
    out += sse({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  } else {
    const text = decision.content;
    for (let i = 0; i < text.length; i += 400) out += sse({ choices: [{ index: 0, delta: { content: text.slice(i, i + 400) } }] });
    out += sse({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  }
  return out + "data: [DONE]\n\n";
}

// Intercept fetch calls to <anything>/rules/v1/chat/completions.
export function installRulesRouter(target = globalThis) {
  if (target.__a2aRules) return;
  const real = target.fetch.bind(target);
  target.__a2aRules = true;
  target.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (/\/rules\/v1\/chat\/completions$/.test(url.split("?")[0])) {
      const body = JSON.parse(init?.body || "{}");
      return new Response(buildStream(route(body)), { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return real(input, init);
  };
}

export { structured, strip };
