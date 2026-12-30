// The capture itself (#95): identity, rendering, revising. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { captureId, refusal, renderCapture, reviseCapture, sameCapture, slugify, targetSlug, titleOf, type NewCapture } from "../../src/capture/domain/capture.ts";
import { renderWaitingNote } from "../../src/capture/domain/waiting-note.ts";
import { extractUrls, isThin, keptUrls } from "../../src/notes/domain/source-text.ts";

const base: NewCapture = { channel: "claude-project", sourceId: null, title: "Putting drill", body: "Three balls, one gate.", links: [], areaOrProject: "Recreation", capturedAt: "2026-10-12T06:00:00Z" };

test("the same content is the same capture, whenever it is saved; other content isn't", () => {
  assert.equal(captureId(base), captureId({ ...base, capturedAt: "2027-01-01T00:00:00Z" }));
  assert.notEqual(captureId(base), captureId({ ...base, body: "Other." }));
  assert.match(captureId(base), /^claude-project-putting-drill-[0-9a-f]{12}$/);
});

test("a channel's own ID decides, even when the title changed, and the whole ID counts", () => {
  const id = (tail: string): string => ["1e2f3a4b", "5c6d", "8000", "9000", tail.padStart(12, "0")].join("-");
  const a = { ...base, channel: "notion", sourceId: id("a") };
  assert.equal(captureId({ ...a, title: "" }), `notion-capture-${id("a").replace(/-/g, "")}`);
  assert.ok(sameCapture(captureId(a), { ...a, title: "Renamed", body: "Edited" }));
  assert.ok(!sameCapture(captureId(a), { ...a, sourceId: id("b") }));
});

test("rendered: identity in frontmatter, then title, text, links and the area", () => {
  const c = { ...base, sourceId: "x-1", links: [{ url: "https://example.com/a", open: true }, { url: "https://example.com/reel", open: false }] };
  assert.equal(renderCapture(c, "recreation"), '---\nsource: claude-project\nsource_id: "x-1"\ncaptured: "2026-10-12T06:00:00Z"\nkeep_links: ["https://example.com/reel"]\n---\n\n# Putting drill\n\nThree balls, one gate.\n\nURL: https://example.com/a\n\nURL: https://example.com/reel\n\nArea or project: [[recreation]]\n');
  assert.ok(!renderCapture(c, null).includes("[["));
});

test("short IDs of different channels never match each other", () => {
  const a = { ...base, channel: "claude", sourceId: "78" };
  assert.ok(sameCapture(captureId(a), { ...a, title: "Renamed" }));
  assert.ok(!sameCapture(captureId({ ...a, channel: "claude-project" }), a));
});

test("an address with brackets is kept whole", () => {
  const c = { ...base, links: [{ url: "https://example.org/wiki/Fold_(cooking)", open: true }] };
  assert.equal(refusal(c), null);
  assert.deepEqual(extractUrls(renderCapture(c, null)), ["https://example.org/wiki/Fold_%28cooking%29"]);
});

test("a link marked keep isn't opened, and still counts as a source", () => {
  const kept = renderCapture({ ...base, links: [{ url: "https://example.com/reel", open: false }] }, null);
  assert.deepEqual([isThin(kept), keptUrls(kept), extractUrls(kept)], [false, ["https://example.com/reel"], ["https://example.com/reel"]]);
  assert.equal(isThin(renderCapture({ ...base, links: [{ url: "https://example.com/reel", open: true }] }, null)), true);
});

test("revising replaces the text and links and keeps where and when it was captured", () => {
  const before = renderCapture({ ...base, links: [{ url: "https://example.com/reel", open: false }] }, "recreation");
  const after = reviseCapture(before, { title: "Putting", body: "It is about putting.", links: [], areaOrProject: null }, null);
  assert.equal(after, '---\nsource: claude-project\ncaptured: "2026-10-12T06:00:00Z"\n---\n\n# Putting\n\nIt is about putting.\n');
  assert.equal(reviseCapture("hand-dropped text\n", { title: "T", body: "b", links: [], areaOrProject: null }, null), "# T\n\nb\n");
});

test("refused: nothing to save, a bad address, a bad channel or ID", () => {
  assert.equal(refusal(base), null);
  assert.equal(refusal({ ...base, body: " " }), null, "a title alone is something, as on a phone");
  assert.match(refusal({ ...base, title: " ", body: " " }) ?? "", /nothing to save/);
  assert.match(refusal({ ...base, links: [{ url: "file:///etc/passwd", open: true }] }) ?? "", /not a web address/);
  assert.match(refusal({ ...base, channel: "../x" }) ?? "", /channel/);
  assert.match(refusal({ ...base, sourceId: "--" }) ?? "", /ID/);
});

test("slugs and titles", () => {
  assert.equal(slugify("Café déjà vu"), "cafe-deja-vu");
  assert.deepEqual([targetSlug("Career"), targetSlug("not a slug!"), targetSlug(null)], ["career", null, null]);
  assert.deepEqual([titleOf("---\na: 1\n---\n\n# The title\n", "x"), titleOf("no heading", "x")], ["The title", "x"]);
});

test("the inbox note lists what is waiting, and there is none when nothing is", () => {
  assert.equal(renderWaitingNote([], "2026-10-12"), null);
  const n = renderWaitingNote([{ id: "a-1", title: "One [[x]]" }], "2026-10-13", "2026-10-12") ?? "";
  assert.ok(n.includes("created: 2026-10-12\nupdated: 2026-10-13\ncapture_review: true"));
  assert.ok(n.includes("- One   x ([[a-1]])") || n.includes("- One  x ([[a-1]])") || n.includes("- One x ([[a-1]])"), n);
});
