// The model steps of the ingest pipeline (#52, #53) and what each may return:
// plan, search, place, fold, draft, review. Each has a JSON Schema for the SDK and a
// hand-written validator that decides (DES-012). Any violation fails the call.
// Model text is data until a validator has accepted it; the renderer sanitises
// it again before it reaches a note.

export const MAX_TOPICS = 5;
export const MAX_REVISIONS = 2;
/**
 * A guard on one section's length in the model's output, not a size rule: a note is as long as its
 * topic needs (#66). At 2,000 a well-researched section failed the schema until the SDK gave up.
 */
export const SECTION_MAX = 8000;
export const ADDITION_MAX = 2000;

export type Kind = "concept" | "how-to" | "reference";
export const KINDS: readonly Kind[] = ["concept", "how-to", "reference"];

/** Section fields of a draft, in note order, with the heading each renders under. */
export const SECTION_FIELDS = [
  ["what_it_is", "What it is"],
  ["why_it_matters", "Why it matters"],
  ["how_it_works", "How it works"],
  ["how_to_apply", "How to apply"],
  ["worked_example", "Worked example"],
  ["limits", "Limits"],
] as const;
export type SectionField = (typeof SECTION_FIELDS)[number][0];

/** Fields a kind may leave out (the same table `know check` applies; src/know/domain/model.ts). */
export const OPTIONAL_FIELDS: Record<Kind, readonly SectionField[]> = {
  "how-to": [],
  concept: ["how_to_apply"],
  reference: ["how_it_works", "how_to_apply"],
};

export interface Nonces {
  canary: string;
  /** Every nonce of the call; none may appear in a text field. */
  all: readonly string[];
}

export type Validation<T> = { ok: true; value: T } | { ok: false; problems: string[] };

const str = (max: number, min = 1): Record<string, unknown> => ({ type: "string", minLength: min, maxLength: max });
const strs = (maxItems: number, itemMax: number): Record<string, unknown> => ({ type: "array", maxItems, items: str(itemMax) });
const CANARY = { type: "string", minLength: 1, maxLength: 64 };

// --- plan: sees only the capture ----------------------------------------------

export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    topics: {
      type: "array", minItems: 1, maxItems: MAX_TOPICS,
      items: {
        type: "object",
        properties: { title: str(120), covers: str(300), questions: strs(6, 200) },
        required: ["title", "covers", "questions"],
      },
    },
    thin: { type: "boolean" },
    open_questions: strs(8, 200),
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "topics", "thin", "open_questions"],
} as const;

export interface Topic {
  title: string;
  covers: string;
  /** What a coherent note on this topic must answer. */
  questions: string[];
}
export interface Plan {
  topics: Topic[];
  /** The material can't carry a coherent note without more (#53 researches it). */
  thin: boolean;
  openQuestions: string[];
  injectionSuspected: boolean;
}

// --- search: sees one screened question and the web, never the vault ------------

export const SEARCH_MAX_URLS = 5;

export const SEARCH_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    urls: { type: "array", maxItems: SEARCH_MAX_URLS, items: str(500) },
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "urls"],
} as const;

/** The pages a search found: http(s) URLs only, no credentials. The model never reads them; the guarded fetcher does. */
export function validateSearch(x: unknown, n: Nonces): Validation<string[]> {
  const g = open(x, n);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const urls: string[] = [];
  for (const u of r.list("urls", SEARCH_MAX_URLS, 500, true)) {
    const parsed = ((): URL | null => { try { return new URL(u); } catch { return null; } })();
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) r.bad("urls", `${JSON.stringify(u)} isn't an http(s) URL`);
    else if (parsed.username || parsed.password) r.bad("urls", "a URL carries credentials");
    else urls.push(u);
  }
  r.flag();
  return done(r, () => urls);
}

// --- place: sees the vault, never the web -------------------------------------

/** Fragment or thing (#53): standalone is its own note, fold adds to the note that owns the topic, widen is a note on the broader concept. */
export const DECISIONS = ["standalone", "fold", "widen"] as const;
export type Decision = (typeof DECISIONS)[number];

