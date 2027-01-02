// What `goals show` tells about a year (#122): the saved goals, what the note
// holds beyond them, and the code that names exactly this draft. Pure.
import { createHash } from "node:crypto";
import type { MainGoal, SecondaryGoal } from "./model.ts";
import { parseDetailed } from "./parse.ts";

export interface YearView {
  year: number;
  state: "none" | "draft" | "signed-off";
  /** The draft's code (see `draftCode`), or null when there is no draft. */
  code: string | null;
  mainGoals: MainGoal[];
  secondaryGoals: SecondaryGoal[];
  /** What the note holds beyond the goals above. A save drops it. */
  notOnChart: string[];
  /** The signed-off goals that signing off this draft would archive, or null. */
  replaces: { signedOff: string | null; notOnChart: string[] } | null;
  warnings: string[];
  /** The names of the notes in `20-areas/`. */
  knownAreas: string[];
}

/** In place of a draft's code: the year has no draft. */
export const NO_DRAFT = "none";

/** The code of a draft: the first 12 characters of the SHA-256 of the whole note, so any edit changes it. */
export function draftCode(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 12);
}

/**
 * What the note holds beyond goals, pillars, actions and areas, in note order.
 * Change entries count only in a draft: a sign-off carries over those of the
 * goals it replaces.
 */
export function notOnChart(text: string, state: "draft" | "signed-off"): string[] {
  const note = parseDetailed(text);
  const changes = state === "draft" ? note.changes.map((c) => ({ text: `Change on ${c.raw}`, line: c.line })) : [];
  return [...note.extra, ...changes].sort((a, b) => a.line - b.line).map((e) => e.text);
}
