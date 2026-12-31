// `mycelia know check`: each rule has a failing and a passing fixture (#50).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkIndex, similarity, words } from "../../src/notes/domain/check.ts";
import { buildNames, readIndex } from "../../src/notes/adapters/vault-files.ts";
import { note, tempVault } from "../helpers/vault.ts";
import { hub, know, resource, SECTIONS } from "../helpers/know.ts";

/** The check findings for a vault holding `files`, as `code:path` strings. */
function allFindings(files: Record<string, string>): string[] {
  const v = tempVault(files);
  try {
    const vault = buildNames(v.root);
    return checkIndex(readIndex(v.root), { resolves: (t) => vault.resolves(t) }).map((f) => `${f.code}:${f.path}`);
  } finally { v.done(); }
}
/** The same without `no-parent`, for the rules that have nothing to do with parents: their notes name none. */
const findings = (files: Record<string, string>): string[] => allFindings(files).filter((f) => !f.startsWith("no-parent:"));
const R = "30-resources";

test("a clean branch has no findings", () => {
  assert.deepEqual(allFindings({
    "20-areas/cooking.md": note("cooking", "Food at home"),
    [`${R}/baking/baking.md`]: hub("baking", "- [[bread-crumb]]", undefined, "cooking"),
    [`${R}/baking/bread-crumb.md`]: resource("bread-crumb", { parent: "baking", desc: "how crumb structure forms in loaves" }),
    [`${R}/baking/oven-spring.md`]: resource("oven-spring", { parent: "baking", desc: "steam and the first minutes in the oven", related: ["bread-crumb"] }),
  }), []);
});

test("frontmatter: missing, broken, missing fields, name mismatch, unknown type", () => {
  const out = findings({
    [`${R}/a/none.md`]: "# no frontmatter\n",
    [`${R}/a/broken.md`]: "---\nname: [oops\n---\nbody",
    [`${R}/a/partial.md`]: "---\nname: partial\nscope: x\n---\n",
    [`${R}/a/wrong-name.md`]: resource("other-name"),
    [`${R}/a/odd-type.md`]: resource("odd-type", { type: "gadget" }),
  });
  for (const p of ["none", "broken", "partial", "wrong-name", "odd-type"]) assert.ok(out.includes(`frontmatter:${R}/a/${p}.md`), p);
});

test("scope: a note without one fails, one with it passes", () => {
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { scope: null }) }), [`scope:${R}/a/x.md`]);
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x") }), []);
});

test("sections: a resource note missing a required section fails; hubs need markers and sections", () => {
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { sections: SECTIONS.filter((x) => x !== "How it works") }) }), [`sections:${R}/a/x.md`]);
  assert.deepEqual(findings({ [`${R}/a/a.md`]: hub("a").replace("## Known gaps", "## Other").replace("<!-- know:children:end -->", "") }), [`sections:${R}/a/a.md`, `sections:${R}/a/a.md`].slice(0, 2));
  assert.deepEqual(findings({ [`${R}/a/a.md`]: hub("a") }), []);
});
test("types: each type has its own required sections (#73)", () => {
  const f = (kind: string, ...sections: string[]): string[] => findings({ [`${R}/a/x.md`]: resource("x", { kind, sections: [...sections, "Sources"] }) });
  const bad = [`sections:${R}/a/x.md`];
  assert.deepEqual(f("tutorial", "What you will learn", "Steps"), []);
  assert.deepEqual(f("tutorial", "Steps"), bad);
  assert.deepEqual(f("how-to", "Goal", "Steps"), []);
  assert.deepEqual(f("how-to", "Goal", "Steps", "Before you start", "Variations", "If it goes wrong", "Related"), []);
  assert.deepEqual(f("how-to", "Goal"), bad);
  assert.deepEqual(f("reference", "Facts"), []);
  assert.deepEqual(f("reference", "Examples"), bad);
  assert.deepEqual(f("explanation", "What it is", "How it works"), []);
  assert.deepEqual(f("explanation", "What it is"), bad);
});

