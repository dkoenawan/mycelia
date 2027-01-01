// The `capture` command group (#95): the one way in for every channel that
// isn't code in this repository.
//
//   mycelia capture save --title T [--link URL]… [--keep-link URL]… [--area SLUG] [--channel C] [--id ID] < text
//   mycelia capture status [<id>] [--json]
//   mycelia capture revise <id> --title T [--link URL]… [--keep-link URL]… [--area SLUG] < text
//   mycelia capture revise <id> --as-is
//   mycelia capture set-parent <id>@<draft> --note <name> --parent <name>
//   mycelia capture decide [--approve <id>@<draft>]… [--drop <id>]… [--reason R]
//   mycelia capture draft [--preflight]        the scheduled job
//
// Exit codes: 0 done; 1 refused or partly refused; 2 usage error or can't start.
// `draft` keeps the drafting run's own: 0 done, 1 an item failed, 2 can't start,
// 4 stopped, which decide returns too. Never runs git add, commit or checkout.
import { parseArgs } from "node:util";
import { log } from "../lib/log.ts";
import { REPO_ROOT } from "../lib/paths.ts";
import { gitIgnoreProbes } from "../notes/adapters.ts";
import { CantStart, RunAbort } from "../notes/index.ts";
import { CaptureFolderMissing } from "./application/item.ts";
import { decide, draftWaiting, openCaptures, revise, save, setParent, status } from "./application/use-cases.ts";
import { captureCore } from "./core.ts";
import type { CaptureLink } from "./domain/capture.ts";
import type { CaptureStatus, Decision, DecisionResult, DraftChange } from "./domain/outcome.ts";

export const EXIT = { ok: 0, refused: 1, usage: 2, stopped: 4 } as const;
export const USAGE = [
  "usage: mycelia capture <command>",
  "  save --title T [--link URL] [--keep-link URL] [--area SLUG] [--channel C] [--id ID]",
  "                                     save a capture; its text is read from standard input",
  "  status [<id>] [--json]             what is waiting, ready for review or stuck, or one capture in full",
  "  revise <id> --title T [--link URL] [--keep-link URL] [--area SLUG]",
  "                                     replace the capture with the text on standard input and draft it again",
  "  revise <id> --as-is                draft it again without a change",
  "  set-parent <id>@<draft> --note NAME --parent NAME",
  "                                     put a new note of a draft under another note; gives a new draft to approve",
  "  decide [--approve <id>@<draft>] [--drop <id>] [--reason R]",
  "                                     land the exact drafts named, or drop captures; repeat for several",
  "  draft [--preflight]                write drafts for what is waiting (the scheduled job)",
  "--keep-link keeps a link without opening it, for a video or a reel.",
].join("\n");

export interface Deps {
  core: ReturnType<typeof captureCore>;
  stdin: () => Promise<string>;
  /** Throws CantStart when a path Mycelia writes isn't gitignored. */
  guard: () => Promise<void>;
  out: (line: string) => void;
  err: (line: string) => void;
}

class Usage extends Error {}

const TEXT_OPTIONS = {
  title: { type: "string" }, link: { type: "string", multiple: true }, "keep-link": { type: "string", multiple: true }, area: { type: "string" },
} as const;

function links(v: { link?: string[]; "keep-link"?: string[] }): CaptureLink[] {
  return [...(v.link ?? []).map((url) => ({ url, open: true })), ...(v["keep-link"] ?? []).map((url) => ({ url, open: false }))];
}

/** The text on standard input. A title alone is refused here: from a command, it means the text went missing. */
async function textOf(v: Parameters<typeof links>[0], d: Deps): Promise<string> {
  const body = await d.stdin();
  if (body.trim() === "" && links(v).length === 0) throw new Usage("there is nothing to save: give the text on standard input, or a link");
  return body;
}

function indent(text: string): string {
  return text.trimEnd().split("\n").map((l) => (l === "" ? "" : `      ${l}`)).join("\n");
}

function changeLines(c: DraftChange, full: boolean): string[] {
  switch (c.kind) {
    case "page": return [`    new page ${c.slug}, a new subject with its own folder: ${c.description}`, `      path: ${c.path.join(" > ")}`, `      scope: ${c.scope}`, ...(full ? [indent(c.text)] : [])];
    case "new": return [`    new note ${c.slug} in ${c.folder || "no folder yet"}: ${c.description}`, `      path: ${c.parent === null ? "no parent yet" : c.path.join(" > ")}`, ...(c.links.length > 0 ? [`      linked from: ${c.links.join(", ")}`] : []), ...(full ? [indent(c.text)] : [])];
    case "addition": return [`    added to ${c.slug}${c.folder ? ` in ${c.folder}` : ""}:`, ...c.added.map((l) => `      + ${l}`)];
    case "link": return [`    link added to ${c.slug}:`, ...c.added.map((l) => `      + ${l}`)];
    case "ask": return [`    question for you about ${c.slug} (${c.about}):`, indent(c.text)];
  }
}

