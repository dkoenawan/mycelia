// #122: the draft is read again just before it is written over or moved, so an
// edit made while the command was checking is not lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveDraft, signOff, type DraftBody } from "../../src/goals/application/use-cases.ts";
import { draftCode } from "../../src/goals/domain/view.ts";
import type { IgnoreProbe } from "../../src/goals/application/ports.ts";
import { FixedClock, MemoryVault, StaticAreas } from "./fakes.ts";
import { noteText } from "./fixtures.ts";

const DRAFT = "00-inbox/2027-goals.md";
const TEXT = noteText({ main: [{ centre: "Grow vegetables" }] });
const EDITED = `${TEXT}\nA line added by hand.\n`;
const body: DraftBody = { mainGoals: [{ centre: "Grow herbs", pillars: [] }], secondaryGoals: [] };

/** The operator saves an edit while the command asks git about the paths. */
function editedMeanwhile(vault: MemoryVault): IgnoreProbe {
  return { unignored: () => { vault.files.set(DRAFT, EDITED); return Promise.resolve([]); } };
}

for (const [name, run] of Object.entries({
  "saveDraft over a code": (vault: MemoryVault) => saveDraft(2027, body, { vault, probe: editedMeanwhile(vault), clock: new FixedClock("2026-12-20"), areas: new StaticAreas([]) }, draftCode(TEXT)),
  "signOff of a code": (vault: MemoryVault) => signOff(2027, { vault, probe: editedMeanwhile(vault), clock: new FixedClock("2026-12-20"), areas: new StaticAreas([]) }, draftCode(TEXT)),
})) {
  test(`${name} refuses when the draft is edited while it checks, and writes nothing`, async () => {
    const vault = new MemoryVault({ [DRAFT]: TEXT });
    const r = await run(vault);
    assert.equal(!r.ok && r.kind, "changed");
    assert.deepEqual(vault.ops, []);
    assert.equal(vault.files.get(DRAFT), EDITED);
  });
}

test("saveDraft over none refuses when a draft appears while it checks", async () => {
  const vault = new MemoryVault();
  const r = await saveDraft(2027, body, { vault, probe: editedMeanwhile(vault), clock: new FixedClock("2026-12-20") }, "none");
  assert.equal(!r.ok && r.kind, "changed");
  assert.equal(vault.files.get(DRAFT), EDITED);
});