test("types: a note carrying another type's section, or one of no type, fails (#73)", () => {
  const f = (kind: string, ...sections: string[]): string[] => findings({ [`${R}/a/x.md`]: resource("x", { kind, sections: [...sections, "Sources"] }) });
  const bad = [`sections:${R}/a/x.md`];
  assert.deepEqual(f("how-to", "Goal", "Steps", "How it works"), bad);
  assert.deepEqual(f("explanation", "What it is", "How it works", "Steps"), bad);
  assert.deepEqual(f("reference", "Facts", "Why it matters"), bad);
  assert.deepEqual(f("explanation", "What it is", "How it works", "Worked example"), bad);
  // A sub-heading inside a section is part of that section, not a section of its own.
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { extra: "\n### A closer look\n\nMore.\n" }) }), []);
});

test("types: a missing or unknown kind is one frontmatter problem, with no section findings on top (#73)", () => {
  for (const kind of [null, "concept", "essay"]) assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { kind, sections: ["Anything", "Sources"] }) }), [`frontmatter:${R}/a/x.md`], String(kind));
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { kind: null, type: "feedback" }) }), [], "a correction has no type");
});

test("types: an explanation and a how-to on one subject don't overlap; two of one type do (#73)", () => {
  const d = "steam and hydration in sourdough oven spring";
  const howTo = resource("two", { desc: d, scope: d, kind: "how-to", sections: ["Goal", "Steps", "Sources"] });
  assert.deepEqual(findings({ [`${R}/a/one.md`]: resource("one", { desc: d, scope: d }), [`${R}/a/two.md`]: howTo }), []);
  const old = resource("one", { desc: d, scope: d, kind: "concept" });
  assert.deepEqual(findings({ [`${R}/a/one.md`]: old, [`${R}/a/two.md`]: howTo }), [`frontmatter:${R}/a/one.md`], "an old concept note is an explanation");
});

test("size: a long single-topic note passes; there is no token budget (#66)", () => {
  const big = resource("big", { extra: `${"A long, single-topic paragraph that keeps going. ".repeat(1000)}\n` });
  assert.ok(big.length > 48_000);
  assert.deepEqual(findings({ [`${R}/a/big.md`]: big }), []);
});

test("links and related: unresolved fail, resolved pass; aliases resolve", () => {
  assert.deepEqual(findings({
    [`${R}/a/x.md`]: resource("x", { extra: "See [[ghost]] and [[y]] and [[why-y]] and `[[code]]`.\n", related: ["nowhere"] }),
    [`${R}/a/y.md`]: resource("y").replace("type: resource", "type: resource\naliases: [why-y]"),
  }), [`link:${R}/a/x.md`, `related:${R}/a/x.md`]);
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x", { related: ["[[y]]"] }), [`${R}/a/y.md`]: resource("y") }), [`related:${R}/a/x.md`]);
});

test("cross-branch: a wikilink into another L1 fails, within the L1 or to an area passes, related: is the way across", () => {
  const files = {
    [`${R}/a/x.md`]: resource("x", { extra: "[[y]] [[z]] [[health]]\n" }),
    [`${R}/a/z.md`]: resource("z"),
    [`${R}/b/y.md`]: resource("y"),
    "20-areas/health.md": "---\nname: health\n---\n",
  };
  assert.deepEqual(findings(files), [`cross-branch:${R}/a/x.md`]);
  assert.deepEqual(findings({ ...files, [`${R}/a/x.md`]: resource("x", { extra: "[[z]] [[health]]\n", related: ["y"] }) }), []);
});

test("duplicate slugs: two notes with one stem fail, distinct stems pass", () => {
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x"), [`${R}/b/x.md`]: resource("x", { desc: "other words entirely" }) }), [`duplicate:${R}/a/x.md`]);
  assert.deepEqual(findings({ [`${R}/a/x.md`]: resource("x"), "20-areas/x.md": "---\nname: x\n---\n" }), [`duplicate:${R}/a/x.md`]);
});

