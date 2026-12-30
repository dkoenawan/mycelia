// Ask notes and hold state (DES-005, D5). An ask is the operator's one queue
// entry for one capture item; its frontmatter is the visible hold state.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { readFrontmatter } from "../notes/adapters.ts";
import { renderFrontmatter, type VaultIndex } from "../notes/index.ts";
import type { Ledger } from "./ledger.ts";
import type { PlanOp } from "./journal.ts";

export const INBOX_DIR = "00-inbox";
export const ARCHIVE_CAPTURE_DIR = "40-archive/capture";

/** "no-fit" is no longer raised (a note with no branch is filed unfiled, #52); old asks may still carry it. */
export type AskReason = "no-fit" | "empty" | "fetch-failed" | "unsupported" | "check-failed" | "thin" | "review-failed";

export interface OpenAsk {
  rel: string;
  item: string;
  sha: string;
  reason: string;
  created: string;
}

/** Asks in 00-inbox/ (directly, not the capture folder). Reads frontmatter only (REQ-002). */
export async function scanAsks(root: string): Promise<OpenAsk[]> {
  const asks: OpenAsk[] = [];
  for (const e of await readdir(path.join(root, INBOX_DIR), { withFileTypes: true })) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".md") || e.name === "README.md") continue;
    const rel = `${INBOX_DIR}/${e.name}`;
    const fm = await readFrontmatter(path.join(root, rel));
    const d = fm.data;
    if (!d || typeof d["ingest_item"] !== "string" || typeof d["ingest_sha256"] !== "string") continue;
    asks.push({
      rel,
      item: d["ingest_item"],
      sha: d["ingest_sha256"],
      reason: typeof d["ingest_reason"] === "string" ? d["ingest_reason"] : "",
      created: typeof d["created"] === "string" ? d["created"] : "",
    });
  }
  return asks.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

/** Open asks for this item that the ingester may modify or move: carry ingest_item and the ledger shows it created them. */
export function ownedAsks(item: string, asks: readonly OpenAsk[], ledger: Ledger): OpenAsk[] {
  return asks.filter((a) => a.item === item && ledger.ownsAsk(a.rel));
}

export function itemStem(name: string): string {
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

/** A link to the capture item, or an inert code span when its name can't be a wikilink. */
export function itemLink(name: string): string {
  if (/[[\]|#^`\n]/.test(name)) return `\`${name.replace(/`/g, "'")}\``;
  return name.toLowerCase().endsWith(".md") ? `[[${itemStem(name)}]]` : `[[${name}]]`;
}

function codeSpan(s: string): string {
  return `\`${s.replace(/[`\r\n]+/g, " ").trim()}\``;
}

export interface AskDetails {
  reason: AskReason;
  /** no-fit: up to 3 slugs the agent named as closest. */
  closest?: string[];
  /** fetch-failed: each URL with its failure. */
  failures?: { url: string; error: string }[];
  /** unsupported: the detail line. */
  detail?: string;
  /** check-failed: the last failure reason. */
  lastFailure?: string;
  /** review-failed, check-failed, thin: what the last review or the standard's check found, one line each. */
  findings?: string[];
  /** The last draft of each note that didn't pass, as it would have been written (#66). */
  drafts?: { slug: string; text: string }[];
  /** thin: the questions a coherent note must answer and the capture doesn't. */
  questions?: string[];
  /** check-failed: raised by recovery, because an interrupted run couldn't be undone safely. */
  interrupted?: boolean;
}

const RESOLVE_PLACE = [
  "Add an `[[area-or-project]]` link to the capture, naming where it belongs.",
  "Or create the area or project note it needs, then delete this ask.",
  "Or delete the capture to discard it.",
];

export function askDescription(name: string, d: AskDetails): string {
  switch (d.reason) {
    case "no-fit": return `Capture ${name} needs a home: no area or project fitted`;
    case "empty": return `Capture ${name} is empty: nothing to ingest`;
    case "fetch-failed": return `Capture ${name} couldn't be ingested: a link in it couldn't be fetched`;
    case "unsupported": return `Capture ${name} wasn't ingested: ${d.detail ?? "unsupported file type"}`;
    case "thin": return `Capture ${name} is too thin for a complete note and research found nothing to widen it with`;
    case "review-failed": return `Capture ${name} couldn't be written as a complete note: review failed after two revisions`;
    case "check-failed":
      if (d.interrupted) return `Capture ${name} was interrupted mid-run and couldn't be undone safely`;
      return d.findings ? `Capture ${name} couldn't be written as complete notes: the standard's check failed after two revisions` : `Capture ${name} failed its check on 3 consecutive runs`;
  }
}

