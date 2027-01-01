// What the rest of Mycelia may use of the notes module: its rules and its
// application steps. Loads no adapter. The other two entry files are adapters.ts
// and claude.ts; nothing else in src/notes/ may be imported from outside (ESLint).
export { addBacklink, linkMentions, removeLinkLine } from "./domain/backlinks.ts";
export { sha256, type JournalOp, type PlanOp } from "./domain/change.ts";
export { checkIndex, checkTree } from "./domain/check.ts";
export { setFrontmatterKey } from "./domain/fold.ts";
export { parseFrontmatter, splitFrontmatter, writeParent } from "./domain/frontmatter.ts";
export { fillChildren, hubHash, planHubs } from "./domain/hubs.ts";
export { ARCHIVE_CAPTURE_DIR, CAPTURE_DIR, INBOX_DIR, LEDGER_REL, READ_EXCLUDED, RESOURCES_DIR, STATE_DIR, TARGET_DIRS } from "./domain/layout.ts";
export { parseWikilinks, stripCode } from "./domain/links.ts";
export { isTreeCode, type KnowIndex, type KnowNote } from "./domain/model.ts";
export type { VaultIndex } from "./domain/names.ts";
export { noteFromText } from "./domain/note.ts";
export { EXIT, type ItemRecord, type OpenAsk } from "./domain/record.ts";
export { archiveBase } from "./domain/render.ts";
export { branchDir, NoteTree, pagePath, parentSlug, placeNote, topDown } from "./domain/tree.ts";
export { countWords, extractUrls, isThin, keptUrls } from "./domain/source-text.ts";
export { askVault } from "./application/ask.ts";
export { itemLink, itemStem, planAsk, planResolvedAsks, renderAsk, renderSideAsk, type AskDetails } from "./application/asks.ts";
export { checkHold, checkIngest } from "./application/check-written.ts";
export { composeNotes, gate, type Composed, type Source } from "./application/compose.ts";
export { layOut, type NewPage, parentProblem, pathNames } from "./application/place.ts";
export type { FiledNote, PlannedNote, PlannedPage } from "./application/planned.ts";
export { reparent } from "./application/reparent.ts";
export {
  AgentItemError, CantStart, LockHeld, NO_ACCESS, ProviderNotReady, ProviderUnavailable, readOrNull, type AgentProvider, type ResearchPort,
  type ResearchRequest, type SourcesResult, type Target, type TargetIndex, type WriteContext, type WriteSession,
} from "./application/ports.ts";
export { buildPrompt, dataLine } from "./application/prompt.ts";
export { KnowReader } from "./application/reader.ts";
export { PARENTS_SCHEMA, parseRawOutput, PLAN_SCHEMA, validateParents, validatePlan, type ParentAnswer } from "./application/stages.ts";
export { hubOps, RunAbort, transact, type HubChange } from "./application/transact.ts";
