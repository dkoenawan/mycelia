// Builds an ItemContext over a temp vault with a FakeProvider.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { FakeProvider, type FakeResponder } from "../../src/notes/adapters/fake.ts";
import { staged } from "./staged.ts";
import { scanAsks } from "../../src/ingest/asks.ts";
import { Journal } from "../../src/ingest/journal.ts";
import { Ledger } from "../../src/ingest/ledger.ts";
import type { ItemContext } from "../../src/ingest/run.ts";
import { FlatTargetIndex } from "../../src/notes/adapters/targets.ts";
import { buildNames } from "../../src/notes/adapters/vault-files.ts";

export const BOOTSTRAP_AREA = (slug: string, description: string): string => [
  "---", `name: ${slug}`, `description: ${description}`, "type: area", "created: 2026-09-27", "updated: 2026-09-27", "---", "",
  "Projects that serve this area — link each one here as a wikilink, e.g. `[[project-slug]]`,",
  `and link back to this area from the project note with [[${slug}]]:`, "", "-", "",
  "Resources with reusable patterns for this area — link each `30-resources/` note, e.g.",
  "`[[resource-slug]]`:", "", "-", "",
].join("\n");

export { canaryOf } from "./staged.ts";

/** A responder that plans one topic and places it under `targets` (unfiled: no branch is given). */
export function placing(targets: string[], title = "Designing agentic workflows"): FakeResponder {
  return staged({ topics: [{ title }], places: [{ targets }] });
}

/** A capture too thin for a note: the plan says so, research finds nothing, and the note written from the source alone fails review, so it is held. */
export function thinCapture(): FakeResponder {
  return staged({ thin: true, review: () => ({ verdict: "fail", findings: [{ type: "missing-content", detail: "The source says too little to teach the topic." }] }) });
}

export async function makeContext(root: string, responder: FakeResponder, extra: Partial<ItemContext> = {}): Promise<ItemContext & { fake: FakeProvider; logs: string[] }> {
  const stateDir = path.join(root, ".state/ingest-inbox");
  mkdirSync(stateDir, { recursive: true });
  const vault = buildNames(root);
  const fake = new FakeProvider(responder);
  const logs: string[] = [];
  return {
    review: null, root, run: "2026-10-01T06:00:00Z", runDate: "2026-10-01", vault,
    targets: await FlatTargetIndex.load(root, vault), asks: await scanAsks(root),
    ledger: new Ledger(path.join(stateDir, "ledger.jsonl")), journal: new Journal(root, stateDir),
    provider: fake, env: { MYCELIA_INGEST_ALLOW_PRIVATE: "1" }, log: (m) => { logs.push(m); },
    fake, logs, ...extra,
  };
}
