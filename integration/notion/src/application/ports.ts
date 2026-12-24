// Ports (DES-018, D8): the interfaces the two use cases need, shaped by them.
// Notion-only in practice (D7); the shared one is src/capture (#97). Adapters implement
// these; the use cases import nothing else from outside application/ and
// domain/. Errors are part of a port's contract, so they live here too.
import type { Capture, ItemEvent, SavedState, SourceRow, Status } from "../domain/capture.ts";

// --- Errors ----------------------------------------------------------------

/** The capture source can't be reached right now (network, 5xx, rate limit retries exhausted). Stops a run; no failure recorded. */
export class SourceUnavailable extends Error {
  override name = "SourceUnavailable";
}

/** The capture source rejected the key (401). */
export class SourceAuthRejected extends Error {
  override name = "SourceAuthRejected";
}

/** The page or source inbox isn't shared with the integration, or no longer exists (403/404). */
export class SourceNoAccess extends Error {
  override name = "SourceNoAccess";
}

/** One source item couldn't be read or converted: a pull failure (REQ-017). */
export class SourceItemError extends Error {
  override name = "SourceItemError";
}

/** The capture source refused the native Status form; setup falls back to select (D4). */
export class StatusFormRejected extends Error {
  override name = "StatusFormRejected";
}

/** The connector config's path isn't safe to hold the key (REQ-005). */
export class ConfigUnsafe extends Error {
  override name = "ConfigUnsafe";
}

/** Another pull run is in progress (REQ-030). */
export class RunLocked extends Error {
  override name = "RunLocked";
}

// --- Capture source --------------------------------------------------------

export type StatusForm = "status" | "select";

/** The source inbox, as the pull run uses it. */
export interface SourceInbox {
  /** Throws SourceAuthRejected, SourceNoAccess or SourceUnavailable. Changes nothing. */
  check(): Promise<void>;
  /** Every row whose status isn't Ingested, oldest first by (createdTime, id). */
  rowsNotIngested(): Promise<SourceRow[]>;
  /** Read and convert one row's content. Throws SourceItemError for a pull failure. */
  read(row: SourceRow): Promise<Capture>;
  /** Write Status and Reason only (REQ-022). */
  setStatus(id: string, status: Status, reason: string): Promise<void>;
}

/** What setup needs from the capture source, for one key. */
export interface InboxProvisioner {
  /** Throws SourceAuthRejected. */
  verifyKey(): Promise<void>;
  /** Throws SourceNoAccess when the page isn't shared with the integration. */
  verifyParent(pageId: string): Promise<void>;
  /** True when the stored source inbox is still accessible with this key. */
  inboxAccessible(dataSourceId: string): Promise<boolean>;
  /** Create the source inbox from the template. Throws StatusFormRejected for the status form it can't create. */
  createInbox(parentPageId: string, form: StatusForm): Promise<{ databaseId: string; dataSourceId: string }>;
  /** Add the instructions row; returns its ID. */
  createInstructionsRow(dataSourceId: string, form: StatusForm): Promise<string>;
}

/** Builds a provisioner for a key read at setup time. */
export type ProvisionerFactory = (apiKey: string) => InboxProvisioner;

// --- Local state ------------------------------------------------------------

export interface ConnectorConfig {
  version: 1;
  api_key: string;
  database_id: string;
  data_source_id: string;
  instructions_page_id: string | null;
  status_property: StatusForm;
}

export interface ConfigStore {
  /** Repo-relative path, for messages. */
  readonly path: string;
  /** Throws ConfigUnsafe unless the path is gitignored and outside the agent's read scope (REQ-005). */
  guard(): Promise<void>;
  read(): Promise<ConnectorConfig | null>;
  write(config: ConnectorConfig): Promise<void>;
}

export interface RunEnd {
  counts: Record<string, number>;
  /** How long the run took (REQ-043). */
  pullMs: number;
  exit: number;
}

/** The connector's ledger (DES-007). Writes nothing until the run first changes something. */
export interface PullLedger {
  /** Remember the run; its run-start record is written before the first other record. */
  startRun(run: string): void;
  pulled(id: string, capture: string): Promise<void>;
  item(event: ItemEvent): Promise<void>;
  /** Written only if this run wrote anything else. */
  runEnd(end: RunEnd): Promise<void>;
  isPulled(id: string): boolean;
  /** The capture name recorded for a pulled item. */
  captureOf(id: string): string | null;
  events(id: string): ItemEvent[];
}

// --- Vault ----------------------------------------------------------------

export interface VaultWriter {
  /** Paths the connector writes that aren't gitignored (an empty list means safe). */
  unignoredPaths(): Promise<string[]>;
  /** A free ask filename stem in `00-inbox/` starting with `base`. */
  uniqueAskStem(base: string): Promise<string>;
  /** Create `00-inbox/<stem>.md` exclusively; returns its repo-relative path. */
  writeAsk(stem: string, content: string): Promise<string>;
  /** Append a block to `daily/<date>.md`. */
  appendDaily(date: string, block: string): Promise<void>;
}

// --- Capture core ----------------------------------------------------------

/** Mycelia's capture core, as this channel uses it (#97). A capture is named by its filename. */
export interface CaptureCore {
  /** Save a row as a capture and return its name. The same row again returns the same name. Throws with the reason when it can't. */
  save(row: SourceRow, capture: Capture): Promise<string>;
  /** What became of it, or null when the core doesn't have it any more. */
  stateOf(capture: string): Promise<SavedState | null>;
}

export interface RunLock {
  release(): void;
}

/** Keeps two pull runs apart. */
export interface PullLock {
  /** Throws RunLocked. */
  take(): Promise<RunLock>;
}

// --- Process --------------------------------------------------------------

export interface KeyPrompt {
  /** The API key from a hidden prompt or one line of stdin; never argv or env (REQ-008). */
  read(): Promise<string>;
}

export interface Clock {
  now(): Date;
}

export type Log = (message: string) => void;
