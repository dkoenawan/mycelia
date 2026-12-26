// Pull and preflight use cases (DES-009, #97) against in-memory fakes of every port.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXIT, pullInbox, type PullDeps } from "../../src/application/pull-inbox.ts";
import { preflight } from "../../src/application/preflight.ts";
import { SourceNoAccess, type ConnectorConfig } from "../../src/application/ports.ts";
import { SAVED_REASON, STOPPED_REASON } from "../../src/domain/lifecycle.ts";
import { FakeCore, FakeLock, MemoryConfig, MemoryPullLedger, MemorySourceInbox, MemoryVault, StepClock, logSink } from "../fakes/ports.ts";

const CFG: ConnectorConfig = { version: 1, api_key: "secret_TESTKEY0000", database_id: "db-1", data_source_id: "ds-1", instructions_page_id: null, status_property: "select" };

interface World {
  inbox: MemorySourceInbox;
  vault: MemoryVault;
  core: FakeCore;
  lock: FakeLock;
  ledger: MemoryPullLedger;
  config: MemoryConfig;
  out: ReturnType<typeof logSink>;
  deps: PullDeps;
  run: () => Promise<number>;
}

function world(): World {
  const inbox = new MemorySourceInbox();
  const vault = new MemoryVault();
  const core = new FakeCore();
  const lock = new FakeLock();
  const ledger = new MemoryPullLedger();
  const config = new MemoryConfig();
  config.value = { ...CFG };
  const out = logSink();
  const deps: PullDeps = { config, connect: () => inbox, core, lock, vault, ledger, clock: new StepClock(), log: out.log };
  return { inbox, vault, core, lock, ledger, config, out, deps, run: () => pullInbox(deps) };
}

const items = (w: World): [string, string][] => w.ledger.records().flatMap((r) => (r.event === "item" ? [[r.id, r.outcome] as [string, string]] : []));

test("happy path: new rows are saved to the core, recorded and summarised; nothing is Ingested before it lands", async () => {
  const w = world();
  const a = w.inbox.add("Agentic workflows");
  const b = w.inbox.add("Interview prep");
  assert.equal(await w.run(), EXIT.ok, w.out.lines.join("\n"));
  assert.deepEqual([a.status, a.reason, b.status], ["New", SAVED_REASON, "New"]);
  assert.deepEqual([...w.core.saved.values()].map((s) => s.row), [a.id, b.id]);
  assert.deepEqual(items(w), [[a.id, "saved"], [b.id, "saved"]]);
  assert.equal(w.vault.daily[0]?.block, "## Phone capture (06:00 UTC)\n\n- 2 saved from phone capture\n");
  assert.equal(w.lock.locked, false);
  assert.deepEqual(w.ledger.records().map((r) => r.event), ["run-start", "pulled", "item", "pulled", "item", "run-end"]);
});

test("what became of a saved row is written back: landed, dropped, stuck, and stuck then landed (REQ-015, REQ-016, REQ-020)", async () => {
  const w = world();
  const [landed, dropped, stuck] = [w.inbox.add("Landed"), w.inbox.add("Dropped"), w.inbox.add("Stuck")];
  await w.run();
  w.core.states.set(`notion-${landed.id}.md`, { state: "landed" });
  w.core.states.set(`notion-${dropped.id}.md`, { state: "dropped", reason: "known already" });
  w.core.states.set(`notion-${stuck.id}.md`, { state: "stuck", reason: "the capture is empty", ask: "00-inbox/2026-10-12-ingest-x.md" });
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual([landed, dropped, stuck].map((r) => [r.status, r.reason]), [["Ingested", ""], ["Ingested", "dropped in review: known already"], ["Failed", "held: the capture is empty; see ask 2026-10-12-ingest-x.md"]]);
  assert.equal(w.vault.asks.size, 0);
  assert.equal(w.vault.daily.length, 1); // writing back isn't a new capture
  w.core.states.set(`notion-${stuck.id}.md`, { state: "landed" });
  await w.run();
  assert.deepEqual([stuck.status, stuck.reason], ["Ingested", ""]);
});

test("REQ-021/035: a second run right after changes nothing, and later edits in Notion are ignored", async () => {
  const w = world();
  const a = w.inbox.add("Monday");
  await w.run();
  a.capture = { ...a.capture, body: "edited" };
  const [records, writes] = [w.ledger.records().length, w.inbox.statusWrites.length];
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual([w.core.saves, w.ledger.records().length, w.inbox.statusWrites.length], [1, records, writes]);
});

test("REQ-003: the instructions row is never pulled or changed", async () => {
  const w = world();
  const ins = w.inbox.add("How to capture (read me)");
  w.config.value = { ...CFG, instructions_page_id: ins.id };
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual([ins.status, w.inbox.statusWrites.length, w.ledger.records().length, w.core.saved.size], ["New", 0, 0, 0]);
});

test("REQ-010: 12 eligible rows, the 10 oldest saved oldest first", async () => {
  const w = world();
  const rows = Array.from({ length: 12 }, (_, i) => w.inbox.add(`Item ${String(i + 1)}`));
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual(items(w).map(([id]) => id), rows.slice(0, 10).map((r) => r.id));
  assert.deepEqual(rows.slice(10).map((r) => r.reason), ["", ""]);
});