export const PLACE_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    placements: {
      type: "array", minItems: 1, maxItems: MAX_TOPICS,
      items: {
        type: "object",
        properties: {
          topic: { type: "integer", minimum: 0, maximum: MAX_TOPICS - 1 },
          decision: { type: "string", enum: [...DECISIONS] },
          reason: str(300),
          owner: str(200, 0),
          addition: str(ADDITION_MAX, 0),
          widened_title: str(120, 0),
          widened_covers: str(300, 0),
          kind: { type: "string", enum: [...KINDS] },
          branch: str(200, 0),
          proposed_branch: str(120, 0),
          targets: strs(3, 200),
          neighbours: strs(5, 200),
        },
        required: ["topic", "decision", "reason", "kind", "targets", "neighbours"],
      },
    },
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "placements"],
} as const;

export interface Placement {
  topic: number;
  decision: Decision;
  /** Why this decision, one line. Recorded in the ledger. */
  reason: string;
  /** fold: the slug of the note that owns the topic. */
  owner: string;
  /** fold: what to add to the owner. Briefs the fold, and is the proposal if the fold becomes an ask. */
  addition: string;
  /** widen: the broader concept's title, one level up from the fragment's topic. */
  widenedTitle: string;
  /** widen: what the broader note covers. */
  widenedCovers: string;
  kind: Kind;
  /** standalone and widen: an existing branch ("subject" or "subject/topic"), or "" when none fits. */
  branch: string;
  /** No branch: a name for the branch the operator might create. */
  proposedBranch: string;
  /** Area and project slugs. */
  targets: string[];
  /** Existing resource slugs the draft should keep in view (links and scope). */
  neighbours: string[];
}
export interface Placed {
  placements: Placement[];
  injectionSuspected: boolean;
}

export interface PlaceContext extends Nonces {
  topics: number;
  /** Area and project slugs, canonical case. */
  targetSlugs: readonly string[];
  /** Capture-fixed targets (REQ-019), or empty. */
  fixedTargets: readonly string[];
  /** Existing resource note slugs (not hubs), canonical case. */
  resourceSlugs: readonly string[];
  /** Branches that exist and have a hub: "subject" and "subject/topic". */
  branches: readonly string[];
}

// --- draft ---------------------------------------------------------------------

const sectionProps = Object.fromEntries(SECTION_FIELDS.map(([f]) => [f, str(SECTION_MAX, 0)]));

export const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    description: str(200),
    covers: str(300),
    leaves_out: {
      type: "array", maxItems: 5,
      items: { type: "object", properties: { slug: str(200), what: str(150) }, required: ["slug", "what"] },
    },
    aliases: strs(3, 80),
    ...sectionProps,
    /** Claims the note adds that its sources don't carry, each one line. */
    background: strs(6, 300),
    /** What the sources leave unanswered, when research failed or the capture is thin. */
    open_questions: strs(6, 200),
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "description", "covers", "leaves_out", "aliases", "background", "open_questions", ...SECTION_FIELDS.map(([f]) => f)],
} as const;

export interface Draft {
  description: string;
  covers: string;
  leavesOut: { slug: string; what: string }[];
  aliases: string[];
  sections: Partial<Record<SectionField, string>>;
  background: string[];
  openQuestions: string[];
  injectionSuspected: boolean;
}

export interface DraftContext extends Nonces {
  kind: Kind;
  /** Slugs the draft may name in leaves_out: neighbours and the capture's other new notes. */
  linkable: readonly string[];
}

// --- review: a separate call --------------------------------------------------

export const FINDING_TYPES = ["unsupported-claim", "missing-content", "relies-on-source", "overlap", "contradiction", "scope", "other"] as const;
export type FindingType = (typeof FINDING_TYPES)[number];

export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    verdict: { type: "string", enum: ["pass", "fail"] },
    findings: {
      type: "array", maxItems: 8,
      items: { type: "object", properties: { type: { type: "string", enum: [...FINDING_TYPES] }, detail: str(400) }, required: ["type", "detail"] },
    },
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "verdict", "findings"],
} as const;

export interface ReviewFinding {
  type: FindingType;
  detail: string;
}
export interface Review {
  verdict: "pass" | "fail";
  findings: ReviewFinding[];
  injectionSuspected: boolean;
}

// --- fold: sees the vault, never the web ----------------------------------------

/** The longest body a fold may return: room for a note sized by its topic plus what the fold adds. */
export const FOLD_BODY_MAX = 40_000;

