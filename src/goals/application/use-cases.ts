// The goals use cases (DES-003): validateNote, currentGoals, saveDraft and
// signOff. They see only the domain and the ports.
import { applySignOff } from "../domain/edit.ts";
import { isIsoDate, type Change, type Diagnostic, type MainGoal, type SecondaryGoal, type Status, type YearGoals } from "../domain/model.ts";
import { parse, parseDetailed } from "../domain/parse.ts";
import { renderDraft } from "../domain/render.ts";
import { hasErrors, validate } from "../domain/validate.ts";
import { draftCode, NO_DRAFT, notOnChart, type YearView } from "../domain/view.ts";
import { cells, checkLinks, duplicates, proposeCells, traceCell, traceNote, unnamedCells, type Cell, type CellTrace } from "../domain/trace.ts";
import type { AreaIndex, Clock, IgnoreProbe, NoteCatalog, NoteReader, VisionVault } from "./ports.ts";

/**
 * A use case that changed nothing. `cant-start` is an environment fault; `refused` is about the note
 * or the input; `changed` means the draft isn't the one the caller was shown (#122).
 */
export interface Refusal {
  ok: false;
  kind: "refused" | "cant-start" | "changed";
  message: string;
  diagnostics: Diagnostic[];
}

const refuse = (message: string, diagnostics: Diagnostic[] = []): Refusal => ({ ok: false, kind: "refused", message, diagnostics });

/**
 * Refuse unless the year's draft is still the one that was shown: the draft with the code `shown`, or
 * no draft for `NO_DRAFT`. Reads it afresh, so call it again just before writing over or moving it.
 */
async function ensureShown(vault: VisionVault, year: number, shown: string | undefined): Promise<Refusal | null> {
  if (shown === undefined) return null;
  const draft = await vault.readDraft(year);
  if ((draft === null ? NO_DRAFT : draftCode(draft)) === shown) return null;
  return draftChanged(year, draft !== null);
}

function draftChanged(year: number, exists: boolean): Refusal {
  const what = exists ? "the draft has changed since it was shown" : `there is no draft for ${year} any more`;
  return { ok: false, kind: "changed", message: `${what}. Look at it again with \`npx mycelia goals show ${year}\`. Nothing was changed.`, diagnostics: [] };
}

async function knownAreas(areas: AreaIndex | undefined): Promise<ReadonlySet<string> | null> {
  return areas ? new Set(await areas.list()) : null;
}

async function ensureIgnored(probe: IgnoreProbe, paths: readonly string[]): Promise<Refusal | null> {
  const open = await probe.unignored(paths);
  if (open.length === 0) return null;
  return {
    ok: false,
    kind: "cant-start",
    message: `these paths aren't gitignored, so a goals note could be committed: ${open.join(", ")}. Restore the framework's .gitignore. Nothing was changed.`,
    diagnostics: [],
  };
}

/** The year's note in one state, or why it can't be used as that. `action` ends the sentence about errors. */
function readNote(rel: string, text: string, year: number, want: Status, known: ReadonlySet<string> | null, action: string): { ok: true; goals: YearGoals; diagnostics: Diagnostic[] } | Refusal {
  const diagnostics = validate(text, known);
  if (hasErrors(diagnostics)) return refuse(`${rel} has errors, so it can't be ${action}. Nothing was changed.`, diagnostics);
  const goals = parse(text);
  if (goals.status !== want) return refuse(`${rel} isn't ${want === "draft" ? "a draft" : "signed off"} (status: ${goals.status ?? "missing"}). Nothing was changed.`, diagnostics);
  if (goals.year !== year) return refuse(`${rel} is for year ${goals.year ?? "missing"}, not ${year}. Nothing was changed.`, diagnostics);
  return { ok: true, goals, diagnostics };
}

// --- validateNote ---------------------------------------------------------

export type ValidateResult =
  | { ok: true; diagnostics: Diagnostic[]; goals: YearGoals }
  | { ok: false; kind: "unreadable"; message: string };

