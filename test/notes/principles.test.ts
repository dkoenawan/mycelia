// A how-to's first principle gets one shared explanation note (#73). All text is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { listCapture } from "../../src/capture/adapters/items.ts";
import { composeNotes } from "../../src/notes/application/compose.ts";
import { declarePrinciple, linkNote, relink } from "../../src/notes/domain/principles.ts";
import { FakeResearch } from "../../src/notes/adapters/research.ts";
import { processItem } from "../../src/capture/application/process.ts";
import { checkIndex } from "../../src/notes/domain/check.ts";
import { retarget } from "../../src/migrate/links.ts";
import { buildNames, readIndex, vaultFiles } from "../../src/notes/adapters/vault-files.ts";
import { BOOTSTRAP_AREA, makeContext } from "../helpers/pipeline.ts";
import { canaryOf, staged, type Script } from "../helpers/staged.ts";
import { tempVault } from "../helpers/vault.ts";
import { hub, resource } from "../helpers/know.ts";

const POST = "Toast the bun under the grill; sugar and butter brown fast, so look early. ".repeat(6);
const BUN = "30-resources/baking/toasting-a-bun.md";
const BROWNING = "30-resources/baking/browning.md";

function vault(extra: Record<string, string> = {}): ReturnType<typeof tempVault> {
  return tempVault({
    "20-areas/career.md": BOOTSTRAP_AREA("career", "Work and career"),
    "30-resources/baking/baking.md": hub("baking"),
    "30-resources/cooking/cooking.md": hub("cooking"),
    "00-inbox/capture/post.md": POST,
    ...extra,
  });
}

const script = (over: Script = {}): Script => ({
  topics: [{ title: "Toasting a bun", kind: "how-to" }],
  places: [{ branch: "baking" }],
  principles: [{ title: "Browning" }],
  ...over,
});

async function ingest(root: string, s: Script, research?: FakeResearch) {
  const ctx = await makeContext(root, staged(s), research ? { research } : {});
  const item = (await listCapture(root)).find((i) => i.name === "post.md");
  assert.ok(item);
  const out = await processItem(ctx, item);
  assert.equal(out.kind, "ingested", out.kind === "failed" ? out.record.reason : "");
  return { ctx, record: ctx.ledger.itemRecords("post.md")[0] };
}

const read = (root: string, rel: string): string => readFileSync(path.join(root, rel), "utf8");
const has = (root: string, rel: string): boolean => existsSync(path.join(root, rel));
/** Every `know check` finding but the two an older vault has: its hubs have no parent, so no path reaches an area. */
function problems(root: string): string[] {
  const vi = buildNames(root);
  return checkIndex(readIndex(root), { resolves: (t) => vi.resolves(t) }).filter((f) => f.code !== "no-parent" && f.code !== "no-area").map((f) => `${f.code}:${f.path}`);
}

