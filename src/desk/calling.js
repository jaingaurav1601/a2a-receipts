// Calling: a provider interface for agent-to-vendor calls. Only the simulated provider is enabled.
// A real provider needs (1) the vendor's consent to an automated call, (2) a voice provider account, and
// (3) the visitor's explicit approval of each call. None of those exist in this build, so place() refuses.
// Every provider returns the same shape, so a real one can be dropped in later without touching the desk.
//   plan(ctx)   -> { script: [{who, text}], note }       builds the words, never dials
//   place(ctx)  -> { transcript: [{who, text}], simulated: boolean }
export class CallProvider {
  constructor({ id, label, enabled = false, why = "" }) { this.id = id; this.label = label; this.enabled = enabled; this.why = why; }
  plan() { throw new Error("not implemented"); }
  async place() { throw new Error("not implemented"); }
}
export function callScript({ vendorName, packageId, issues }) {
  return [
    { who: "Agent", text: `Hello, this is the Kaya procurement desk assistant, an automated agent acting for Dana Whitfield (fictional). I am calling about ${packageId}.` },
    { who: "Agent", text: issues.length ? `Before any payment we need: ${issues.join(" ")}` : "Can you confirm the ship date and the test report?" },
    { who: "Agent", text: "I will not discuss pricing or our budget. I will note your answer and pass it to Dana. Please do not change payment details by phone or email." },
  ];
}
export class SimulatedCallProvider extends CallProvider {
  constructor() { super({ id: "simulated", label: "Simulated (default, nothing is dialled)", enabled: true }); }
  plan(ctx) { return { script: callScript(ctx), note: "Simulated. Nothing is dialled, recorded or sent." }; }
  async place(ctx, reply) {
    const t = this.plan(ctx).script.concat([{ who: `${ctx.vendorName} (simulated)`, text: reply }]);
    return { transcript: t, simulated: true };
  }
}
export class RealCallProvider extends CallProvider {
  constructor() { super({ id: "real", label: "Real voice provider (disabled)", enabled: false, why: "Needs the vendor's consent to an automated call, a voice provider account, and your approval of each call. None is set up in this build." }); }
  plan(ctx) { return { script: callScript(ctx), note: this.why }; }
  async place() { throw new Error("Real calls are disabled: " + this.why); }
}
export const PROVIDERS = [new SimulatedCallProvider(), new RealCallProvider()];
export const defaultProvider = () => PROVIDERS.find((p) => p.enabled);