export async function validateNote(path: string, deps: { reader: NoteReader; areas?: AreaIndex }): Promise<ValidateResult> {
  let text: string;
  try {
    text = await deps.reader.read(path);
  } catch (e) {
    return { ok: false, kind: "unreadable", message: `can't read ${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { ok: true, diagnostics: validate(text, await knownAreas(deps.areas)), goals: parse(text) };
}

// --- currentGoals (REQ-012) -------------------------------------------------

export type CurrentGoals = { none: false; goals: YearGoals } | { none: true; reason: string };

/** The year's current goals: its signed-off note in 01-vision/, and nothing else. */
export async function currentGoals(year: number, deps: { vault: VisionVault }): Promise<CurrentGoals> {
  const text = await deps.vault.readCurrent(year);
  if (text === null) return { none: true, reason: `no signed-off year-goals note exists for ${year} in 01-vision/` };
  if (hasErrors(validate(text, null))) return { none: true, reason: `01-vision/${year}-goals.md has errors; run \`npx mycelia goals validate 01-vision/${year}-goals.md\`` };
  const goals = parse(text);
  if (goals.status !== "signed-off") return { none: true, reason: `01-vision/${year}-goals.md isn't signed off (status: ${goals.status ?? "missing"})` };
  if (goals.year !== year) return { none: true, reason: `01-vision/${year}-goals.md is for year ${goals.year ?? "missing"}, not ${year}` };
  return { none: false, goals };
}

// --- showYear (#122) --------------------------------------------------------

export type ShowResult = { ok: true; view: YearView } | Refusal;

/** What is saved for the year: its draft if there is one, otherwise its signed-off goals. Changes nothing. */
export async function showYear(year: number, deps: { vault: VisionVault; areas: AreaIndex }): Promise<ShowResult> {
  const areas = await deps.areas.list();
  const draft = await deps.vault.readDraft(year);
  const current = await deps.vault.readCurrent(year);
  const text = draft ?? current;
  if (text === null) {
    return { ok: true, view: { year, state: "none", code: null, mainGoals: [], secondaryGoals: [], notOnChart: [], replaces: null, warnings: [], knownAreas: areas } };
  }
  const state = draft === null ? "signed-off" : "draft";
  const note = readNote(draft === null ? `01-vision/${year}-goals.md` : `00-inbox/${year}-goals.md`, text, year, state, new Set(areas), "shown");
  if (!note.ok) return note;
  return {
    ok: true,
    view: {
      year,
      state,
      code: draft === null ? null : draftCode(draft),
      mainGoals: note.goals.mainGoals,
      secondaryGoals: note.goals.secondaryGoals,
      notOnChart: notOnChart(text, state),
      replaces: draft === null || current === null ? null : { signedOff: parse(current).signedOff, notOnChart: notOnChart(current, "signed-off") },
      warnings: note.diagnostics.map((d) => `${d.where}: ${d.message}`),
      knownAreas: areas,
    },
  };
}

// --- saveDraft (REQ-010, REQ-011) -------------------------------------------

/** What the session agent passes to the save step (D2). */
export interface DraftBody {
  mainGoals: MainGoal[];
  secondaryGoals: SecondaryGoal[];
}

export type SaveResult = { ok: true; path: string; diagnostics: Diagnostic[] } | Refusal;

/** Write the year's draft. With `over`, only over the draft that has that code, or `NO_DRAFT`. */
export async function saveDraft(
  year: number,
  body: DraftBody,
  deps: { vault: VisionVault; probe: IgnoreProbe; clock: Clock; areas?: AreaIndex },
  over?: string,
): Promise<SaveResult> {
  const changed = await ensureShown(deps.vault, year, over);
  if (changed) return changed;
  if (body.mainGoals.length === 0 && body.secondaryGoals.length === 0) {
    return refuse("the draft has no goal at all: agree at least one centre goal or secondary goal before saving. Nothing was changed.");
  }
  const today = deps.clock.today();
  const existing = await deps.vault.readDraft(year);
  let created = today;
  if (existing !== null) {
    const fm = parseDetailed(existing).frontmatter.data;
    if (fm?.["status"] !== "draft") {
      return refuse(`00-inbox/${year}-goals.md exists and isn't a draft (status: ${typeof fm?.["status"] === "string" ? fm["status"] : "missing"}). Move or rename it first. Nothing was changed.`);
    }
    const c = fm["created"];
    if (typeof c === "string" && isIsoDate(c)) created = c;
  }
  const text = renderDraft({ year, status: "draft", signedOff: null, mainGoals: body.mainGoals, secondaryGoals: body.secondaryGoals, changes: [] }, { created, updated: today });
  const diagnostics = validate(text, await knownAreas(deps.areas));
  if (hasErrors(diagnostics)) return refuse("the draft isn't a valid year-goals note. Nothing was changed.", diagnostics);
  const fault = await ensureIgnored(deps.probe, deps.vault.writePaths(year, today));
  if (fault) return fault;
  const changedSince = await ensureShown(deps.vault, year, over);
  if (changedSince) return changedSince;
  const path = await deps.vault.writeDraft(year, text);
  return { ok: true, path, diagnostics };
}

// --- signOff (REQ-013, REQ-014) ---------------------------------------------

export type SignOffResult = { ok: true; path: string; archived: string | null; diagnostics: Diagnostic[] } | Refusal;

/** The changes entry a re-sign-off adds (REQ-014). */
export function updateEntry(date: string, earlierSignedOff: string | null): Change {
  return {
    date,
    text: `re-signed off: these goals replace the ones signed off on ${earlierSignedOff ?? "an earlier date"}, now in 40-archive/vision/`,
  };
}

/**
 * Make the year's inbox draft its current goals. Writes, in order: the new
 * note to a temporary file in 01-vision/, a copy of the earlier note to the
 * archive, the rename into place, then removal of the inbox draft. With
 * `shown`, only the draft that has that code.
 */
export async function signOff(
  year: number,
  deps: { vault: VisionVault; probe: IgnoreProbe; clock: Clock; areas?: AreaIndex },
  shown?: string,
): Promise<SignOffResult> {
  const changed = shown === NO_DRAFT ? draftChanged(year, (await deps.vault.readDraft(year)) !== null) : await ensureShown(deps.vault, year, shown);
  if (changed) return changed;
  const draft = await deps.vault.readDraft(year);
  if (draft === null) return refuse(`no draft for ${year} in 00-inbox/ (expected 00-inbox/${year}-goals.md). Run \`npx mycelia goals session ${year}\` first. Nothing was changed.`);
  const note = readNote(`00-inbox/${year}-goals.md`, draft, year, "draft", await knownAreas(deps.areas), "signed off");
  if (!note.ok) return note;

  const today = deps.clock.today();
  const current = await deps.vault.readCurrent(year);
  const fault = await ensureIgnored(deps.probe, deps.vault.writePaths(year, today));
  if (fault) return fault;

  const carried = current === null ? [] : [...parse(current).changes, updateEntry(today, parse(current).signedOff)];
  const text = applySignOff(draft, today, carried);

  const changedSince = await ensureShown(deps.vault, year, shown);
  if (changedSince) return changedSince;
  await deps.vault.writeCurrentTemp(year, text);
  const archived = current === null ? null : await deps.vault.archiveCurrent(year, today);
  const path = await deps.vault.commitCurrent(year);
  await deps.vault.removeDraft(year);
  return { ok: true, path, archived, diagnostics: note.diagnostics };
}

// --- traceability (#37) -----------------------------------------------------

export type TraceQuery =
  | { by: "cell"; id: string }
  | { by: "note"; slug: string }
  | { by: "areas"; areas: string[] }
  | { by: "all" };

export type TraceResult =
  | { ok: true; query: "cell"; trace: CellTrace }
  | { ok: true; query: "note"; note: string; cells: Cell[] }
  | { ok: true; query: "areas" | "all"; cells: Cell[] }
  | Refusal;

async function currentText(year: number, vault: VisionVault): Promise<{ text: string } | Refusal> {
  const cur = await currentGoals(year, { vault });
  if (cur.none) return refuse(`${cur.reason}. Nothing was changed.`);
  return { text: (await vault.readCurrent(year)) ?? "" };
}

/** Look up a cell's notes, a note's cells, the cells for some areas, or every cell, in the year's current goals. */
export async function trace(year: number, q: TraceQuery, deps: { vault: VisionVault; catalog: NoteCatalog }): Promise<TraceResult> {
  const cur = await currentText(year, deps.vault);
  if (!("text" in cur)) return cur;
  const all = cells(cur.text);
  if (q.by === "all") return { ok: true, query: "all", cells: all };
  if (q.by === "areas") return { ok: true, query: "areas", cells: proposeCells(cur.text, q.areas) };
  const catalog = await deps.catalog.list();
  if (q.by === "cell") {
    const dup = duplicates(all, q.id);
    if (dup.length > 0) return refuse(`${dup.length} cells share the id ${q.id} (lines ${dup.map((c) => c.line).join(", ")}), so it's ambiguous: rename all but one, then check with \`npx mycelia goals links ${year}\`.`);
    const t = traceCell(year, all, catalog, q.id);
    return t ? { ok: true, query: "cell", trace: t } : refuse(`${year} has no cell ${q.id}. List them with \`npx mycelia goals trace ${year}\`.`);
  }
  const note = catalog.find((n) => n.slug === q.slug);
  if (!note) return refuse(`no note ${q.slug} in 10-projects/, 20-areas/ or 30-resources/.`);
  return { ok: true, query: "note", note: note.slug, cells: traceNote(year, all, note) };
}

export type LinksResult = { ok: true; cells: number; diagnostics: Diagnostic[] } | Refusal;

/** Check every cell link of the year's current goals against the vault. */
export async function checkCellLinks(year: number, deps: { vault: VisionVault; catalog: NoteCatalog }): Promise<LinksResult> {
  const cur = await currentText(year, deps.vault);
  if (!("text" in cur)) return cur;
  const all = cells(cur.text);
  return { ok: true, cells: all.length, diagnostics: [...unnamedCells(cur.text), ...checkLinks(year, all, await deps.catalog.list())] };
}