export function statusLines(s: CaptureStatus, full: boolean): string[] {
  const head = `${s.title}\n    id: ${s.id}`;
  switch (s.state) {
    case "waiting": return [head, `    waiting to be drafted${s.lastFailure ? `; the last try failed: ${s.lastFailure}` : ""}`];
    case "ready": return [
      head,
      `    ready for review: approve with ${s.id}@${s.draft.id}`,
      ...(s.decided ? [`    already decided (${s.decided}): it takes effect with the next drafting run`] : []),
      ...(s.draft.suspicious ? ["    CAREFUL: its text tried to give instructions to the model. Read the full draft before you approve it."] : []),
      ...s.draft.changes.flatMap((c) => changeLines(c, full)),
    ];
    case "landed": return [head, `    landed: ${s.notes.length > 0 ? s.notes.join(", ") : "no new note"}${s.pages ? `; new page: ${s.pages.join(", ")}` : ""}${s.changed.length > 0 ? `; changed: ${s.changed.join(", ")}` : ""}`];
    case "dropped": return [head, `    dropped${s.reason ? `: ${s.reason}` : ""}`];
    case "stuck": return [head, `    stuck: ${s.reason}`, ...s.findings.map((f) => `      - ${f}`), `    details: ${s.ask}`];
  }
}

function resultLine(r: DecisionResult): string {
  switch (r.result) {
    case "landed": return `${r.id}: landed${r.notes.length > 0 ? `, new: ${r.notes.join(", ")}` : ""}${r.pages ? `, new page: ${r.pages.join(", ")}` : ""}${r.changed.length > 0 ? `, changed: ${r.changed.join(", ")}` : ""}`;
    case "dropped": return `${r.id}: dropped`;
    case "recorded": return `${r.id}: recorded. A drafting run is busy; it takes effect during it or with the next one`;
    case "redraft": return `${r.id}: NOT landed, ${r.reason}. It will be drafted again for a new review`;
    case "refused": return `${r.id}: refused, ${r.reason}`;
  }
}

async function runSave(args: string[], d: Deps): Promise<number> {
  const { values: v } = parseArgs({ args, options: { ...TEXT_OPTIONS, channel: { type: "string" }, id: { type: "string" } } });
  if (!v.title?.trim()) throw new Usage("save needs --title");
  const body = await textOf(v, d);
  await d.guard();
  const r = await save(d.core, {
    channel: v.channel ?? "terminal", sourceId: v.id ?? null, title: v.title, body, links: links(v), areaOrProject: v.area ?? null, capturedAt: d.core.clock.now().toISOString(),
  });
  if (!r.ok) {
    d.err(`refused: ${r.reason}`);
    return EXIT.refused;
  }
  d.out(r.created ? `saved ${r.id}` : `already saved as ${r.id}, nothing changed`);
  if (r.unknownArea) d.out(`no area or project is called ${r.unknownArea}, so it wasn't linked`);
  return EXIT.ok;
}

async function runStatus(args: string[], d: Deps): Promise<number> {
  const { values: v, positionals: p } = parseArgs({ args, options: { json: { type: "boolean" } }, allowPositionals: true });
  if (p.length > 1) throw new Usage("status takes one ID at most");
  const [id] = p;
  const found = id === undefined ? await openCaptures(d.core) : [await status(d.core, id)].filter((s) => s !== null);
  if (id !== undefined && found.length === 0) {
    d.err(`there is no capture ${id}`);
    return EXIT.refused;
  }
  if (v.json) d.out(JSON.stringify(id === undefined ? found : found[0], null, 2));
  else if (found.length === 0) d.out("nothing is waiting");
  else for (const [i, s] of found.entries()) for (const [j, l] of statusLines(s, id !== undefined).entries()) d.out(id === undefined && j === 0 ? `${String(i + 1)}. ${l}` : l);
  return EXIT.ok;
}

