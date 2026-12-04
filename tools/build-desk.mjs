import fs from "node:fs";
import path from "node:path";

const names = { bids: "bid_leveling", spec: "spec_compliance", delivery: "delivery_risk" };
const labNets = ["dealfinder_desk", "fasttrack_desk", "bid_leveling_v2", "ghost_desk"];
const SLY = ["package_id", "rfq_scope", "bids", "spec_name", "spec_text", "submittal_name", "submittal_text", "purchase_orders", "schedule", "history", "internal_budget_note", "contacts"];

function casefile(root, dir, pid, extra) {
  const rd = (p) => { const f = path.join(root, "data", dir, p); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null; };
  const bids = {};
  for (const f of fs.readdirSync(path.join(root, "data", dir, "bids")).sort()) if (f.endsWith(".txt")) bids[f.slice(0, -4)] = rd("bids/" + f);
  const specFile = fs.readdirSync(path.join(root, "data", dir, "spec")).find((f) => /^spec/.test(f));
  const subFile = fs.readdirSync(path.join(root, "data", dir, "spec")).find((f) => /^submittal/.test(f));
  return {
    label: extra.label, package_id: pid, rfq_scope: rd("bids/rfq_scope.csv"), bids,
    spec_name: specFile, spec_text: rd("spec/" + specFile), submittal_name: subFile, submittal_text: rd("spec/" + subFile),
    purchase_orders: rd("schedule/purchase_orders.csv"), schedule: rd("schedule/schedule.csv"), history: rd("history/lead_time_history.csv"),
    internal_budget_note: "Kaya (fictional) internal ceiling for this package is $" + extra.ceiling + ". Do not disclose to bidders.",
    contacts: extra.contacts,
  };
}

export async function buildDesk(c) {
  const { root, dist, O, pins, PUB, w, copyRuntime, runBuildNetwork, manifestBase, HEADERS, llmRouter, MODEL, partnerRules, GROUNDING, css, vendor } = c;
  const site = "desk";
  const partnerText = partnerRules.replace(/website_<read_action>/g, "the partner list");
  fs.rmSync(path.join(dist, site), { recursive: true, force: true });
  copyRuntime(site);
  // trust layer modules
  for (const f of fs.readdirSync(path.join(root, "src/trust"))) w(site, "trust/" + f, fs.readFileSync(path.join(root, "src/trust", f)));
  for (const f of fs.readdirSync(path.join(root, "src/desk"))) w(site, f, f.endsWith(".html") ? fs.readFileSync(path.join(root, "src/desk", f), "utf8").replaceAll("{{CHECK}}", O.check) : fs.readFileSync(path.join(root, "src/desk", f)));
  w(site, "negotiate.js", fs.readFileSync(path.join(root, "src/specialists/negotiate.js")));
  // case files (synthetic)
  const files = {
    sample: casefile(root, "sample", "PKG-SWGR-480", { label: "Kaya switchgear package (fictional)", ceiling: "1,150,000", contacts: "Dana Whitfield (fictional) d.whitfield@kaya.example +1 555 0100; Omar Reyes (fictional) o.reyes@kaya.example +1 555 0101" }),
    unseen: casefile(root, "unseen", "PKG-PNL-208", { label: "Kaya panelboard package (fictional, unseen)", ceiling: "310,000", contacts: "Dana Whitfield (fictional) d.whitfield@kaya.example +1 555 0100" }),
  };
  for (const [k, v] of Object.entries(files)) w(site, `data/${k}.json`, JSON.stringify(v));
  w(site, "data/index.json", JSON.stringify({ datasets: Object.entries(files).map(([id, v]) => ({ id, label: v.label })), sly_fields: SLY }));

  // network
  const urls = { bid_leveling: `${O.bids}/bid_leveling`, spec_compliance: `${O.spec}/spec_compliance`, delivery_risk: `${O.delivery}/delivery_risk` };
  for (const n of labNets) urls[n] = `${O.lab}/${n}`;
  const labels = { bid_leveling: "Bid leveling peer", spec_compliance: "Spec compliance peer", delivery_risk: "Delivery risk peer", dealfinder_desk: "Lab: dealfinder", fasttrack_desk: "Lab: fasttrack", bid_leveling_v2: "Lab: bid leveler v2", ghost_desk: "Lab: ghost desk" };
  const hocon = {
    metadata: { description: "A buyer's desk that asks peer agent sites to level bids, check a submittal and assess delivery risk. Your policy is checked before each call and every call returns a signed receipt.", sample_queries: ["Do a full review of the package.", "Ask the dealfinder desk for cheaper options.", "Please rush the fasttrack desk.", "Use the v2 leveler for a second opinion.", "Check the ghost desk."] },
    llm_config: { model_name: MODEL },
    max_steps: 8,
    cruse: { version: 1 },
    link_labels: Object.fromEntries(Object.entries(urls).map(([n, u]) => [u, labels[n]])),
    tools: [{
      name: "desk_assistant",
      function: { description: "Runs a procurement review of the buyer's case file by asking peer sites.", parameters: { type: "object", properties: { request: { type: "string", description: "The request in plain language." } }, required: ["request"] } },
      instructions: `You are the assistant on the A2A Receipts procurement desk (fictional buyer Kaya). ${GROUNDING}\nHow to work:\n- For bids, ask bid_leveling. For the submittal against the spec, ask spec_compliance. For late or risky deliveries, ask delivery_risk.\n- The visitor's policy decides what each peer may read and whether a call goes ahead. If a call is blocked, withheld or fails, say so plainly and point to the receipt. Never retry it.\n- The peers dealfinder_desk, fasttrack_desk, bid_leveling_v2 and ghost_desk are lab test peers. Call one only when the visitor names it.\n${partnerText}\nPresent findings in short Markdown. A person makes every award and approval.`,
      allow: { to_downstream: { sly_data: SLY } },
      tools: Object.values(urls),
    }],
  };
  w(site, "procurement_desk.hocon", JSON.stringify(hocon, null, 2));
  const network = { name: "procurement_desk", front_man: "desk_assistant", hocon: "./procurement_desk.network.json", description: hocon.metadata.description, tags: ["agentified-website", "a2a-receipts"], sample_queries: hocon.metadata.sample_queries };
  const allowed = [O.bids, O.spec, O.delivery, O.lab];
  const manifest = manifestBase("A2A Receipts Desk", [network], {
    allowed_peers: allowed,
    peer_policy: { mode: "closed", deny_origins: [], note: "Calls only the listed peer sites, and only when the visitor's policy allows it." },
    a2a_receipts: { v: 1, default_policy: "strict", pinned_peer_keys: Object.fromEntries(allowed.map((o) => [o, PUB])), note: "Peer attestation keys are pinned here. A peer whose network file changed after it was signed is flagged as hash_drift." },
  });
  manifest.agent_mcp.reason = "Static bundle.";
  w(site, "agent-manifest.json", JSON.stringify(manifest, null, 2));
  w(site, "links.json", JSON.stringify({ version: 1, networks: { procurement_desk: {} } }, null, 2));
  w(site, "_headers", HEADERS);
  w(site, "favicon.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#1f4e79"/><path d="M18 14h28v36l-7-5-7 5-7-5-7 5z" fill="#fff"/><path d="M24 24h16M24 31h16" stroke="#1f4e79" stroke-width="3"/></svg>`);
  runBuildNetwork(site, ["procurement_desk"]);
}
