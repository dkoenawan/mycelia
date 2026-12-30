// The ingest session seam (#21 DES-001): open / process / land / drop / close.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FakeProvider } from "../../src/notes/adapters/fake.ts";
import { listCapture, type CaptureItem } from "../../src/ingest/capture.ts";
import { Ledger } from "../../src/ingest/ledger.ts";
import { LockHeld, acquireLock } from "../../src/ingest/lock.ts";
import { EXIT, LEDGER_REL, STATE_DIR } from "../../src/ingest/run.ts";
import { CantStart, openIngestSession } from "../../src/ingest/session.ts";
import { tempVault } from "../helpers/vault.ts";
import { BOOTSTRAP_AREA, placing } from "../helpers/pipeline.ts";

const POST = "Pasted text about designing agentic workflows and planning. ".repeat(15);
const NOW = new Date("2026-10-12T06:00:00Z");

function vault(): ReturnType<typeof tempVault> {
  return tempVault({ "20-areas/career.md": BOOTSTRAP_AREA("career", "Work and career"), "00-inbox/README.md": "readme" });
}

async function item(root: string, name: string): Promise<CaptureItem> {
  const i = (await listCapture(root)).find((x) => x.name === name);
  assert.ok(i, name);
  return i;
}

test("a session only drafts: process writes no note, and land files exactly that draft", async () => {
  const v = vault();
  try {
    v.write("00-inbox/capture/a.md", POST);
    v.write("00-inbox/capture/b.md", `${POST} hand-dropped`);
    const before = readFileSync(path.join(v.root, "00-inbox/capture/b.md"));
    const s = await openIngestSession({ root: v.root, provider: new FakeProvider(placing(["career"])), now: () => NOW, env: {} });
    const a = await item(v.root, "a.md");
    const out = await s.process(a);
    assert.ok(out.kind === "drafted");
    assert.equal(existsSync(path.join(v.root, "30-resources/designing-agentic-workflows.md")), false);
    assert.equal(existsSync(path.join(v.root, "00-inbox/capture/a.md")), true);
    assert.equal((await s.land(a, out.draft)).kind, "ingested");
    assert.deepEqual(await s.close(), { late: [], exit: EXIT.ok });
    assert.deepEqual(readFileSync(path.join(v.root, "00-inbox/capture/b.md")), before);
    assert.equal(existsSync(path.join(v.root, "00-inbox/capture/a.md")), false);
    const events = Ledger.readAll(path.join(v.root, LEDGER_REL)).map((r) => (r.event === "item" ? r.outcome : r.event));
    assert.deepEqual(events, ["run-start", "drafted", "ingested", "run-end"]);
    assert.ok(readFileSync(path.join(v.root, "daily/2026-10-12.md"), "utf8").includes("## Inbox ingestion (06:00 UTC)\n\n- 1 ready for review, 1 ingested, 0 held, 0 failed"));
    assert.equal(existsSync(path.join(v.root, STATE_DIR, "lock")), false);
  } finally { v.done(); }
});

test("a session given an external lock leaves it in place; a second session meanwhile throws LockHeld", async () => {
  const v = vault();
  try {
    const lock = await acquireLock(path.join(v.root, STATE_DIR), NOW);
    await assert.rejects(openIngestSession({ root: v.root, provider: new FakeProvider(placing(["career"])), now: () => NOW, env: {} }), LockHeld);
    const s = await openIngestSession({ root: v.root, provider: new FakeProvider(placing(["career"])), now: () => NOW, env: {}, lock });
    const res = await s.close();
    assert.equal(res.exit, EXIT.ok);
    assert.equal(existsSync(lock.path), true);
    // Nothing processed: no daily block.
    assert.equal(existsSync(path.join(v.root, "daily/2026-10-12.md")), false);
    lock.release();
    assert.equal(existsSync(lock.path), false);
  } finally { v.done(); }
});

test("open throws CantStart before taking the lock when the ingester can't start", async () => {
  const v = tempVault({ "00-inbox/README.md": "readme" });
  try {
    await assert.rejects(openIngestSession({ root: v.root, provider: new FakeProvider(placing([])), now: () => NOW, env: {} }), CantStart);
    assert.equal(existsSync(path.join(v.root, STATE_DIR)), false);
  } finally { v.done(); }
});