test("overlap: near-identical description and scope fails, distinct topics pass; threshold is Jaccard 0.5", () => {
  const d = "steam and hydration in sourdough oven spring";
  const out = findings({ [`${R}/a/one.md`]: resource("one", { desc: d, scope: d }), [`${R}/a/two.md`]: resource("two", { desc: d, scope: d }) });
  assert.deepEqual(out, [`overlap:${R}/a/one.md`]);
  assert.deepEqual(findings({ [`${R}/a/one.md`]: resource("one", { desc: d, scope: d }), [`${R}/a/two.md`]: resource("two", { desc: "knife angles for sharpening steel", scope: "honing only" }) }), []);
  assert.equal(similarity(new Set(["a", "b"]), new Set(["b", "c"])), 1 / 3);
  assert.equal(similarity(new Set(), new Set(["a"])), 0);
  assert.ok(words({ slug: "wild-yeast", fm: { description: "The wild yeast", scope: "x" } } as never).has("yeast"));
  // What a scope leaves out, and who owns it, isn't a claim to cover it (#66).
  const w = words({ slug: "bun-toasting", fm: { description: "Toasting buns", scope: "Covers toasting. Leaves out glazes and butter (see [[bun-finishing]])." } } as never);
  assert.ok(w.has("toasting") && !w.has("glazes") && !w.has("finishing"));
});

test("depth: an L3 folder fails, L2 passes", () => {
  assert.deepEqual(findings({ [`${R}/a/b/x.md`]: resource("x") }), []);
  assert.deepEqual(findings({ [`${R}/a/b/c/x.md`]: resource("x") }), [`depth:${R}/a/b/c`]);
});

test("crowded: an L2 with 21 notes fails, 20 passes (hubs aren't counted)", () => {
  const mk = (n: number): Record<string, string> => Object.fromEntries(Array.from({ length: n }, (_, i) => {
    const name = `note-${String.fromCharCode(97 + i)}`;
    return [`${R}/a/b/${name}.md`, resource(name, { desc: `${String.fromCharCode(97 + i).repeat(5)} alpha${i} beta${i} gamma${i}`, scope: `delta${i} epsilon${i} zeta${i}` })];
  }));
  assert.deepEqual(findings({ ...mk(20), [`${R}/a/b/b.md`]: hub("b") }), []);
  assert.deepEqual(findings(mk(21)), [`crowded:${R}/a/b`]);
});

test("unfiled: a note in the resources root fails, the README and attachments/ don't count", () => {
  assert.deepEqual(findings({ [`${R}/loose.md`]: resource("loose") }), [`unfiled:${R}/loose.md`]);
  assert.deepEqual(findings({ [`${R}/README.md`]: "# readme", [`${R}/attachments/pic.png`]: "x", [`${R}/attachments/notes.md`]: "no frontmatter" }), []);
});

test("a vault with a note at every level gives the documented results, and the CLI exits 1", async () => {
  const v = tempVault({
    [`${R}/README.md`]: "# resources",
    [`${R}/root-note.md`]: resource("root-note"),
    [`${R}/baking/baking.md`]: hub("baking"),
    [`${R}/baking/l1-note.md`]: resource("l1-note", { desc: "rye starter feeding schedule" }),
    [`${R}/baking/bread/bread.md`]: hub("bread"),
    [`${R}/baking/bread/l2-note.md`]: resource("l2-note", { desc: "crust colour from maillard browning" }),
    [`${R}/baking/bread/deep/too-deep.md`]: resource("too-deep", { desc: "knife angles for sharpening" }),
    [`${R}/attachments/pic.png`]: "x",
  });
  try {
    const r = await know(v.root, "check");
    assert.equal(r.code, 1);
    assert.deepEqual(r.lines.slice(0, -1).map((l) => l.split(": ").slice(0, 2).join(": ")), [
      `${R}/baking/baking.md: no-parent`, `${R}/baking/bread/bread.md: no-parent`, `${R}/baking/bread/deep: depth`, `${R}/baking/bread/deep/too-deep.md: no-parent`,
      `${R}/baking/bread/l2-note.md: no-parent`, `${R}/baking/l1-note.md: no-parent`, `${R}/root-note.md: no-parent`, `${R}/root-note.md: unfiled`,
    ]);
    assert.equal(r.lines.at(-1), "know check: 6 resource notes, 8 problems");
  } finally { v.done(); }
});

test("a clean vault exits 0", async () => {
  const v = tempVault({ "20-areas/cooking.md": note("cooking", "Food at home"), [`${R}/a/a.md`]: hub("a", "", undefined, "cooking"), [`${R}/a/x.md`]: resource("x", { parent: "a" }) });
  try {
    const r = await know(v.root, "check");
    assert.deepEqual([r.code, r.lines], [0, ["know check: 2 resource notes, 0 problems"]]);
  } finally { v.done(); }
});
