// `mycelia know hubs`: rebuild each hub's children list (ADR-0011). Only the
// text between the markers is generated; the scope and known-gaps sections, and
// everything else in the hub, belong to the operator and are never touched.
import path from "node:path";
import { HUB_END, HUB_START, type KnowIndex, type KnowNote } from "../../notes/index.ts";

export interface HubWrite {
  path: string;
  action: "created" | "updated" | "unchanged" | "skipped";
  /** Why a hub was skipped. */
  reason?: string;
  /** The new file text, for created and updated. */
  text?: string;
}

const oneLine = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

export function scaffold(name: string, today: string): string {
  return [
    "---", `name: ${name}`, `description: Hub for the ${name} branch.`, "type: hub", `created: ${today}`, `updated: ${today}`, "---", "",
    `# ${name}`, "",
    "## Scope", "", "_Operator: say what this branch covers, and what it leaves out and which slug owns that. Also set `scope:` above._", "",
    "## Children", "", HUB_START, HUB_END, "",
    "## Known gaps", "", "_None named yet._", "",
  ].join("\n");
}

/** Replace the text between the markers. Null when the markers are missing or out of order. */
export function fillChildren(text: string, lines: readonly string[]): string | null {
  const s = text.indexOf(HUB_START);
  const e = s < 0 ? -1 : text.indexOf(HUB_END, s + HUB_START.length);
  if (s < 0 || e < 0) return null;
  const block = lines.length > 0 ? lines.join("\n") : "_No notes yet._";
  return `${text.slice(0, s + HUB_START.length)}\n${block}\n${text.slice(e)}`;
}

/**
 * One hub per L1 and L2 folder, at `<folder>/<folder name>.md`. Existing hubs
 * keep everything outside the markers; a missing hub is scaffolded. Pure.
 */
export function planHubs(index: KnowIndex, read: (rel: string) => string | null, today: string): HubWrite[] {
  const folders = index.folders.filter((f) => f.depth <= 2);
  const hubPath = (f: string): string => `${f}/${path.posix.basename(f)}.md`;
  const byPath = new Map<string, KnowNote>(index.notes.map((n) => [n.path, n]));
  const writes: HubWrite[] = [];
  for (const f of folders) {
    const hp = hubPath(f.path);
    const existing = read(hp);
    const base = existing ?? scaffold(path.posix.basename(f.path), today);

    const entries: { slug: string; description: string }[] = [];
    for (const n of index.notes) {
      if (n.kind !== "resource" || n.path === hp || path.posix.dirname(n.path) !== f.path) continue;
      entries.push({ slug: n.slug, description: oneLine(n.fm?.["description"]) });
    }
    for (const sub of folders) {
      if (path.posix.dirname(sub.path) !== f.path) continue;
      const hub = byPath.get(hubPath(sub.path));
      entries.push({ slug: path.posix.basename(sub.path), description: hub ? oneLine(hub.fm?.["description"]) : `Hub for the ${path.posix.basename(sub.path)} branch.` });
    }
    entries.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const lines = entries.map((x) => (x.description ? `- [[${x.slug}]] — ${x.description}` : `- [[${x.slug}]]`));

    const next = fillChildren(base, lines);
    if (next === null) writes.push({ path: hp, action: "skipped", reason: `no ${HUB_START} … ${HUB_END} markers; add them where the children list should go` });
    else if (existing === null) writes.push({ path: hp, action: "created", text: next });
    else if (next === existing) writes.push({ path: hp, action: "unchanged" });
    else writes.push({ path: hp, action: "updated", text: next });
  }
  return writes;
}
