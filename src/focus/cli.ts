// The `focus` command group (#38):
//
//   mycelia focus draft <year>-q<n>      propose the quarter's focus into 00-inbox/
//   mycelia focus confirm <year>-q<n>    validate the inbox draft and make it the quarter's focus
//   mycelia focus show <year>-q<n>       print the confirmed focus
//
// Exit codes: 0 done; 1 refused, nothing changed; 2 usage error. Never runs git.
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { SystemClock } from "../goals/adapters/clock.ts";
import { GitIgnoreProbe } from "../goals/adapters/ignore.ts";
import { FsVisionVault } from "../goals/adapters/vault.ts";
import type { Clock } from "../goals/application/ports.ts";
import { currentGoals } from "../goals/application/use-cases.ts";
import { REPO_ROOT } from "../lib/paths.ts";
import { hasErrors, noteName, parse, parseQuarter, previousQuarter, proposeFocus, quarterSlug, render, validate, type Problem, type Quarter, type QuarterFocus } from "./model.ts";

export const EXIT = { ok: 0, refused: 1, usage: 2 } as const;
export const USAGE = [
  "usage: mycelia focus <command> <year>-q<n>",
  "  draft <quarter>      propose which pillars and secondary goals are in focus, maintained or paused",
  "  confirm <quarter>    make the inbox draft the quarter's focus, in 01-vision/",
  "  show <quarter>       print the confirmed focus",
].join("\n");

export interface Deps {
  root: string;
  clock: Clock;
  out: (line: string) => void;
  err: (line: string) => void;
}

const draftRel = (q: Quarter): string => `00-inbox/${noteName(q)}.md`;
const currentRel = (q: Quarter): string => `01-vision/${noteName(q)}.md`;

async function readOrNull(root: string, rel: string): Promise<string | null> {
  try {
    return await readFile(path.join(root, rel), "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
}

async function writeAtomic(root: string, rel: string, text: string): Promise<void> {
  const abs = path.join(root, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(`${abs}.tmp`, text, "utf8");
  await rename(`${abs}.tmp`, abs);
}

export type CurrentFocus = { none: false; focus: QuarterFocus } | { none: true; reason: string };

/** The quarter's confirmed focus, for other runners: `01-vision/<year>-q<n>-focus.md`, status confirmed, and nothing else. */
export async function currentFocus(root: string, q: Quarter): Promise<CurrentFocus> {
  const text = await readOrNull(root, currentRel(q));
  if (text === null) return { none: true, reason: `no confirmed focus for ${quarterSlug(q)} in 01-vision/` };
  const f = parse(text);
  if (f.status !== "confirmed") return { none: true, reason: `${currentRel(q)} isn't confirmed` };
  if (f.quarter.year !== q.year || f.quarter.q !== q.q) return { none: true, reason: `${currentRel(q)} is for another quarter` };
  return { none: false, focus: f };
}

const show = (p: Problem): string => `${p.severity}: ${p.message}`;

async function draft(q: Quarter, deps: Deps): Promise<number> {
  const goals = await currentGoals(q.year, { vault: new FsVisionVault(deps.root) });
  if (goals.none) {
    deps.err(`focus draft: ${goals.reason}. Sign off the year's goals first. Nothing was changed.`);
    return EXIT.refused;
  }
  const existing = await readOrNull(deps.root, draftRel(q));
  if (existing !== null) {
    deps.err(`focus draft: ${draftRel(q)} already exists. Edit it, or delete it to start over. Nothing was changed.`);
    return EXIT.refused;
  }
  const open = await new GitIgnoreProbe(deps.root).unignored([draftRel(q), `${draftRel(q)}.tmp`, currentRel(q), `${currentRel(q)}.tmp`]);
  if (open.length > 0) {
    deps.err(`focus draft: these paths aren't gitignored: ${open.join(", ")}. Nothing was changed.`);
    return EXIT.usage;
  }
  const prevText = await readOrNull(deps.root, currentRel(previousQuarter(q)));
  const prevParsed = prevText === null ? null : parse(prevText);
  const previous = prevParsed?.status === "confirmed" ? prevParsed : null;
  const today = deps.clock.today();
  await writeAtomic(deps.root, draftRel(q), render(proposeFocus(goals.goals, q, previous), { created: today, updated: today }));
  deps.out(`saved ${draftRel(q)}, ${previous ? "carried over from the previous quarter" : "everything proposed as maintain"}. Set each status and a target for each focus line, then: npx mycelia focus confirm ${quarterSlug(q)}`);
  return EXIT.ok;
}

async function confirm(q: Quarter, deps: Deps): Promise<number> {
  const label = draftRel(q);
  const text = await readOrNull(deps.root, label);
  if (text === null) {
    deps.err(`focus confirm: no draft at ${label}. Run \`npx mycelia focus draft ${quarterSlug(q)}\` first. Nothing was changed.`);
    return EXIT.refused;
  }
  const goals = await currentGoals(q.year, { vault: new FsVisionVault(deps.root) });
  if (goals.none) {
    deps.err(`focus confirm: ${goals.reason}. Nothing was changed.`);
    return EXIT.refused;
  }
  const f = parse(text);
  const problems = validate(f, goals.goals, q);
  for (const p of problems) deps.out(`${label}: ${show(p)}`);
  if (hasErrors(problems)) {
    deps.err(`focus confirm: ${label} has errors. Nothing was changed.`);
    return EXIT.refused;
  }
  const created = /^created: (\S+)/m.exec(text)?.[1] ?? deps.clock.today();
  const today = deps.clock.today();
  await writeAtomic(deps.root, currentRel(q), render({ ...f, status: "confirmed", confirmed: today }, { created, updated: today }));
  await unlink(path.join(deps.root, label));
  deps.out(`confirmed: ${currentRel(q)} is the focus for ${quarterSlug(q)}`);
  return EXIT.ok;
}

async function showFocus(q: Quarter, deps: Deps): Promise<number> {
  const r = await currentFocus(deps.root, q);
  if (r.none) {
    deps.err(`focus show: ${r.reason}`);
    return EXIT.refused;
  }
  for (const e of [...r.focus.pillars, ...r.focus.secondaryGoals]) deps.out(`${e.status}: ${e.label}${e.target ? ` — target: ${e.target}` : ""}`);
  return EXIT.ok;
}

export async function run(args: string[], deps: Deps = { root: REPO_ROOT, clock: new SystemClock(), out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) }): Promise<number> {
  const [cmd, arg, ...rest] = args;
  const q = parseQuarter(arg);
  if (q === null || rest.length > 0 || (cmd !== "draft" && cmd !== "confirm" && cmd !== "show")) {
    deps.err(USAGE);
    return EXIT.usage;
  }
  return cmd === "draft" ? draft(q, deps) : cmd === "confirm" ? confirm(q, deps) : showFocus(q, deps);
}
