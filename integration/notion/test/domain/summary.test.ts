// Daily-note block (REQ-032).
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSummary } from "../../src/domain/summary.ts";

test("REQ-032: counts per outcome and wikilinks to new asks", () => {
  const block = renderSummary({ time: "06:00", counts: { saved: 2, stopped: 1 }, asks: ["00-inbox/2026-10-12-notion-stopped-x.md"] });
  assert.equal(block, "## Phone capture (06:00 UTC)\n\n- 2 saved, 1 stopped from phone capture\n- Asks: [[2026-10-12-notion-stopped-x]]\n");
});
