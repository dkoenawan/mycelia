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
  | "frontmatter" | "scope" | "sections" | "size" | "link" | "related"
  | "cross-branch" | "duplicate" | "overlap" | "depth" | "crowded" | "unfiled";

/** Notes over this many tokens (characters / 4) should be split (#49). */
export const MAX_TOKENS = 2500;
/** An L2 folder holds at most this many notes (hubs and READMEs aren't counted). */
export const MAX_L2_NOTES = 20;
/** Two notes whose name, description and scope word sets overlap by at least this much (Jaccard) are flagged. */
export const OVERLAP_THRESHOLD = 0.5;
export const RESOURCES_DIR = "30-resources";
export const HUB_START = "<!-- know:children:start -->";
export const HUB_END = "<!-- know:children:end -->";

export const NOTE_TYPES = ["project", "area", "resource", "feedback", "reference", "daily", "vision", "hub"] as const;
export const REQUIRED_FIELDS = ["name", "description", "type", "created", "updated"] as const;
export const RESOURCE_SECTIONS = ["what it is", "why it matters", "how it works", "how to apply", "worked example", "limits", "sources"] as const;
/**
 * The kind of a resource note, in optional `kind:` frontmatter. A kind may drop the
 * sections that don't suit it (#52); no `kind` means all seven are required.
 */
export const NOTE_KINDS = ["concept", "how-to", "reference"] as const;
export const OPTIONAL_SECTIONS: Record<(typeof NOTE_KINDS)[number], readonly string[]> = {
  "how-to": [],
  concept: ["how to apply"],
  reference: ["how it works", "how to apply"],
};
export const HUB_SECTIONS = ["scope", "children", "known gaps"] as const;
