// The knowledge index's data shapes (ADR-0011). Plain data: the adapter fills
// them from disk, the checks and the hub builder read them.

export type NoteKind = "resource" | "area" | "project";

export interface KnowNote {
  /** Vault-relative path, forward slashes. */
  path: string;
  /** File stem, the note's name. */
  slug: string;
  kind: NoteKind;
  /** Folders between `30-resources/` and the file (empty for areas, projects and unfiled notes). */
  folders: string[];
  text: string;
  /** Parsed frontmatter, or null when absent or unreadable. */
  fm: Record<string, unknown> | null;
  /** Why the frontmatter couldn't be read, or null. */
  fmError: string | null;
  body: string;
}

/** A folder under `30-resources/` that the structure rules apply to. */
export interface KnowFolder {
  /** Vault-relative path. */
  path: string;
  /** 1 for an L1 subject, 2 for an L2 topic, 3 or more is too deep. */
  depth: number;
}

export interface KnowIndex {
  notes: KnowNote[];
  folders: KnowFolder[];
}

export interface Finding {
  code: FindingCode;
  path: string;
  message: string;
}

export type FindingCode =
  | "frontmatter" | "scope" | "sections" | "link" | "related"
  | "cross-branch" | "duplicate" | "overlap" | "depth" | "crowded" | "unfiled" | TreeCode;

/** What `know check` says about a note's place in the tree (ADR-0012). */
export const TREE_CODES = ["parent", "no-parent", "no-area", "folder"] as const;
export type TreeCode = (typeof TREE_CODES)[number];
export const isTreeCode = (code: FindingCode): code is TreeCode => (TREE_CODES as readonly string[]).includes(code);

/** An L2 folder holds at most this many notes (hubs and READMEs aren't counted). */
export const MAX_L2_NOTES = 20;
/** Two notes whose name, description and scope word sets overlap by at least this much (Jaccard) are flagged. */
export const OVERLAP_THRESHOLD = 0.5;
export const HUB_START = "<!-- know:children:start -->";
export const HUB_END = "<!-- know:children:end -->";

export const NOTE_TYPES = ["project", "area", "resource", "feedback", "reference", "daily", "vision", "hub"] as const;
export const REQUIRED_FIELDS = ["name", "description", "type", "created", "updated"] as const;
/**
 * The four Diátaxis types a resource note can be, in `kind:` frontmatter, and the `##` sections of
 * each (#73). A note has only its own type's sections, plus the two code writes (CODE_SECTIONS).
 * This table is the standard: `know check`, the draft schema and the renderer all read it.
 */
export const NOTE_KINDS = ["tutorial", "how-to", "reference", "explanation"] as const;
export type Kind = (typeof NOTE_KINDS)[number];
export const KIND_SECTIONS: Record<Kind, { order: readonly string[]; required: readonly string[] }> = {
  tutorial: { order: ["What you will learn", "Before you start", "Steps", "Where to go next"], required: ["What you will learn", "Steps"] },
  "how-to": { order: ["Goal", "Before you start", "Steps", "Variations", "If it goes wrong"], required: ["Goal", "Steps"] },
  reference: { order: ["Facts", "Examples"], required: ["Facts"] },
  explanation: { order: ["What it is", "Why it matters", "How it works", "Limits"], required: ["What it is", "How it works"] },
};
/** Every resource note's sections that code writes, whatever its type. `Related` only when there is something to link. */
export const CODE_SECTIONS = { required: ["Sources"], optional: ["Related"] } as const;

/** A frontmatter value as a note type, or null when it names none. */
export const asKind = (v: unknown): Kind | null => NOTE_KINDS.find((k) => k === v) ?? null;

/** The explanation notes a note declares it rests on (#73), written by code. One may not be written yet. */
export const principlesOf = (fm: Record<string, unknown> | null): string[] => {
  const p = fm?.["principles"];
  return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : [];
};

export const HUB_SECTIONS = ["scope", "children", "known gaps"] as const;