export const FOLD_SCHEMA = {
  type: "object",
  properties: {
    canary: CANARY,
    /** Places where the new material disagrees with what the note already says. */
    contradictions: {
      type: "array", maxItems: 5,
      items: { type: "object", properties: { existing: str(300), added: str(300) }, required: ["existing", "added"] },
    },
    /** The whole note body: every existing line unchanged and in order, the new material added around them. */
    body: str(FOLD_BODY_MAX, 0),
    /** The note's scope line when the fold widens it; "" to keep it. */
    scope: str(500, 0),
    /** Slugs of other notes to add to `related` (cross-branch neighbours). */
    related: strs(5, 200),
    /** Claims the fold adds that the sources don't carry, one line each. */
    background: strs(6, 300),
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "contradictions", "body", "scope", "related", "background"],
} as const;

export interface Fold {
  contradictions: { existing: string; added: string }[];
  body: string;
  scope: string;
  related: string[];
  background: string[];
  injectionSuspected: boolean;
}

export interface FoldContext extends Nonces {
  /** Existing resource note slugs, canonical case, for `related`. */
  resourceSlugs: readonly string[];
}

export function validateFold(x: unknown, c: FoldContext): Validation<Fold> {
  const g = open(x, c);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const pool = new Map(c.resourceSlugs.map((s) => [s.toLowerCase(), s]));
  const contradictions: Fold["contradictions"] = [];
  const raw = r.o["contradictions"];
  if (!Array.isArray(raw)) r.bad("contradictions", "must be a list");
  else {
    if (raw.length > 5) r.bad("contradictions", "more than 5 items");
    raw.slice(0, 5).forEach((e: unknown, i) => {
      if (!e || typeof e !== "object" || Array.isArray(e)) return r.bad(`contradictions[${String(i)}]`, "must be an object");
      const o = e as Record<string, unknown>;
      contradictions.push({
        existing: r.text(o, "existing", `contradictions[${String(i)}].existing`, 300, { required: true, singleLine: true }),
        added: r.text(o, "added", `contradictions[${String(i)}].added`, 300, { required: true, singleLine: true }),
      });
    });
  }
  const bodyRaw = r.o["body"];
  let body = "";
  if (typeof bodyRaw !== "string") r.bad("body", "must be a string");
  else {
    if (bodyRaw.length > FOLD_BODY_MAX) r.bad("body", `longer than ${String(FOLD_BODY_MAX)} characters`);
    if (c.all.some((n) => bodyRaw.includes(n))) r.bad("body", "contains a nonce");
    body = bodyRaw.replace(/\r\n?/g, "\n");
  }
  if (contradictions.length === 0 && body.trim() === "") r.bad("body", "empty");
  const scope = r.text(r.o, "scope", "scope", 500, { required: false, singleLine: true });
  const related: string[] = [];
  for (const s of r.list("related", 5, 200)) {
    const k = pool.get(s.toLowerCase());
    if (!k) r.bad("related", `${JSON.stringify(s)} is not an existing resource note`);
    else if (!related.includes(k)) related.push(k);
  }
  const background = r.list("background", 6, 300);
  const inj = r.flag();
  return done(r, () => ({ contradictions, body, scope, related, background, injectionSuspected: inj }));
}

// --- validators ----------------------------------------------------------------

/** Parse a provider's raw text as JSON, after stripping a Markdown code fence. */
export function parseRawOutput(raw: string): unknown {
  const t = raw.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(t);
  try {
    return JSON.parse(fenced?.[1] ?? t);
  } catch {
    return null;
  }
}

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The lowercase slug form a title would take as a note name, for comparing with existing slugs. */
const slugKey = (title: string): string => title.toLowerCase().normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

class Reader {
  readonly problems: string[] = [];
  readonly o: Record<string, unknown>;
  private readonly n: Nonces;

  constructor(o: Record<string, unknown>, n: Nonces) {
    this.o = o;
    this.n = n;
  }

  /** Record a problem. Returns false so a caller can `return r.bad(...)`. */
  bad(field: string, problem: string): false {
    this.problems.push(`${field}: ${problem}`);
    return false;
  }

  private clean(field: string, v: string, max: number, singleLine: boolean): string {
    if (v.length > max) this.bad(field, `longer than ${String(max)} characters`);
    if (singleLine && /[\r\n]/.test(v.trim())) this.bad(field, "must be a single line");
    if (this.n.all.some((x) => v.includes(x))) this.bad(field, "contains a nonce");
    return singleLine ? collapse(v) : v.trim();
  }

