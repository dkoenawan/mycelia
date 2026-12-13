// The quarterly focus note (#38): one status per pillar and secondary goal of the
// year's signed-off goals, for one quarter. Pure: types, parse, render, validate.
import { stringify } from "yaml";
import { readFrontmatter, toLines } from "../goals/domain/frontmatter.ts";
import type { YearGoals } from "../goals/domain/model.ts";

/** `paused` is a choice, not a failure: nothing may report it as one. */
export const FOCUS_STATUSES = ["focus", "maintain", "paused"] as const;
export type FocusStatus = (typeof FOCUS_STATUSES)[number];
export const NOTE_STATUSES = ["draft", "confirmed"] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];

export interface Quarter {
  year: number;
  /** 1 to 4. */
  q: number;
}

export interface FocusEntry {
  /** `<main goal centre> > <pillar>` for a pillar, the goal's text for a secondary goal. */
  label: string;
  status: FocusStatus;
  /** The quarter target. Required for `focus`, ignored otherwise. */
  target: string | null;
}

export interface QuarterFocus {
  quarter: Quarter;
  status: NoteStatus | null;
  confirmed: string | null;
  pillars: FocusEntry[];
  secondaryGoals: FocusEntry[];
}

export interface Problem {
  severity: "error" | "warning";
  message: string;
}

export function parseQuarter(s: string | undefined): Quarter | null {
  const m = /^(\d{4})-q([1-4])$/i.exec(s ?? "");
  return m ? { year: Number(m[1]), q: Number(m[2]) } : null;
}

export const quarterSlug = (q: Quarter): string => `${q.year}-q${q.q}`;
export const noteName = (q: Quarter): string => `${quarterSlug(q)}-focus`;
export const previousQuarter = (q: Quarter): Quarter => (q.q === 1 ? { year: q.year - 1, q: 4 } : { year: q.year, q: q.q - 1 });

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const SEP = " — target: ";

/** The labels the year's goals ask a status for, in note order. */
export function expectedLabels(goals: YearGoals): { pillars: string[]; secondaryGoals: string[] } {
  return {
    pillars: goals.mainGoals.flatMap((m) => m.pillars.map((p) => `${oneLine(m.centre)} > ${oneLine(p.name)}`)),
    secondaryGoals: goals.secondaryGoals.map((s) => oneLine(s.text)),
  };
}

/**
 * The agent's proposal, with no model call. Statuses carry over from the previous
 * quarter's confirmed focus (a target carries too); with none, everything is
 * `maintain`, so a quarter never starts with effort spread evenly by default.
 * The previous retro (#41) will refine this when it exists.
 */
export function proposeFocus(goals: YearGoals, quarter: Quarter, previous: QuarterFocus | null): QuarterFocus {
  const exp = expectedLabels(goals);
  const prev = new Map([...(previous?.pillars ?? []), ...(previous?.secondaryGoals ?? [])].map((e) => [e.label, e]));
  const entry = (label: string): FocusEntry => {
    const p = prev.get(label);
    return p ? { label, status: p.status, target: p.status === "focus" ? p.target : null } : { label, status: "maintain", target: null };
  };
  return { quarter, status: "draft", confirmed: null, pillars: exp.pillars.map(entry), secondaryGoals: exp.secondaryGoals.map(entry) };
}