test("a new principle: one explanation beside the how-to, linked both ways, and the how-to is told to leave it the why", async () => {
  const v = vault();
  try {
    const { ctx, record } = await ingest(v.root, script({ principlePlaces: [{ branch: "baking" }] }));
    const bun = read(v.root, BUN);
    const browning = read(v.root, BROWNING);
    assert.match(bun, /principles:\n {2}- browning\n/);
    assert.match(bun, /## Related\n\n(- \[\[.*\]\]\n)*- \[\[browning\]\]/);
    assert.match(browning, /kind: explanation/);
    assert.match(browning, /## Related\n\n- \[\[toasting-a-bun\]\]/);
    assert.equal(browning.match(/\[\[toasting-a-bun\]\]/g)?.length, 1, "linked once");
    const howTo = ctx.fake.requests.filter((r) => r.stage === "draft")[1];
    assert.ok(howTo?.userPrompt.includes("They own the reasons behind the steps"));
    assert.ok(howTo?.userPrompt.includes("- browning — how browning works"));
    assert.deepEqual(record?.principles?.map((p) => [p.slug, p.outcome]), [["browning", "written"]]);
    assert.ok(read(v.root, "30-resources/baking/baking.md").includes("- [[browning]]"), "in the hub");
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("reuse first: an existing explanation gains only the link, and no second note or archive copy appears", async () => {
  const before = resource("browning");
  const v = vault({ [BROWNING]: before });
  try {
    const { record } = await ingest(v.root, script({ principlePlaces: [{ owner: "browning" }] }));
    assert.equal(read(v.root, BROWNING), before.replace("## Sources", "## Related\n\n- [[toasting-a-bun]]\n\n## Sources"));
    assert.ok(read(v.root, BUN).includes("- [[browning]]"));
    assert.deepEqual(readdirSync(path.join(v.root, "30-resources/baking")).sort(), ["baking.md", "browning.md", "toasting-a-bun.md"]);
    assert.equal(has(v.root, "40-archive/notes"), false);
    assert.deepEqual(record?.linked, [BROWNING]);
    assert.equal(record?.principles?.[0]?.outcome, "reused");
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("reuse is by name too, when the place step didn't pick the note that carries the principle's name", async () => {
  const v = vault({ [BROWNING]: resource("browning") });
  try {
    await ingest(v.root, script());
    assert.equal(has(v.root, "30-resources/baking/browning-2.md"), false);
    assert.ok(read(v.root, BROWNING).includes("[[toasting-a-bun]]"));
  } finally { v.done(); }
});

test("genuinely new material is folded into the existing explanation by the fold rules, with the link", async () => {
  const before = resource("browning");
  const v = vault({ [BROWNING]: before });
  try {
    const { record } = await ingest(v.root, script({ principlePlaces: [{ owner: "browning", addition: "Butter browns faster than oil." }] }));
    const after = read(v.root, BROWNING);
    assert.ok(after.includes("On the fold of Browning"));
    assert.ok(after.includes("- [[toasting-a-bun]]"));
    assert.ok(after.includes("- Added 2026-10-01 from [[post]]"));
    assert.equal(record?.folds?.[0], BROWNING);
    assert.equal(readdirSync(path.join(v.root, "40-archive/notes")).length, 1);
    assert.equal(record?.linked, undefined);
  } finally { v.done(); }
});

test("no material and no research: the how-to keeps an open link, and know check accepts only that declared one", async () => {
  const v = vault();
  try {
    const { ctx, record } = await ingest(v.root, script({ principles: [{ title: "Browning", stated: false }] }));
    assert.equal(has(v.root, BROWNING), false);
    assert.ok(read(v.root, BUN).includes("- [[browning]]"));
    assert.equal(ctx.fake.requests.filter((r) => r.stage === "draft").length, 1, "no padding draft");
    assert.equal(record?.principles?.[0]?.outcome, "open");
    assert.equal(record?.asksRaised, undefined);
    assert.deepEqual(problems(v.root), []);
    const other = resource("stray", { extra: "\n## Related\n\n- [[nowhere]]\n" });
    const w = vault({ "30-resources/baking/stray.md": other });
    try { assert.deepEqual(problems(w.root), ["link:30-resources/baking/stray.md"]); } finally { w.done(); }
  } finally { v.done(); }
});

test("light research writes an unstated principle, and only the explanation lists the page", async () => {
  const v = vault();
  try {
    const url = "https://example.org/browning";
    const research = new FakeResearch([{ url, text: "Sugars and proteins brown with heat." }]);
    await ingest(v.root, script({ principles: [{ title: "Browning", stated: false }] }), research);
    assert.deepEqual(research.requests.map((r) => r.topics.map((t) => t.title)), [["Browning"]]);
    assert.ok(read(v.root, BROWNING).includes(`- <${url}>`));
    assert.equal(read(v.root, BUN).includes(url), false);
  } finally { v.done(); }
});

test("an explanation that fails review never holds the how-to: open link, and an ask because the capture said something", async () => {
  const v = vault();
  try {
    const { record } = await ingest(v.root, script({
      review: (title) => (title === "Browning" ? { verdict: "fail", findings: [{ type: "unsupported-claim", detail: "Too much." }] } : { verdict: "pass" }),
    }));
    assert.equal(has(v.root, BROWNING), false);
    assert.ok(read(v.root, BUN).includes("- [[browning]]"));
    const ask = record?.asksRaised?.[0] ?? "";
    assert.match(ask, /ask-principle-browning\.md$/);
    assert.ok(read(v.root, ask).includes("unsupported-claim: Too much."));
  } finally { v.done(); }
});

test("an explanation whose draft is invalid degrades the same way instead of failing the capture", async () => {
  const v = vault();
  try {
    const { record } = await ingest(v.root, script({ draft: (title) => (title === "Browning" ? { how_it_works: "" } : {}) }));
    assert.equal(record?.outcome, "ingested");
    assert.equal(record.principles?.[0]?.outcome, "open");
  } finally { v.done(); }
});

test("across branches both sides use related:, never a wikilink", async () => {
  const v = vault({ "30-resources/cooking/browning.md": resource("browning") });
  try {
    await ingest(v.root, script({ principlePlaces: [{ owner: "browning" }] }));
    assert.match(read(v.root, BUN), /related:\n {2}- browning\n/);
    assert.equal(read(v.root, BUN).includes("[[browning]]"), false);
    assert.match(read(v.root, "30-resources/cooking/browning.md"), /related:\n {2}- toasting-a-bun\n/);
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

const waiting = (name: string): string => declarePrinciple(resource(name, { kind: "how-to", sections: ["Goal", "Steps", "Sources"] }), "browning", "link");

test("writing an open principle lists every how-to that waited for it, and moves a link now in another branch", async () => {
  const v = vault({ "30-resources/baking/toasting-rye.md": waiting("toasting-rye"), "30-resources/cooking/grilling-peppers.md": waiting("grilling-peppers") });
  try {
    const { ctx } = await ingest(v.root, script({ principlePlaces: [{ owner: "browning", branch: "baking" }] }));
    assert.ok(ctx.fake.requests.find((r) => r.stage === "place")?.userPrompt.includes("- browning — "), "place is shown the open link to reuse");
    const note = read(v.root, BROWNING);
    for (const slug of ["toasting-a-bun", "toasting-rye"]) assert.ok(note.includes(`- [[${slug}]]`), slug);
    assert.match(note, /related:\n {2}- grilling-peppers\n/);
    const peppers = read(v.root, "30-resources/cooking/grilling-peppers.md");
    assert.equal(peppers.includes("[[browning]]"), false);
    assert.match(peppers, /related:\n {2}- browning\n/);
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("a later capture that is only the explanation fills the open link", async () => {
  const v = vault({ "30-resources/baking/toasting-rye.md": waiting("toasting-rye") });
  try {
    await ingest(v.root, { topics: [{ title: "Why bread browns", kind: "explanation" }], places: [{ branch: "baking", fills: "browning" }] });
    assert.ok(read(v.root, BROWNING).includes("- [[toasting-rye]]"));
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("a migration writes no links into other notes: a stated principle becomes its own explanation topic", async () => {
  const v = vault();
  try {
    const ctx = await makeContext(v.root, staged(script()));
    ctx.vault.add("40-archive/notes/old.md");
    const out = await composeNotes({
      files: vaultFiles(v.root), runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research: new FakeResearch(null), vaultAccess: ctx.targets.vaultAccess(),
      itemName: "old.md", itemStem: "old", itemText: POST, sources: [], targets: ctx.targets.targets(), fixedTargets: [], archivedRel: "40-archive/notes/old.md", archivedLinkTarget: "old", urls: [], log: ctx.log,
      migrate: { branch: "baking", reuseSlug: "", removed: [] },
    });
    assert.equal(out.kind, "ready", ctx.logs.join("\n"));
    if (out.kind !== "ready") return;
    assert.deepEqual(out.notes.map((n) => n.slug), ["toasting-a-bun", "browning"]);
    assert.deepEqual(out.links, []);
    assert.equal(out.notes[0]?.text.includes("principles:"), false);
  } finally { v.done(); }
});

test("link edits are idempotent, and relink removes only the one open line", () => {
  const note = resource("x", { extra: `\n## Related\n\n- [[browning]]\n- [[career]]\n` });
  assert.equal(linkNote(note, "browning", "link"), note);
  const moved = relink(note, "browning");
  assert.ok(moved.includes("## Related\n\n- [[career]]\n") && !moved.includes("[[browning]]"));
  assert.match(moved, /related:\n {2}- browning\n/);
  assert.equal(relink(moved, "browning"), moved);
  const bare = linkNote(resource("y"), "browning", "link");
  assert.equal(relink(bare, "browning").includes("## Related"), false, "an emptied section goes");
});

test("two claims on one open name make one note, not two writes of one file", async () => {
  const v = vault({ "30-resources/baking/toasting-rye.md": waiting("toasting-rye") });
  try {
    const { record } = await ingest(v.root, script({ principles: [{ title: "Browning" }, { title: "Crust colour" }], principlePlaces: [{ owner: "browning" }, { owner: "browning" }] }));
    assert.equal(record?.outcome, "ingested");
    assert.equal(record.principles?.length, 1);
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("an explanation topic and a principle with the same open name are one note", async () => {
  const v = vault({ "30-resources/baking/toasting-rye.md": waiting("toasting-rye") });
  try {
    await ingest(v.root, script({
      topics: [{ title: "Toasting a bun", kind: "how-to" }, { title: "Why bread colours", kind: "explanation" }],
      places: [{ branch: "baking" }, { branch: "baking", fills: "browning" }], principlePlaces: [{ owner: "browning" }],
    }));
    assert.equal(has(v.root, "30-resources/baking/browning-2.md"), false);
    assert.ok(read(v.root, BUN).includes("- [[browning]]"));
    assert.deepEqual(problems(v.root), []);
  } finally { v.done(); }
});

test("flawed principle fields never fail the capture: unknown owner, unknown branch, missing place entry, bad used_by", async () => {
  const flaws: Script[] = [
    script({ principlePlaces: [{ owner: "no-such-note", branch: "pastry" }] }),
    script({ raw: { place: (req) => ({ canary: canaryOf(req), placements: [{ topic: 0, decision: "standalone", reason: "r", branch: "baking", targets: [], neighbours: [] }] }) } }),
    script({ principles: [{ title: "Browning", used_by: [1] }] }),
  ];
  for (const s of flaws) {
    const v = vault();
    try {
      const { record } = await ingest(v.root, s);
      assert.equal(record?.outcome, "ingested");
      assert.deepEqual(problems(v.root).filter((p) => !p.startsWith("unfiled")), []);
    } finally { v.done(); }
  }
});

test("a fold into a how-to that waited moves its open link when the note lands in another branch", async () => {
  const before = waiting("toasting-rye");
  const v = vault({ "30-resources/cooking/toasting-rye.md": before });
  try {
    const { record } = await ingest(v.root, script({
      places: [{ decision: "fold", owner: "toasting-rye", addition: "Rye takes longer." }],
      principlePlaces: [{ owner: "browning", branch: "baking" }],
    }));
    assert.deepEqual(record?.folds, ["30-resources/cooking/toasting-rye.md"]);
    const after = read(v.root, "30-resources/cooking/toasting-rye.md");
    assert.equal(after.includes("[[browning]]"), false);
    assert.match(after, /related:\n {2}- browning\n/);
    assert.deepEqual(problems(v.root).filter((p) => p.startsWith("cross-branch")), []);
  } finally { v.done(); }
});

async function migrateCompose(root: string, s: Script, removed: string[] = [], reuseSlug = "") {
  const ctx = await makeContext(root, staged(s));
  ctx.vault.add("40-archive/notes/old.md");
  for (const r of removed) ctx.vault.remove(r);
  const out = await composeNotes({
    files: vaultFiles(root), runDate: ctx.runDate, provider: ctx.provider, vault: ctx.vault, research: new FakeResearch(null), vaultAccess: ctx.targets.vaultAccess(),
    itemName: "old.md", itemStem: "old", itemText: POST, sources: [], targets: ctx.targets.targets(), fixedTargets: [], archivedRel: "40-archive/notes/old.md", archivedLinkTarget: "old", urls: [], log: ctx.log,
    migrate: { branch: "baking", reuseSlug, removed },
  });
  assert.equal(out.kind, "ready", out.kind === "fail" ? out.error : "");
  assert.ok(out.kind === "ready");
  return out;
}

test("migrating a how-to whose principle an existing note owns links that note instead of failing", async () => {
  const v = vault({ [BROWNING]: resource("browning") });
  try {
    const out = await migrateCompose(v.root, script({ places: [{}, { decision: "fold", owner: "browning", addition: "x" }] }));
    assert.deepEqual(out.notes.map((n) => n.slug), ["toasting-a-bun"]);
    assert.ok(out.notes[0]?.text.includes("- [[browning]]"));
  } finally { v.done(); }
});

test("a rebuilt note keeps the principles it declared, and a redirect rewrites them", async () => {
  const v = vault({ [BUN]: waiting("toasting-a-bun") });
  try {
    const out = await migrateCompose(v.root, script({ principles: [] }), [BUN], "toasting-a-bun");
    assert.match(out.notes[0]?.text ?? "", /principles:\n {2}- browning\n/);
    assert.ok(out.notes[0]?.text.includes("- [[browning]]"));
  } finally { v.done(); }
  assert.match(retarget(waiting("x"), "browning", "maillard"), /principles:\n {2}- maillard\n/);
});

test("a note whose frontmatter can't be read is left as it is", () => {
  const bad = "---\ndescription: Grill: hot and fast\n---\n## Sources\n";
  assert.equal(declarePrinciple(bad, "browning", "link"), bad);
});