  text(obj: Record<string, unknown>, field: string, label: string, max: number, o: { required: boolean; singleLine: boolean }): string {
    const v = obj[field];
    if (v === undefined) {
      if (o.required) this.bad(label, "required");
      return "";
    }
    if (typeof v !== "string") {
      this.bad(label, "must be a string");
      return "";
    }
    const c = this.clean(label, v, max, o.singleLine);
    if (o.required && c === "") this.bad(label, "empty");
    return c;
  }

  list(field: string, maxItems: number, itemMax: number, required = false): string[] {
    const v = this.o[field];
    if (v === undefined) {
      if (required) this.bad(field, "required");
      return [];
    }
    if (!Array.isArray(v) || v.some((s) => typeof s !== "string")) {
      this.bad(field, "must be a list of strings");
      return [];
    }
    if (v.length > maxItems) this.bad(field, `more than ${String(maxItems)} items`);
    return (v as string[]).map((s) => {
      const c = this.clean(field, s, itemMax, true);
      if (c === "") this.bad(field, "an item is empty");
      return c;
    });
  }

  flag(): boolean {
    const v = this.o["injection_suspected"];
    if (v !== undefined && typeof v !== "boolean") this.bad("injection_suspected", "must be a boolean");
    return v === true;
  }
}

function open(x: unknown, n: Nonces): { r: Reader } | { fail: string[] } {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { fail: ["output: not a JSON object"] };
  const r = new Reader(x as Record<string, unknown>, n);
  if (r.o["canary"] !== n.canary) r.bad("canary", "doesn't match this call's canary");
  return { r };
}

const done = <T>(r: Reader, value: () => T): Validation<T> => (r.problems.length > 0 ? { ok: false, problems: r.problems } : { ok: true, value: value() });

export function validatePlan(x: unknown, n: Nonces): Validation<Plan> {
  const g = open(x, n);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const topics: Topic[] = [];
  const raw = r.o["topics"];
  if (!Array.isArray(raw) || raw.length === 0) r.bad("topics", "at least one topic is required");
  else {
    if (raw.length > MAX_TOPICS) r.bad("topics", `more than ${String(MAX_TOPICS)} topics (one capture makes at most ${String(MAX_TOPICS)} notes)`);
    raw.slice(0, MAX_TOPICS).forEach((t: unknown, i) => {
      if (!t || typeof t !== "object" || Array.isArray(t)) return r.bad(`topics[${String(i)}]`, "must be an object");
      const o = t as Record<string, unknown>;
      const q = o["questions"];
      const sub = new Reader(o, n);
      const questions = Array.isArray(q) && q.every((s) => typeof s === "string") ? sub.list("questions", 6, 200) : (sub.bad("questions", "must be a list of strings"), []);
      topics.push({
        title: r.text(o, "title", `topics[${String(i)}].title`, 120, { required: true, singleLine: true }),
        covers: r.text(o, "covers", `topics[${String(i)}].covers`, 300, { required: true, singleLine: true }),
        questions,
      });
      r.problems.push(...sub.problems.map((p) => `topics[${String(i)}].${p}`));
    });
    const titles = topics.map((t) => t.title.toLowerCase());
    if (new Set(titles).size !== titles.length) r.bad("topics", "two topics share a title (one topic, one note)");
  }
  if (typeof r.o["thin"] !== "boolean") r.bad("thin", "must be a boolean");
  const openQuestions = r.list("open_questions", 8, 200, true);
  const inj = r.flag();
  return done(r, () => ({ topics, thin: r.o["thin"] === true, openQuestions, injectionSuspected: inj }));
}

