// Folding (#53): the additive check and the frontmatter and Sources handling. All text is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveCopy, buildFold, checkAdditive, setFrontmatterKey, withSources } from "../../src/notes/domain/fold.ts";
import { splitFrontmatter } from "../../src/notes/domain/frontmatter.ts";

const NOTE = [
  "---", "name: bread-crumb", "description: how crumb structure forms", "type: resource", "kind: concept", "created: 2026-09-01", "updated: 2026-09-01",
  "scope: Covers crumb. Leaves out shaping.", "related:", "  - flour-types", "---", "",
  "## What it is", "", "Crumb is the interior of a loaf.", "", "## Limits", "", "- It varies by flour.", "- It varies by oven.", "", "## Sources", "", "- Original capture: [[first-post]]", "",
].join("\n");

test("additive: new lines anywhere keep every old line; the three allowed keys may change", () => {
  const body = NOTE.replace("- It varies by oven.", "- It varies by oven.\n- Wetter dough opens the crumb.");
  const changed = body.replace("updated: 2026-09-01", "updated: 2026-12-01").replace("scope: Covers crumb. Leaves out shaping.", "scope: Covers crumb and hydration.").replace("  - flour-types", "  - flour-types\n  - hydration");
  assert.deepEqual(checkAdditive(NOTE, changed), []);
  assert.deepEqual(checkAdditive(NOTE, NOTE), [], "an unchanged note is additive");
});

test("additive: an altered, removed or moved line is refused", () => {
  const altered = NOTE.replace("Crumb is the interior of a loaf.", "Crumb is the inside of a loaf.");
  assert.match(checkAdditive(NOTE, altered)[0] ?? "", /an existing line was altered, moved or removed: "Crumb is the interior of a loaf\."/);
  const removed = NOTE.replace("- It varies by flour.\n", "");
  assert.equal(checkAdditive(NOTE, removed).length, 1);
  const moved = NOTE.replace("- It varies by flour.\n- It varies by oven.", "- It varies by oven.\n- It varies by flour.");
  assert.equal(checkAdditive(NOTE, moved).length, 1, "order matters");
  const typo = NOTE.replace("loaf.", "loaf,");
  assert.equal(checkAdditive(NOTE, typo).length, 1, "even a one-character edit");
});

test("additive: any other frontmatter change is refused", () => {
  for (const edit of [(t: string) => t.replace("description: how crumb structure forms", "description: crumb"), (t: string) => t.replace("name: bread-crumb", "name: crumb"), (t: string) => t.replace("kind: concept", "kind: reference"), (t: string) => t.replace("created: 2026-09-01", "created: 2026-12-01"), (t: string) => t.replace("---\n\n## What", "extra: yes\n---\n\n## What")]) {
    assert.match(checkAdditive(NOTE, edit(NOTE))[0] ?? "", /frontmatter changed/);
  }
});

test("additive: the checker can't be run on a note without frontmatter", () => {
  assert.match(checkAdditive("no frontmatter", NOTE)[0] ?? "", /no frontmatter/);
  assert.match(checkAdditive(NOTE, "## What it is\n")[0] ?? "", /lost its frontmatter/);
});

test("setFrontmatterKey replaces one key's lines and nothing else, and adds a missing key", () => {
  const y = splitFrontmatter(NOTE).yaml ?? "";
  const r = setFrontmatterKey(y, "related", ["flour-types", "hydration"]);
  assert.ok(r.includes("related:\n  - flour-types\n  - hydration\n"));
  assert.ok(r.includes("scope: Covers crumb. Leaves out shaping.\n"));
  assert.ok(setFrontmatterKey("name: x\n", "scope", "Covers x.").endsWith("scope: Covers x.\n"));
});

const base = { original: NOTE, scope: "", related: [] as string[], runDate: "2026-12-01", urls: [] as string[], sourceLines: ["- Added 2026-12-01 from [[new-post]]"] };
const bodyOf = (t: string): string => splitFrontmatter(t).body;

test("buildFold: frontmatter is built by code, the new lines are sanitised, the capture is added to Sources", () => {
  const body = `${bodyOf(NOTE)}\n## Hydration\n\nWetter dough opens the crumb. See [[career]] and https://evil.example/x <b>now</b>.\n`;
  const r = buildFold({ ...base, body, scope: "Covers crumb and hydration.", related: ["hydration"] });
  assert.ok(r.ok, r.ok ? "" : r.problems.join("; "));
  assert.ok(r.text.includes("updated: 2026-12-01\n") && r.text.includes("scope: Covers crumb and hydration.\n"));
  assert.ok(r.text.includes("related:\n  - flour-types\n  - hydration\n"));
  assert.equal(r.text.includes("[[career]]"), false, "a model-added wikilink is escaped");
  assert.equal(r.text.includes("<b>"), false);
  assert.ok(r.text.includes("`https://evil.example/x`"), "a URL the capture doesn't carry is inert");
  assert.ok(/## Sources\n\n- Original capture: \[\[first-post\]\]\n- Added 2026-12-01 from \[\[new-post\]\]\n/.test(r.text), "the source line goes at the end of Sources");
  assert.deepEqual(checkAdditive(NOTE, r.text), []);
  assert.ok(r.added.some((l) => l.includes("Wetter dough")));
});

test("buildFold: model-written frontmatter in the body, an altered line, or a second Sources heading fail", () => {
  assert.equal(buildFold({ ...base, body: bodyOf(NOTE).replace("interior", "inside") }).ok, false);
  const twice = buildFold({ ...base, body: `${bodyOf(NOTE)}\n## Sources\n\n- fake\n` });
  assert.ok(!twice.ok && twice.problems.some((p) => p.includes('"sources" heading')));
  const related = buildFold({ ...base, body: `${bodyOf(NOTE)}\n## Related\n\n- [[x]]\n` });
  assert.ok(!related.ok);
  const lost = buildFold({ ...base, body: "## What it is\n\nNew.\n" });
  assert.ok(!lost.ok);
});

test("withSources: appends to the section, or adds one", () => {
  assert.equal(withSources("## A\n\nx\n", ["- s"]), "## A\n\nx\n\n## Sources\n\n- s\n");
  assert.equal(withSources("## Sources\n\n- a\n\n## After\n\ny\n", ["- s"]), "## Sources\n\n- a\n- s\n\n## After\n\ny\n");
  assert.equal(withSources("x\n", []), "x\n");
});

test("archiveCopy renames the note and keeps every other line", () => {
  const c = archiveCopy(NOTE, "bread-crumb-2026-12-01");
  assert.ok(c.includes("name: bread-crumb-2026-12-01\n"));
  assert.equal(c.replace("name: bread-crumb-2026-12-01", "name: bread-crumb"), NOTE);
});
