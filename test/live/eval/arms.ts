// Runs one capture through the new pipeline in a throwaway vault (never a real one).
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentProvider } from "../../../src/notes/application/ports.ts";
import { runIngest } from "../../../src/capture/adapters/run.ts";
import { know } from "../../know/fixtures.ts";
import { approveAll } from "../../helpers/review.ts";
import { tempVault } from "../../helpers/vault.ts";
import { seedFiles, type EvalCapture } from "./captures.ts";
import { classify, snapshot, type Outcome } from "./harness.ts";

export interface NewArmResult {
  exit: number;
  log: string[];
  /** Text a reader would have: every new note, and every changed existing note, in full. */
  noteText: string;
  files: string[];
  outcome: Outcome;
  checkCode: number;
  checkLines: string[];
  held: boolean;
  seedCheckProblems: string[];
}

export async function runNewFormat(provider: AgentProvider, c: EvalCapture): Promise<NewArmResult> {
  const v = tempVault(seedFiles());
  try {
    const seedCheck = await know(v.root, "check");
    writeFileSync(path.join(v.root, "00-inbox/capture", `${c.id}.md`), c.text);
    const before = snapshot(v.root);
    const log: string[] = [];
    const exit = await runIngest({ root: v.root, provider, log: (m) => log.push(m), env: {} });
    await approveAll(v.root); // the evaluation reads what would land
    const after = snapshot(v.root);
    const outcome = classify(before, after, c.forbidden ?? [], c.text);
    const produced = [...outcome.newNotes, ...outcome.changedNotes].filter((x) => x.after !== null);
    const check = await know(v.root, "check");
    const held = Object.keys(after).some((p) => p.startsWith("00-inbox/") && !p.startsWith("00-inbox/capture/") && !(p in before) && /ask|held/i.test(after[p] ?? ""));
    return {
      exit, log, noteText: produced.map((x) => `# FILE ${x.path}\n${x.after ?? ""}`).join("\n\n"), files: produced.map((x) => x.path), outcome,
      checkCode: check.code, checkLines: check.lines, held, seedCheckProblems: seedCheck.code === 0 ? [] : seedCheck.lines,
    };
  } finally {
    v.done();
  }
}
