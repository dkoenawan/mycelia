// Link rewriting for retire and merge (#54). Found by the stack review (#55).
import { test } from "node:test";
import assert from "node:assert/strict";
import { retarget } from "../../src/migrate/links.ts";

test("retarget leaves `$` sequences in frontmatter as they are", () => {
  const note = "---\ndescription: \"Price list $$ and the $' trick $& $`\"\nrelated: [old-note]\n---\n\nSee [[old-note]].\n";
  assert.equal(retarget(note, "old-note", "new-note"), note.replaceAll("old-note", "new-note"));
});

test("retarget changes links only: not tags or aliases, and not text in code", () => {
  const note = [
    "---", "tags:", "  - old-note", "related:", "  - old-note", "  - other", "aliases:", "  - old-note", "---", "",
    "A link [[old-note|here]] and `[[old-note]]` in code.", "", "```", "[[old-note]]", "```", "", "~~~~", "[[old-note]]", "~~~~", "", "[[folder/old-note#top]]", "",
  ].join("\n");
  const want = note
    .replace("related:\n  - old-note", "related:\n  - new-note")
    .replace("[[old-note|here]]", "[[new-note|here]]")
    .replace("[[folder/old-note#top]]", "[[new-note#top]]");
  assert.equal(retarget(note, "old-note", "new-note"), want);
});
