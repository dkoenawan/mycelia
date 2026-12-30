// What the rest of Mycelia may use of the notes module: its rules and its
// application steps. Loads no adapter. The other two entry files are adapters.ts
// and claude.ts; nothing else in src/notes/ may be imported from outside (ESLint).
export { parseFrontmatter, renderFrontmatter, splitFrontmatter } from "./domain/frontmatter.ts";
export { READ_EXCLUDED, RESOURCES_DIR, TARGET_DIRS } from "./domain/layout.ts";
export { parseWikilinks, stripCode } from "./domain/links.ts";
export {
  asKind, CODE_SECTIONS, HUB_END, HUB_SECTIONS, HUB_START, KIND_SECTIONS, MAX_L2_NOTES, NOTE_KINDS, NOTE_TYPES, OVERLAP_THRESHOLD,
  principlesOf, REQUIRED_FIELDS, type Finding, type FindingCode, type Kind, type KnowIndex, type KnowNote,
} from "./domain/model.ts";
export { VaultIndex } from "./domain/names.ts";
export { noteFromText } from "./domain/note.ts";
export { askVault, READ_LIMITS, renderAnswers, type CitedAnswer, type Question } from "./application/ask.ts";
export { AgentItemError, NO_ACCESS, ProviderNotReady, ProviderUnavailable, type AgentProvider, type Stage, type VaultAccess } from "./application/ports.ts";
export { buildPrompt, dataLine, type BuiltPrompt } from "./application/prompt.ts";
export { KnowReader } from "./application/reader.ts";
export { SearchIndex } from "./application/search.ts";
export {
  draftSchema, FOLD_SCHEMA, MAX_REVISIONS, MAX_TOPICS, parseRawOutput, PLACE_SCHEMA, PLAN_SCHEMA, REVIEW_SCHEMA, SEARCH_SCHEMA, validateDraft,
  validateFold, validatePlace, validatePlan, validateReview, validateSearch, type Draft, type Fold, type Nonces, type Placement, type Plan,
  type Principle, type PrinciplePlacement, type Review, type Validation,
} from "./application/stages.ts";
