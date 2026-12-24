// The pull run's daily-note block (REQ-032, #97): how many rows were saved, and
// links to any asks. What lands later is in the drafting run's own block. Pure.

export interface RunSummary {
  /** "HH:MM" UTC. */
  time: string;
  counts: Readonly<Record<string, number>>;
  /** Repo-relative paths of new asks. */
  asks: readonly string[];
}

const ORDER = ["saved", "failed", "stopped"] as const;

function link(rel: string): string {
  return `[[${rel.slice(rel.lastIndexOf("/") + 1).replace(/\.md$/i, "")}]]`;
}

export function renderSummary(s: RunSummary): string {
  const parts = ORDER.filter((k) => (s.counts[k] ?? 0) > 0 || k === "saved").map((k) => `${String(s.counts[k] ?? 0)} ${k}`);
  const lines = [`## Phone capture (${s.time} UTC)`, "", `- ${parts.join(", ")} from phone capture`];
  if (s.asks.length > 0) lines.push(`- Asks: ${[...new Set(s.asks)].map(link).join(", ")}`);
  return `${lines.join("\n")}\n`;
}