/** The last drafts, each whole in a fence no line of it can close, so its links and headings stay inert. */
function draftLines(drafts: readonly { slug: string; text: string }[]): string[] {
  if (drafts.length === 0) return [];
  const out = ["", "## Last drafts", "", "As they would have been written. Nothing was filed; copy what is useful."];
  for (const d of drafts) {
    const longest = Math.max(3, ...[...d.text.matchAll(/^`{3,}/gm)].map((m) => m[0].length));
    const fence = "`".repeat(longest + 1);
    out.push("", `### ${d.slug.replace(/[\r\n]+/g, " ")}`, "", `${fence}markdown`, d.text.trimEnd(), fence);
  }
  return out;
}

export function askBody(name: string, d: AskDetails): string {
  const link = itemLink(name);
  const lines: string[] = [];
  switch (d.reason) {
    case "no-fit":
      lines.push(`Capture ${link} couldn't be placed: no area or project fitted.`, "", "To resolve it:", "", ...RESOLVE_PLACE.map((r) => `- ${r}`));
      if (d.closest && d.closest.length > 0) lines.push("", `Closest matches: ${d.closest.slice(0, 3).map(codeSpan).join(", ")}`);
      break;
    case "empty":
      lines.push(`Capture ${link} is empty, so there was nothing to ingest. No area or project fitted an empty note.`, "", "To resolve it:", "", ...RESOLVE_PLACE.map((r) => `- ${r}`));
      break;
    case "fetch-failed":
      lines.push(`Capture ${link} couldn't be ingested: a link in it couldn't be fetched.`, "");
      for (const f of d.failures ?? []) lines.push(`- ${codeSpan(f.url)}: ${f.error}`);
      lines.push("", "To resolve it:", "", "- Paste the text into the capture.", "- Or fix the URL.", "- Or delete the capture to discard it.");
      break;
    case "unsupported":
      lines.push(`Capture ${link} wasn't ingested: ${d.detail ?? "unsupported file type"}.`, "", "To resolve it:", "",
        "- Convert it to a `.md` or `.txt` file in the capture folder (file captures are planned, #17).", "- Or delete it.");
      break;
    case "thin":
      lines.push(`Capture ${link} is too thin to become a complete note on its own, and research found nothing usable (or is switched off), so nothing was written.`, "",
        "Questions a coherent note must answer:", "", ...(d.questions ?? []).map((q) => `- ${codeSpan(q)}`), "",
        "To resolve it:", "", "- Add the missing material to the capture.", "- Or delete the capture to discard it.", "- Or delete this ask to retry it as it is.");
      break;
    case "review-failed":
      lines.push(`Capture ${link} was drafted and reviewed three times without passing, so no note was written (never a lite one).`, "",
        "Last findings:", "", ...(d.findings ?? []).map((f) => `- ${codeSpan(f)}`), "",
        "To resolve it:", "", "- Add what's missing to the capture.", "- Or delete the capture to discard it.", "- Or delete this ask to retry it as it is.");
      break;
    case "check-failed":
      if (d.interrupted) {
        lines.push(`Capture ${link} was interrupted mid-run, and the ingester couldn't undo it safely because files it had written were edited afterwards. Nothing was overwritten, and the ingester stops until this is resolved.`, "",
          `Details: ${codeSpan(d.lastFailure ?? "unknown")}`, "", "To resolve it:", "",
          "- Check the files named above, and keep or delete the half-written changes yourself.",
          "- Then delete `.state/ingest-inbox/journal.json` and this ask.");
        break;
      }
      if (d.findings) {
        lines.push(`Capture ${link} was drafted three times and its notes still failed the standard's check, so no note was written (never a lite one).`, "",
          "Last findings:", "", ...d.findings.map((f) => `- ${codeSpan(f)}`), "",
          "To resolve it:", "", "- Add what's missing to the capture.", "- Or delete the capture to discard it.", "- Or delete this ask to retry it as it is.");
        break;
      }
      lines.push(`Capture ${link} failed its check on 3 consecutive runs, so it's held until you act.`, "",
        `Last failure: ${codeSpan(d.lastFailure ?? "unknown")}`, "", "To resolve it:", "", "- Edit the capture.", "- Or delete this ask to retry it as it is.");
      break;
  }
  lines.push(...draftLines(d.drafts ?? []));
  return `${lines.join("\n")}\n`;
}

export function renderAsk(o: { stem: string; created: string; updated: string; item: string; sha: string; details: AskDetails }): string {
  const fm = renderFrontmatter([
    ["name", o.stem],
    ["description", askDescription(o.item, o.details)],
    ["type", "reference"],
    ["created", o.created],
    ["updated", o.updated],
    ["ingest_item", o.item],
    ["ingest_sha256", o.sha],
    ["ingest_reason", o.details.reason],
  ]);
  return `${fm}\n${askBody(o.item, o.details)}`;
}

/**
 * Plan the one ask for a held item (D5): rewrite the owned open ask in place
 * (keeping created:), or create a new one with a vault-unique name.
 */
export function planAsk(o: {
  item: string; sha: string; runDate: string; details: AskDetails;
  asks: readonly OpenAsk[]; ledger: Ledger; vault: VaultIndex;
}): { op: PlanOp; rel: string } {
  const owned = ownedAsks(o.item, o.asks, o.ledger)[0];
  if (owned) {
    const stem = path.posix.basename(owned.rel, ".md");
    const content = renderAsk({ stem, created: owned.created || o.runDate, updated: o.runDate, item: o.item, sha: o.sha, details: o.details });
    return { op: { op: "modify", path: owned.rel, content }, rel: owned.rel };
  }
  const stem = o.vault.uniqueStem(`${o.runDate}-ingest-${itemStem(o.item)}`);
  const rel = `${INBOX_DIR}/${stem}.md`;
  const content = renderAsk({ stem, created: o.runDate, updated: o.runDate, item: o.item, sha: o.sha, details: o.details });
  return { op: { op: "create", path: rel, content }, rel };
}

/** Move each owned open ask for an ingested item to 40-archive/capture/, unchanged (REQ-023). */
export function planResolvedAsks(item: string, asks: readonly OpenAsk[], ledger: Ledger, vault: VaultIndex): { ops: PlanOp[]; dsts: string[] } {
  const ops: PlanOp[] = [];
  const dsts: string[] = [];
  for (const a of ownedAsks(item, asks, ledger)) {
    const stem = vault.uniqueStem(path.posix.basename(a.rel, ".md"), [a.rel]);
    const dst = `${ARCHIVE_CAPTURE_DIR}/${stem}.md`;
    ops.push({ op: "move", src: a.rel, dst });
    dsts.push(dst);
    vault.remove(a.rel);
    vault.add(dst);
  }
  return { ops, dsts };
}

// --- Side asks: raised while a capture is ingested, not holds (#52) -------------

/**
 * overlap: a topic an existing note owns that couldn't be folded in (a feedback note, or the fold failed review).
 * contradiction: the fragment disagrees with the owner.
 * branch: a note filed unfiled, proposing a branch.
 * principle: the capture explained a principle and its shared explanation note didn't pass (#73).
 */
export type SideAskKind = "overlap" | "contradiction" | "branch" | "principle";

export interface SideAsk {
  kind: SideAskKind;
  /** The note the ask is about: the owner (overlap) or the unfiled note (branch). */
  note: string;
  /** Sanitised model text: the proposed addition (overlap) or the proposed branch name (branch). */
  text: string;
  /** The capture it came from, as a link target. */
  archivedLinkTarget: string;
}

/**
 * An ask that doesn't hold anything: the capture was ingested, and the operator
 * decides one thing. It carries no `ingest_item`, so it isn't hold state.
 */
export function renderSideAsk(o: { stem: string; date: string; ask: SideAsk }): string {
  const a = o.ask;
  const description = {
    overlap: `Add to [[${a.note}]]? A capture covers a topic it already owns`,
    contradiction: `Does a capture contradict [[${a.note}]]? Nothing was folded in`,
    branch: `Which branch should [[${a.note}]] live in? No existing branch fits`,
    principle: `Write [[${a.note}]]? A capture explains it and the draft didn't pass`,
  }[a.kind];
  const fm = renderFrontmatter([
    ["name", o.stem], ["description", description.replace(/\[\[|\]\]/g, "")], ["type", "reference"], ["created", o.date], ["updated", o.date],
    ["ask_kind", a.kind], ["ask_note", a.note],
  ]);
  const lines = a.kind === "overlap"
    ? [
      `[[${a.archivedLinkTarget}]] covers a topic that [[${a.note}]] already owns, so no second note was written, and it couldn't be folded in (a correction note is never folded into, or the fold didn't pass review).`, "",
      "## Proposed addition", "", a.text, "",
      "To resolve it:", "", `- Add the text above to [[${a.note}]] by hand, then delete this ask.`, "- Or delete this ask to drop it.",
    ]
    : a.kind === "contradiction"
    ? [
      `[[${a.archivedLinkTarget}]] covers a topic that [[${a.note}]] already owns, and it disagrees with the note. Nothing was changed.`, "",
      "## What disagrees", "", a.text, "",
      "To resolve it:", "", `- Decide which is right, edit [[${a.note}]] by hand, then delete this ask.`, "- Or delete this ask to keep the note as it is.",
    ]
    : a.kind === "principle"
    ? [
      `[[${a.archivedLinkTarget}]] says something about why its steps work, but the shared explanation note \`${a.note}\` didn't pass review, so it wasn't written. The how-to links to it, still unwritten.`, "",
      "## Last findings", "", a.text, "",
      "To resolve it:", "", `- Write \`${a.note}\` by hand from the capture, then delete this ask.`, "- Or delete this ask to leave the link open.",
    ]
    : [
      `[[${a.note}]] was written from [[${a.archivedLinkTarget}]], but no existing subject or topic folder fits it, so it sits unfiled in the resources root.`, "",
      `Proposed branch: ${a.text === "" ? "(none suggested)" : `\`${a.text.replace(/`/g, "'")}\``}`, "",
      "To resolve it:", "", "- Create the folder and its hub, move the note into it, then delete this ask.", "- Or name another branch that fits.",
    ];
  return `${fm}\n${lines.join("\n")}\n`;
}
