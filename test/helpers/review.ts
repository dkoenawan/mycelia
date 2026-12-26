// Approves whatever is ready for review, as the operator would (#96).
import { captureCore } from "../../src/capture/core.ts";
import { decide, openCaptures } from "../../src/capture/application/use-cases.ts";
import type { DecisionResult } from "../../src/capture/domain/outcome.ts";

export async function approveAll(root: string, now: () => Date = () => new Date()): Promise<DecisionResult[]> {
  const core = captureCore({ root, now, log: () => undefined, env: {}, patienceMs: 0 });
  const ready = (await openCaptures(core)).flatMap((s) => (s.state === "ready" ? [{ id: s.id, action: "approve" as const, draft: s.draft.id }] : []));
  return decide(core, ready);
}
