// A long run keeps its lock (#55): found by the stack review, a migration can outlast the lock's maximum age.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireLock, LOCK_MAX_AGE_MS } from "../../src/notes/adapters/lock.ts";
import { LockHeld } from "../../src/notes/application/ports.ts";

test("a refreshed lock stays held past the maximum age, and is still released by its owner", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mycelia-lock-"));
  try {
    const t0 = new Date("2026-10-01T00:00:00Z");
    const at = (n: number): Date => new Date(t0.getTime() + n);
    const lock = await acquireLock(dir, t0);
    lock.refresh(at(LOCK_MAX_AGE_MS - 1000));
    await assert.rejects(acquireLock(dir, at(LOCK_MAX_AGE_MS + 1000)), LockHeld);
    lock.release();
    assert.ok(!existsSync(path.join(dir, "lock")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
