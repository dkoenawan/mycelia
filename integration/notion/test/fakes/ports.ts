// In-memory fakes of the application ports (D8 test layout).
import { JsonlPullLedger } from "../../src/adapters/ledger/jsonl-ledger.ts";
import { bodyWithOmissions, type Capture, type SavedState, type SourceRow, type Status } from "../../src/domain/capture.ts";
import {
  ConfigUnsafe, RunLocked, SourceItemError, SourceUnavailable,
  type CaptureCore, type Clock, type ConfigStore, type ConnectorConfig, type KeyPrompt, type PullLock, type RunLock, type SourceInbox, type VaultWriter,
} from "../../src/application/ports.ts";

export class MemoryConfig implements ConfigStore {
  readonly path = "control/notion.local.yaml";
  value: ConnectorConfig | null = null;
  safe = true;
  writes = 0;

  guard(): Promise<void> {
    return this.safe ? Promise.resolve() : Promise.reject(new ConfigUnsafe(`${this.path} isn't gitignored. Nothing was written.`));
  }

  read(): Promise<ConnectorConfig | null> {
    return Promise.resolve(this.value ? { ...this.value } : null);
  }

  async write(config: ConnectorConfig): Promise<void> {
    await this.guard();
    this.writes++;
    this.value = { ...config };
  }
}

export class StaticPrompt implements KeyPrompt {
  calls = 0;
  private readonly key: string;

  constructor(key: string) {
    this.key = key;
  }

  read(): Promise<string> {
    this.calls++;
    return Promise.resolve(this.key);
  }
}

export function logSink(): { log: (m: string) => void; lines: string[] } {
  const lines: string[] = [];
  return { log: (m) => { lines.push(m); }, lines };
}

// --- Pull-run fakes -----------------------------------------------------------


/** The connector's ledger logic, kept in memory. */
export class MemoryPullLedger extends JsonlPullLedger {
  constructor() {
    super("/nonexistent/notion-pull/ledger.jsonl");
  }

  protected override persist(): Promise<void> {
    return Promise.resolve();
  }
}

export interface MemRow extends SourceRow {
  reason: string;
  capture: Capture;
}

export class MemorySourceInbox implements SourceInbox {
  readonly rows: MemRow[] = [];
  readonly statusWrites: { id: string; status: Status; reason: string }[] = [];
  /** Row IDs whose read fails as a pull failure. */
  readonly failingReads = new Set<string>();
  /** Calls left before the source becomes unreachable (Infinity: never). */
  callsBeforeOutage = Infinity;
  checkError: Error | null = null;
  private minute = 0;

  add(title: string, extra: Partial<MemRow> = {}): MemRow {
    this.minute++;
    const row: MemRow = {
      id: `row-${String(this.rows.length + 1).padStart(2, "0")}`, title, status: "New", reason: "",
      createdTime: `2026-10-11T08:${String(this.minute).padStart(2, "0")}:00.000Z`,
      capture: { title, body: `${title} body text about designing agentic workflows.`, url: null, hint: null, omitted: {} },
      ...extra,
    };
    this.rows.push(row);
    return row;
  }

  private tick(): void {
    if (this.callsBeforeOutage <= 0) throw new SourceUnavailable("can't reach Notion (ECONNRESET)");
    this.callsBeforeOutage--;
  }

  check(): Promise<void> {
    return this.checkError ? Promise.reject(this.checkError) : Promise.resolve();
  }

  rowsNotIngested(): Promise<SourceRow[]> {
    this.tick();
    return Promise.resolve(this.rows.filter((r) => r.status !== "Ingested").map(({ id, title, status, reason, createdTime }) => ({ id, title, status, reason, createdTime })));
  }

  read(row: SourceRow): Promise<Capture> {
    this.tick();
    if (this.failingReads.has(row.id)) return Promise.reject(new SourceItemError("couldn't read the row: bad block (validation_error)"));
    const r = this.rows.find((x) => x.id === row.id);
    return r ? Promise.resolve(r.capture) : Promise.reject(new SourceItemError("no such row"));
  }

  setStatus(id: string, status: Status, reason: string): Promise<void> {
    this.tick();
    const r = this.rows.find((x) => x.id === id);
    if (r) {
      r.status = status;
      r.reason = reason;
    }
    this.statusWrites.push({ id, status, reason });
    return Promise.resolve();
  }
}

export class MemoryVault implements VaultWriter {
  readonly asks = new Map<string, string>();
  readonly daily: { date: string; block: string }[] = [];
  unignored: string[] = [];

  unignoredPaths(): Promise<string[]> {
    return Promise.resolve(this.unignored);
  }

  uniqueAskStem(base: string): Promise<string> {
    let stem = base;
    for (let i = 2; this.asks.has(`00-inbox/${stem}.md`); i++) stem = `${base}-${String(i)}`;
    return Promise.resolve(stem);
  }

  writeAsk(stem: string, content: string): Promise<string> {
    const rel = `00-inbox/${stem}.md`;
    this.asks.set(rel, content);
    return Promise.resolve(rel);
  }

  appendDaily(date: string, block: string): Promise<void> {
    this.daily.push({ date, block });
    return Promise.resolve();
  }
}

/** The capture core behind the port: remembers what was saved, and what the test says became of it. */
export class FakeCore implements CaptureCore {
  readonly saved = new Map<string, { row: string; body: string; hint: string | null }>();
  readonly states = new Map<string, SavedState | null>();
  /** Row IDs whose save fails. */
  readonly failing = new Set<string>();
  saves = 0;

  save(row: SourceRow, c: Capture): Promise<string> {
    if (this.failing.has(row.id)) return Promise.reject(new Error("EIO: i/o error"));
    this.saves++;
    const name = `notion-${row.id}.md`;
    if (!this.saved.has(name)) this.saved.set(name, { row: row.id, body: bodyWithOmissions(c), hint: c.hint });
    return Promise.resolve(name);
  }

  stateOf(capture: string): Promise<SavedState | null> {
    const s = this.states.get(capture);
    return Promise.resolve(s === undefined ? (this.saved.has(capture) ? { state: "open" } : null) : s);
  }
}

export class FakeLock implements PullLock {
  locked = false;

  take(): Promise<RunLock> {
    if (this.locked) return Promise.reject(new RunLocked("a run is already in progress"));
    this.locked = true;
    return Promise.resolve({ release: () => { this.locked = false; } });
  }
}

export class StepClock implements Clock {
  t: number;
  step: number;

  constructor(start = Date.parse("2026-10-12T06:00:00Z"), step = 0) {
    this.t = start;
    this.step = step;
  }

  now(): Date {
    const d = new Date(this.t);
    this.t += this.step;
    return d;
  }
}