test("REQ-017/033: a row that can't be read is Failed with the reason, the rest go on, and it is retried next run", async () => {
  const w = world();
  const rows = [w.inbox.add("One"), w.inbox.add("Two"), w.inbox.add("Three")];
  const bad = rows[1];
  assert.ok(bad);
  w.inbox.failingReads.add(bad.id);
  assert.equal(await w.run(), EXIT.itemFailed);
  assert.deepEqual(rows.map((r) => r.status), ["New", "Failed", "New"]);
  assert.match(bad.reason, /validation_error/);
  w.inbox.failingReads.clear();
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual([bad.status, bad.reason], ["New", SAVED_REASON]);
});

test("a capture that can't be saved is a pull failure too", async () => {
  const w = world();
  const r = w.inbox.add("Disk");
  w.core.failing.add(r.id);
  assert.equal(await w.run(), EXIT.itemFailed);
  assert.deepEqual([r.status, r.reason], ["Failed", "couldn't save the capture: EIO: i/o error"]);
  w.core.failing.clear();
  assert.equal(await w.run(), EXIT.ok);
  assert.equal(r.reason, SAVED_REASON);
});

test("REQ-018/019: three pull failures raise one ask and stop; set back to New, it's saved", async () => {
  const w = world();
  const n = w.inbox.add("Notes");
  w.inbox.failingReads.add(n.id);
  for (let i = 0; i < 3; i++) assert.equal(await w.run(), EXIT.itemFailed);
  assert.equal(w.vault.asks.size, 1);
  const [askRel, ask] = [...w.vault.asks.entries()][0] ?? [];
  assert.equal(askRel, "00-inbox/2026-10-12-notion-stopped-notes.md");
  assert.ok(ask?.includes("Notes") && ask.includes("set its Status to New to retry") && ask.includes("validation_error"));
  assert.equal(n.reason, STOPPED_REASON);
  const before = w.ledger.records().length;
  assert.equal(await w.run(), EXIT.ok); // fourth run: stopped, not retried
  assert.equal(w.ledger.records().length, before);
  w.inbox.failingReads.clear();
  n.status = "New";
  assert.equal(await w.run(), EXIT.ok);
  assert.equal(n.reason, SAVED_REASON);
  assert.deepEqual(items(w).slice(-2).map(([, o]) => o), ["resumed", "saved"]);
});

test("REQ-013: killed after saving and before recording it, the next run doesn't duplicate it", async () => {
  const w = world();
  const a = w.inbox.add("Agentic workflows");
  await w.core.save(a, a.capture);
  assert.equal(await w.run(), EXIT.ok);
  assert.equal(w.core.saved.size, 1);
  assert.deepEqual(items(w), [[a.id, "saved"]]);
});

test("REQ-029: Notion unreachable after the first item: exit 4, first kept, the rest untouched", async () => {
  const w = world();
  const rows = [w.inbox.add("One"), w.inbox.add("Two"), w.inbox.add("Three")];
  w.inbox.callsBeforeOutage = 3; // query, read one, set its status
  assert.equal(await w.run(), EXIT.abort);
  assert.deepEqual(rows.map((r) => r.reason), [SAVED_REASON, "", ""]);
  assert.deepEqual(items(w), [[rows[0]?.id, "saved"]]);
  assert.match(w.out.lines.join("\n"), /ECONNRESET/);
  assert.equal(w.lock.locked, false);
});

test("REQ-030: while another pull runs, exit 3 and nothing changes", async () => {
  const w = world();
  w.inbox.add("x");
  await w.lock.take();
  assert.equal(await w.run(), EXIT.locked);
  assert.match(w.out.lines.join("\n"), /in progress/);
  assert.deepEqual([w.ledger.records().length, w.inbox.statusWrites.length, w.core.saved.size], [0, 0, 0]);
});

test("REQ-034: nothing eligible and nothing to write back: exit 0, no writes", async () => {
  const w = world();
  w.inbox.add("Done", { status: "Ingested" });
  assert.equal(await w.run(), EXIT.ok);
  assert.deepEqual([w.ledger.records().length, w.inbox.statusWrites.length, w.vault.daily.length], [0, 0, 0]);
});

test("REQ-028: no config means exit 2 naming setup, and nothing changed", async () => {
  const w = world();
  w.config.value = null;
  w.inbox.add("x");
  assert.equal(await w.run(), EXIT.cantStart);
  assert.match(w.out.lines.join("\n"), /task notion:setup/);
  assert.deepEqual([w.ledger.records().length, w.inbox.statusWrites.length, w.core.saved.size, w.lock.locked], [0, 0, 0, false]);
});

test("REQ-028/036: a lost inbox or unignored paths can't start", async () => {
  for (const setup of [
    (w: World): void => { w.inbox.checkError = new SourceNoAccess("Could not find data source"); },
    (w: World): void => { w.vault.unignored = ["00-inbox/capture/probe.md"]; },
  ]) {
    const w = world();
    w.inbox.add("x");
    setup(w);
    assert.equal(await w.run(), EXIT.cantStart);
    assert.equal(await preflight(w.deps), 2);
    assert.deepEqual([w.ledger.records().length, w.inbox.statusWrites.length], [0, 0]);
  }
  const w = world();
  w.inbox.checkError = new SourceNoAccess("Could not find data source");
  await preflight(w.deps);
  assert.match(w.out.lines.join("\n"), /source inbox \(database db-1\)/);
  assert.equal(await preflight(world().deps), 0);
});