export function render(f: QuarterFocus, dates: { created: string; updated: string }): string {
  const fm = (k: string, v: unknown): string => stringify({ [k]: v }, { lineWidth: 0 }).trimEnd();
  const q = quarterSlug(f.quarter);
  const item = (e: FocusEntry): string => `- ${e.status}: ${e.label}${e.status === "focus" && e.target ? `${SEP}${oneLine(e.target)}` : ""}`;
  const out = [
    "---",
    fm("name", noteName(f.quarter)),
    fm("description", `Quarterly focus for ${q.toUpperCase()}: which pillars and secondary goals are in focus, maintained or paused`),
    fm("type", "vision"),
    fm("year", f.quarter.year),
    fm("quarter", f.quarter.q),
    fm("status", f.status ?? "draft"),
    ...(f.confirmed ? [fm("confirmed", f.confirmed)] : []),
    fm("created", dates.created),
    fm("updated", dates.updated),
    "---",
    "",
    `Each line is \`<status>: <goal>\`, status \`focus\`, \`maintain\` or \`paused\`. A \`focus\` line also needs \`${SEP.trim()} <text>\`. Paused is a choice, not a failure.`,
    "",
    "## Pillars",
    "",
    ...f.pillars.map(item),
    "",
    "## Secondary goals",
    "",
    ...f.secondaryGoals.map(item),
    "",
  ];
  return out.join("\n");
}

export function parse(text: string): QuarterFocus {
  const lines = toLines(text);
  const fm = readFrontmatter(lines);
  const d = fm.data ?? {};
  const year = typeof d["year"] === "number" ? d["year"] : 0;
  const q = typeof d["quarter"] === "number" ? d["quarter"] : 0;
  const st = d["status"];
  const f: QuarterFocus = {
    quarter: { year, q },
    status: (NOTE_STATUSES as readonly unknown[]).includes(st) ? (st as NoteStatus) : null,
    confirmed: typeof d["confirmed"] === "string" ? d["confirmed"] : null,
    pillars: [],
    secondaryGoals: [],
  };
  let section: FocusEntry[] | null = null;
  for (const line of lines.slice(fm.bodyStart)) {
    const h = /^##\s+(.*?)\s*$/.exec(line);
    if (h) {
      const t = (h[1] ?? "").toLowerCase();
      section = t.startsWith("pillars") ? f.pillars : t.startsWith("secondary goals") ? f.secondaryGoals : null;
      continue;
    }
    const m = /^- (focus|maintain|paused): (.+?)\s*$/.exec(line);
    if (!section || !m) continue;
    const rest = m[2] ?? "";
    const at = rest.indexOf(SEP);
    const target = at >= 0 ? oneLine(rest.slice(at + SEP.length)) : "";
    section.push({ label: oneLine(at >= 0 ? rest.slice(0, at) : rest), status: m[1] as FocusStatus, target: target || null });
  }
  return f;
}

/** Check a focus note against the year's goals: every pillar and secondary goal has exactly one status. */
export function validate(f: QuarterFocus, goals: YearGoals, quarter: Quarter): Problem[] {
  const out: Problem[] = [];
  const err = (message: string): number => out.push({ severity: "error", message });
  if (f.quarter.year !== quarter.year || f.quarter.q !== quarter.q) err(`the frontmatter is for ${f.quarter.year}-q${f.quarter.q}, not ${quarterSlug(quarter)}`);
  if (f.status === null) err("`status` must be draft or confirmed");
  const exp = expectedLabels(goals);
  const check = (kind: string, want: string[], have: FocusEntry[]): void => {
    const seen = new Set<string>();
    for (const e of have) {
      if (seen.has(e.label)) err(`${kind} "${e.label}" has more than one status`);
      seen.add(e.label);
      if (!want.includes(e.label)) err(`${kind} "${e.label}" isn't in the ${goals.year} goals`);
      if (e.status === "focus" && e.target === null) err(`${kind} "${e.label}" is in focus and needs a target (\`${SEP.trim()} <text>\`)`);
    }
    for (const w of want) if (!seen.has(w)) err(`${kind} "${w}" has no status`);
  };
  check("pillar", exp.pillars, f.pillars);
  check("secondary goal", exp.secondaryGoals, f.secondaryGoals);
  if (![...f.pillars, ...f.secondaryGoals].some((e) => e.status === "focus")) out.push({ severity: "warning", message: "nothing is in focus this quarter" });
  return out;
}

export const hasErrors = (p: readonly Problem[]): boolean => p.some((x) => x.severity === "error");