export function validatePlace(x: unknown, c: PlaceContext): Validation<Placed> {
  const g = open(x, c);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const canon = (pool: readonly string[]): Map<string, string> => new Map(pool.map((s) => [s.toLowerCase(), s]));
  const targetPool = canon(c.targetSlugs);
  const resourcePool = canon(c.resourceSlugs);
  const slugs = (field: string, items: string[], pool: Map<string, string>, what: string): string[] => {
    const out: string[] = [];
    for (const s of items) {
      const k = pool.get(s.toLowerCase());
      if (!k) r.bad(field, `${JSON.stringify(s)} is not ${what}`);
      else if (!out.includes(k)) out.push(k);
    }
    return out;
  };
  const placements: Placement[] = [];
  const raw = r.o["placements"];
  if (!Array.isArray(raw)) r.bad("placements", "must be a list");
  else {
    raw.forEach((p: unknown, i) => {
      const label = `placements[${String(i)}]`;
      if (!p || typeof p !== "object" || Array.isArray(p)) return r.bad(label, "must be an object");
      const o = p as Record<string, unknown>;
      const sub = new Reader(o, c);
      const topic = o["topic"];
      if (typeof topic !== "number" || !Number.isInteger(topic) || topic < 0 || topic >= c.topics) r.bad(`${label}.topic`, "must be the index of a planned topic");
      const decision = o["decision"];
      if (!DECISIONS.includes(decision as Decision)) r.bad(`${label}.decision`, `must be one of ${DECISIONS.join(", ")}`);
      const reason = sub.text(o, "reason", `${label}.reason`, 300, { required: true, singleLine: true });
      const widenedTitle = sub.text(o, "widened_title", `${label}.widened_title`, 120, { required: false, singleLine: true });
      const widenedCovers = sub.text(o, "widened_covers", `${label}.widened_covers`, 300, { required: false, singleLine: true });
      const kind = o["kind"];
      if (!KINDS.includes(kind as Kind)) r.bad(`${label}.kind`, `must be one of ${KINDS.join(", ")}`);
      const owner = sub.text(o, "owner", `${label}.owner`, 200, { required: false, singleLine: true });
      const addition = sub.text(o, "addition", `${label}.addition`, ADDITION_MAX, { required: false, singleLine: false });
      const branch = sub.text(o, "branch", `${label}.branch`, 200, { required: false, singleLine: true });
      const proposed = sub.text(o, "proposed_branch", `${label}.proposed_branch`, 120, { required: false, singleLine: true });
      const list = (f: string, max: number): string[] => {
        const v = o[f];
        if (!Array.isArray(v) || v.some((s) => typeof s !== "string")) { r.bad(`${label}.${f}`, "must be a list of strings"); return []; }
        if (v.length > max) r.bad(`${label}.${f}`, `more than ${String(max)} items`);
        return (v as string[]).map((s) => collapse(s));
      };
      const targets = slugs(`${label}.targets`, list("targets", 3), targetPool, "an indexed area or project");
      const neighbours = slugs(`${label}.neighbours`, list("neighbours", 5), resourcePool, "an existing resource note");
      let ownerSlug = "";
      if (decision === "widen") {
        if (widenedTitle === "") r.bad(`${label}.widened_title`, "required when the fragment is widened into a broader note");
        else if (resourcePool.has(slugKey(widenedTitle))) r.bad(`${label}.widened_title`, "names a note that already exists; fold into it instead");
        if (widenedCovers === "") r.bad(`${label}.widened_covers`, "required when the fragment is widened into a broader note");
      }
      if (decision === "fold") {
        const k = resourcePool.get(owner.toLowerCase());
        if (!k) r.bad(`${label}.owner`, "must be the slug of an existing resource note");
        else ownerSlug = k;
        if (addition === "") r.bad(`${label}.addition`, "required when the topic is folded into its owner");
      }
      let branchName = "";
      if (decision !== "fold" && branch !== "") {
        const k = c.branches.find((b) => b.toLowerCase() === branch.toLowerCase());
        if (!k) r.bad(`${label}.branch`, `${JSON.stringify(branch)} is not an existing branch with a hub`);
        else branchName = k;
      }
      placements.push({
        topic: typeof topic === "number" ? topic : -1,
        decision: DECISIONS.includes(decision as Decision) ? (decision as Decision) : "standalone", reason,
        owner: ownerSlug, addition, widenedTitle: decision === "widen" ? widenedTitle : "", widenedCovers: decision === "widen" ? widenedCovers : "", kind: KINDS.includes(kind as Kind) ? (kind as Kind) : "concept",
        branch: branchName, proposedBranch: proposed, targets, neighbours,
      });
      r.problems.push(...sub.problems);
    });
    const seen = placements.map((p) => p.topic).sort((a, b) => a - b);
    if (seen.length !== c.topics || seen.some((t, i) => t !== i)) r.bad("placements", `must place every topic exactly once (0 to ${String(c.topics - 1)})`);
  }
  const inj = r.flag();
  const fixed = c.fixedTargets;
  return done(r, () => ({
    placements: placements.sort((a, b) => a.topic - b.topic).map((p) => (fixed.length > 0 ? { ...p, targets: [...fixed] } : p)),
    injectionSuspected: inj,
  }));
}