async function runRevise(args: string[], d: Deps): Promise<number> {
  const { values: v, positionals: p } = parseArgs({ args, options: { ...TEXT_OPTIONS, "as-is": { type: "boolean" } }, allowPositionals: true });
  const [id] = p;
  if (p.length !== 1 || id === undefined) throw new Usage("revise needs one ID");
  const title = v.title?.trim();
  if (v["as-is"] ? title !== undefined || links(v).length > 0 || v.area !== undefined : !title) throw new Usage("revise needs --title and the new text, or --as-is alone");
  const text = v["as-is"] ? null : { title: title ?? "", body: await textOf(v, d), links: links(v), areaOrProject: v.area ?? null };
  await d.guard();
  const r = await revise(d.core, id, text);
  if (!r.ok) {
    d.err(`refused: ${r.reason}`);
    return EXIT.refused;
  }
  d.out(`${id}: waiting to be drafted again`);
  if (r.unknownArea) d.out(`no area or project is called ${r.unknownArea}, so it wasn't linked`);
  return EXIT.ok;
}

/** `<id>@<draft>`, as status prints it. */
function draftRef(s: string, option: string): { id: string; draft: string } {
  const at = s.lastIndexOf("@");
  if (at <= 0 || at === s.length - 1) throw new Usage(`${option} needs <id>@<draft>, as status prints it, not ${s}`);
  return { id: s.slice(0, at), draft: s.slice(at + 1) };
}

/** A note's name, as typed or copied from a link. */
const nameOf = (s: string | undefined): string => (s ?? "").trim().replace(/^\[\[|\]\]$/g, "");

async function runSetParent(args: string[], d: Deps): Promise<number> {
  const { values: v, positionals: p } = parseArgs({ args, options: { note: { type: "string" }, parent: { type: "string" } }, allowPositionals: true });
  const [ref] = p;
  const [note, parent] = [nameOf(v.note), nameOf(v.parent)];
  if (p.length !== 1 || ref === undefined || note === "" || parent === "") throw new Usage("set-parent needs <id>@<draft>, --note and --parent");
  const { id, draft } = draftRef(ref, "set-parent");
  await d.guard();
  const r = await setParent(d.core, { id, draft, note, parent });
  if (!r.ok) {
    d.err(`refused: ${r.reason}`);
    return EXIT.refused;
  }
  d.out(`${id}: ${note} is under ${parent} now, and nothing else it says changed`);
  const s = await status(d.core, id);
  if (s) for (const l of statusLines(s, false)) d.out(l);
  return EXIT.ok;
}

async function runDecide(args: string[], d: Deps): Promise<number> {
  const { values: v } = parseArgs({ args, options: { approve: { type: "string", multiple: true }, drop: { type: "string", multiple: true }, reason: { type: "string" } } });
  const decisions: Decision[] = [];
  for (const a of v.approve ?? []) {
    decisions.push({ ...draftRef(a, "--approve"), action: "approve" });
  }
  for (const id of v.drop ?? []) decisions.push({ id, action: "drop", reason: v.reason?.replace(/\s+/g, " ").trim() || "dropped in review" });
  if (decisions.length === 0) throw new Usage("decide needs --approve or --drop");
  await d.guard();
  const results = await decide(d.core, decisions);
  for (const r of results) d.out(resultLine(r));
  return results.every((r) => r.result === "landed" || r.result === "dropped" || r.result === "recorded") ? EXIT.ok : EXIT.refused;
}

async function runDraft(args: string[], d: Deps): Promise<number> {
  const { values: v } = parseArgs({ args, options: { preflight: { type: "boolean" } } });
  return v.preflight ? d.core.engine.preflight() : draftWaiting(d.core);
}

const COMMANDS: Readonly<Record<string, (args: string[], d: Deps) => Promise<number>>> = { save: runSave, status: runStatus, revise: runRevise, "set-parent": runSetParent, decide: runDecide, draft: runDraft };

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function run(args: string[], deps?: Deps): Promise<number> {
  const [name, ...rest] = args;
  const d: Deps = deps ?? {
    core: captureCore({ root: REPO_ROOT, log, signals: true }), stdin: readStdin, guard: () => gitIgnoreProbes(REPO_ROOT),
    out: (l) => { process.stdout.write(`${l}\n`); }, err: (l) => { process.stderr.write(`${l}\n`); },
  };
  const command = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    if (name !== undefined) d.err(`mycelia capture: unknown command "${name}"`);
    d.err(USAGE);
    return EXIT.usage;
  }
  try {
    return await command(rest, d);
  } catch (e) {
    if (e instanceof RunAbort) {
      d.err(e.message);
      return EXIT.stopped;
    }
    const cantStart = e instanceof CantStart || e instanceof CaptureFolderMissing;
    const badArgs = typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code.startsWith("ERR_PARSE_ARGS");
    if (!(e instanceof Usage) && !cantStart && !badArgs) throw e;
    d.err((e as Error).message);
    if (!cantStart) d.err(USAGE);
    return EXIT.usage;
  }
}
