// The one inbox note that lists the drafts waiting for review (#96). Pure.

export const WAITING_NOTE = "captures-to-review";
/** Marks the note as Mycelia's own, so a note of the operator's with the same name is never touched. */
export const WAITING_MARK = "capture_review: true";

export interface WaitingEntry {
  id: string;
  title: string;
}

function inline(s: string): string {
  return s.replace(/[[\]`|\r\n]+/g, " ").trim();
}

/** The note, or null when nothing is waiting. `created` carries over from the note it replaces. */
export function renderWaitingNote(entries: readonly WaitingEntry[], date: string, created = date): string | null {
  if (entries.length === 0) return null;
  const n = entries.length;
  return [
    "---", `name: ${WAITING_NOTE}`, `description: ${String(n)} drafted capture${n === 1 ? "" : "s"} waiting for your review`, "type: reference",
    `created: ${created}`, `updated: ${date}`, WAITING_MARK, "---", "",
    "These captures are drafted. Nothing lands until you approve it.", "",
    ...entries.map((e) => `- ${inline(e.title)} ([[${e.id}]])`), "",
    "Ask Claude in your Mycelia project what is waiting, or run `mycelia capture status`. This note updates itself, and goes when nothing is waiting.", "",
  ].join("\n");
}