export function validateDraft(x: unknown, c: DraftContext): Validation<Draft> {
  const g = open(x, c);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const description = r.text(r.o, "description", "description", 200, { required: true, singleLine: true });
  const covers = r.text(r.o, "covers", "covers", 300, { required: true, singleLine: true });
  const linkable = new Map(c.linkable.map((s) => [s.toLowerCase(), s]));
  const leavesOut: Draft["leavesOut"] = [];
  const lo = r.o["leaves_out"];
  if (!Array.isArray(lo)) r.bad("leaves_out", "must be a list");
  else {
    if (lo.length > 5) r.bad("leaves_out", "more than 5 items");
    lo.slice(0, 5).forEach((e: unknown, i) => {
      if (!e || typeof e !== "object" || Array.isArray(e)) return r.bad(`leaves_out[${String(i)}]`, "must be an object");
      const o = e as Record<string, unknown>;
      const slug = r.text(o, "slug", `leaves_out[${String(i)}].slug`, 200, { required: true, singleLine: true });
      const what = r.text(o, "what", `leaves_out[${String(i)}].what`, 150, { required: true, singleLine: true });
      const k = linkable.get(slug.toLowerCase());
      if (slug !== "" && !k) r.bad(`leaves_out[${String(i)}].slug`, `${JSON.stringify(slug)} isn't a neighbouring note or one of this capture's other notes`);
      else if (k) leavesOut.push({ slug: k, what });
    });
  }
  const aliases = r.list("aliases", 3, 80);
  const sections: Draft["sections"] = {};
  const optional = OPTIONAL_FIELDS[c.kind];
  for (const [f, heading] of SECTION_FIELDS) {
    const t = r.text(r.o, f, f, SECTION_MAX, { required: false, singleLine: false });
    if (t !== "") sections[f] = t;
    else if (!optional.includes(f)) r.bad(f, `"${heading}" is required for a ${c.kind} note`);
  }
  const background = r.list("background", 6, 300);
  const openQuestions = r.list("open_questions", 6, 200);
  const inj = r.flag();
  return done(r, () => ({ description, covers, leavesOut, aliases, sections, background, openQuestions, injectionSuspected: inj }));
}

export function validateReview(x: unknown, n: Nonces): Validation<Review> {
  const g = open(x, n);
  if ("fail" in g) return { ok: false, problems: g.fail };
  const r = g.r;
  const verdict = r.o["verdict"];
  if (verdict !== "pass" && verdict !== "fail") r.bad("verdict", 'must be "pass" or "fail"');
  const findings: ReviewFinding[] = [];
  const raw = r.o["findings"];
  if (!Array.isArray(raw)) r.bad("findings", "must be a list");
  else {
    if (raw.length > 8) r.bad("findings", "more than 8 findings");
    raw.slice(0, 8).forEach((f: unknown, i) => {
      if (!f || typeof f !== "object" || Array.isArray(f)) return r.bad(`findings[${String(i)}]`, "must be an object");
      const o = f as Record<string, unknown>;
      const type = o["type"];
      if (!(FINDING_TYPES as readonly unknown[]).includes(type)) r.bad(`findings[${String(i)}].type`, `must be one of ${FINDING_TYPES.join(", ")}`);
      const detail = r.text(o, "detail", `findings[${String(i)}].detail`, 400, { required: true, singleLine: true });
      findings.push({ type: (FINDING_TYPES as readonly unknown[]).includes(type) ? (type as FindingType) : "other", detail });
    });
    if (verdict === "pass" && findings.length > 0) r.bad("verdict", "can't pass with findings");
    if (verdict === "fail" && findings.length === 0) r.bad("verdict", "a fail needs at least one finding");
  }
  const inj = r.flag();
  return done(r, () => ({ verdict: verdict === "pass" ? "pass" : "fail", findings, injectionSuspected: inj }));
}
