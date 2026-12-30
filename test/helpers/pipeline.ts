// Builds a CaptureContext over a temp vault with a FakeProvider.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { FakeProvider, type FakeResponder } from "../../src/notes/adapters/fake.ts";
import { staged } from "./staged.ts";
import { Journal } from "../../src/notes/adapters/journal.ts";
import { Ledger } from "../../src/notes/adapters/ledger.ts";
import type { CaptureContext } from "../../src/capture/application/ports.ts";
import { FlatTargetIndex } from "../../src/notes/adapters/targets.ts";
import { captureItems } from "../../src/capture/adapters/items.ts";
import { webPages } from "../../src/notes/adapters/fetch.ts";
import { noResearch } from "../../src/notes/application/ports.ts";
import { buildNames, scanAsks, vaultFiles } from "../../src/notes/adapters/vault-files.ts";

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

export async function makeContext(root: string, responder: FakeResponder, extra: Partial<Omit<CaptureContext, "ledger" | "journal">> = {}): Promise<CaptureContext & { ledger: Ledger; journal: Journal; env: NodeJS.ProcessEnv; fake: FakeProvider; logs: string[] }> {
  const stateDir = path.join(root, ".state/ingest-inbox");
  mkdirSync(stateDir, { recursive: true });
  const vault = buildNames(root);
  const fake = new FakeProvider(responder);
  const logs: string[] = [];
  const env = { MYCELIA_INGEST_ALLOW_PRIVATE: "1" };
  return {
    review: null, root, run: "2026-10-01T06:00:00Z", runDate: "2026-10-01", files: vaultFiles(root), vault,
    targets: await FlatTargetIndex.load(root, vault), asks: await scanAsks(root),
    ledger: new Ledger(path.join(stateDir, "ledger.jsonl")), journal: new Journal(root, stateDir),
    provider: fake, research: noResearch, web: webPages(env), items: captureItems(root), log: (m) => { logs.push(m); },
    env, fake, logs, ...extra,
  };
}
