// The capture core on throwaway git vaults (#95, #96), through the commands every
// channel runs. The model is faked; everything else is the real thing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { run, type Deps } from "../../src/capture/cli.ts";
import { captureCore } from "../../src/capture/core.ts";
import { addedLines } from "../../src/capture/adapters/outcomes.ts";
import type { CaptureStatus } from "../../src/capture/domain/outcome.ts";
import { FakeProvider, type FakeResponder } from "../../src/notes/adapters/fake.ts";
import { Ledger } from "../../src/notes/adapters/ledger.ts";
import { acquireLock } from "../../src/notes/adapters/lock.ts";
import { LEDGER_REL, STATE_DIR } from "../../src/notes/domain/layout.ts";
import { gitIgnoreProbes } from "../../src/notes/adapters/session.ts";
import { REPO_ROOT } from "../../src/lib/paths.ts";
import { BOOTSTRAP_AREA, placing, thinCapture } from "../helpers/pipeline.ts";
import { staged } from "../helpers/staged.ts";
import { tempVault, type TempVault } from "../helpers/vault.ts";
import { checkApartFromParents, hub } from "../helpers/know.ts";

const TEXT = "Pasted text about designing agentic workflows and planning. ".repeat(15);
const NOTE = "30-resources/designing-agentic-workflows.md";
const WAITING = "00-inbox/captures-to-review.md";

interface World {
  v: TempVault;
  git: (...a: string[]) => string;
  /** Run `mycelia capture …`; returns the exit code and the printed lines. */
  mycelia: (args: string[], stdin?: string) => Promise<{ code: number; text: string }>;
  model: FakeProvider;
  setModel: (r: FakeResponder) => void;
  has: (rel: string) => boolean;
  read: (rel: string) => string;
  status: (id: string) => Promise<CaptureStatus>;
  outcomes: () => string[];
  tick: (days: number) => void;
}

async function world(body: (w: World) => Promise<void>, files: Record<string, string> = {}): Promise<void> {
  const v = tempVault({
    ...Object.fromEntries(["20-areas", "10-projects", "30-resources", "40-archive", "daily", "00-inbox"].map((d) => [`${d}/README.md`, "readme"])),
    "20-areas/career.md": BOOTSTRAP_AREA("career", "Work and career"), ...files,
  });
  const git = (...a: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: v.root, encoding: "utf8" });
  git("init", "-q");
  copyFileSync(path.join(REPO_ROOT, ".gitignore"), path.join(v.root, ".gitignore"));
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  let now = new Date("2026-10-12T06:00:00Z");
  const w: World = {
    v, git, model: new FakeProvider(placing(["career"])),
    setModel: (r) => { w.model = new FakeProvider(r); },
    mycelia: async (args, stdin = "") => {
      const lines: string[] = [];
      const push = (l: string): void => { lines.push(l); };
      const deps: Deps = {
        core: captureCore({ root: v.root, log: push, now: () => now, provider: () => w.model, env: {}, patienceMs: 0 }),
        stdin: () => Promise.resolve(stdin), guard: () => gitIgnoreProbes(v.root), out: push, err: push,
      };
      return { code: await run(args, deps), text: lines.join("\n") };
    },
    has: (rel) => existsSync(path.join(v.root, rel)),
    read: (rel) => readFileSync(path.join(v.root, rel), "utf8"),
    status: async (id) => JSON.parse((await w.mycelia(["status", id, "--json"])).text) as CaptureStatus,
    outcomes: () => Ledger.readAll(path.join(v.root, LEDGER_REL)).flatMap((r) => (r.event === "item" ? [r.outcome] : [])),
    tick: (days) => { now = new Date(now.getTime() + days * 86_400_000); },
  };
  try {
    await body(w);
  } finally {
    v.done();
  }
}

async function saved(w: World, title = "Workflows", text = TEXT, extra: string[] = []): Promise<string> {
  const r = await w.mycelia(["save", "--title", title, "--channel", "claude-project", ...extra], text);
  assert.equal(r.code, 0, r.text);
  return /^saved (\S+)/.exec(r.text)?.[1] ?? "";
}

async function drafted(w: World, id: string): Promise<string> {
  const r = await w.mycelia(["draft"]);
  assert.equal(r.code, 0, r.text);
  const s = await w.status(id);
  assert.ok(s.state === "ready", JSON.stringify(s));
  return s.draft.id;
}

test("a brief is saved, drafted, reviewed, and lands only once approved; git sees nothing", async () => {
  await world(async (w) => {
    const id = await saved(w, "Workflows", TEXT, ["--area", "career"]);
    assert.equal((await w.status(id)).state, "waiting");
    const again = await w.mycelia(["save", "--title", "Workflows", "--channel", "claude-project", "--area", "career"], TEXT);
    assert.match(again.text, new RegExp(`already saved as ${id}`));
    const area = w.read("20-areas/career.md");
    const draft = await drafted(w, id);
    // Drafted: the notes haven't changed, and one inbox note says what is waiting.
    assert.deepEqual([w.has(NOTE), w.has(`00-inbox/capture/${id}.md`), w.read("20-areas/career.md") === area], [false, true, true]);
    assert.ok(w.read(WAITING).includes(`- Workflows ([[${id}]])`));
    const list = await w.mycelia(["status"]);
    assert.match(list.text, new RegExp(`^1\\. Workflows\\n    id: ${id}\\n    ready for review: approve with ${id}@${draft}\\n    new note designing-agentic-workflows in no folder yet: A guide`));
    const full = await w.mycelia(["status", id]);
    assert.ok(full.text.includes("      # ") || full.text.includes("      ---"));
    // A later day: the note keeps the date it was drafted with, and still passes the final check.
    w.tick(2);
    const ok = await w.mycelia(["decide", "--approve", `${id}@${draft}`]);
    assert.deepEqual([ok.code, /landed, new: designing-agentic-workflows/.test(ok.text)], [0, true], ok.text);
    assert.deepEqual([w.has(NOTE), w.has(WAITING), w.has(`40-archive/capture/${id}.md`)], [true, false, true]);
    assert.ok(w.read(NOTE).includes("created: 2026-10-12") && w.read(NOTE).includes(`[[${id}]]`));
    assert.ok(w.read("20-areas/career.md").includes("[[designing-agentic-workflows]]"));
    assert.deepEqual(await w.status(id), { id, title: id, state: "landed", notes: ["designing-agentic-workflows"], changed: [] });
    // Mycelia's own note check finds nothing beyond the missing branch, which the draft raised as a question, and the parent.
    assert.deepEqual((await checkApartFromParents(w.v.root)).filter((l) => l.includes("designing-agentic") && !l.includes("unfiled")), []);
    assert.equal(w.git("status", "--porcelain"), "");
    assert.match((await w.mycelia(["save", "--title", "Workflows", "--channel", "claude-project", "--area", "career"], TEXT)).text, /already saved/);
  });
});

test("an approval is for one exact draft: another ID is refused, and a second approval changes nothing", async () => {
  await world(async (w) => {
    const id = await saved(w);
    assert.match((await w.mycelia(["decide", "--approve", `${id}@abc`])).text, /refused, it has no draft/);
    const draft = await drafted(w, id);
    const wrong = await w.mycelia(["decide", "--approve", `${id}@000000000000`]);
    assert.deepEqual([wrong.code, w.has(NOTE)], [1, false]);
    assert.match(wrong.text, new RegExp(`refused, that draft is out of date: the current one is ${draft}`));
    assert.equal((await w.mycelia(["decide", "--approve", `${id}@${draft}`])).code, 0);
    assert.match((await w.mycelia(["decide", "--approve", `${id}@${draft}`])).text, /already landed/);
  });
});

test("when a note it builds on changed, nothing lands and the capture is drafted again", async () => {
  await world(async (w) => {
    const first = await saved(w);
    await w.mycelia(["decide", "--approve", `${first}@${await drafted(w, first)}`]);
    w.setModel(staged({ topics: [{ title: "Retries" }], places: [{ decision: "fold", owner: "designing-agentic-workflows", addition: "Retries belong here." }] }));
    const id = await saved(w, "Retries", `${TEXT} retries`);
    const draft = await drafted(w, id);
    const s = await w.status(id);
    const change = s.state === "ready" ? s.draft.changes[0] : undefined;
    assert.ok(change?.kind === "addition" && change.slug === "designing-agentic-workflows");
    // The review shows exactly the lines that would be added, and no line that is already there.
    const before = w.read(NOTE);
    assert.ok(change.added.length > 0 && change.added.every((l) => !before.split("\n").includes(l)), JSON.stringify(change.added));
    w.v.write(NOTE, `${before}\nA line the operator wrote.\n`);
    const r = await w.mycelia(["decide", "--approve", `${id}@${draft}`]);
    assert.equal(r.code, 1);
    assert.match(r.text, /NOT landed, designing-agentic-workflows changed after this was drafted/);
    assert.equal(w.read(NOTE), `${before}\nA line the operator wrote.\n`);
    assert.equal((await w.status(id)).state, "waiting");
    const next = await drafted(w, id);
    assert.notEqual(next, draft);
    assert.match((await w.mycelia(["decide", "--approve", `${id}@${next}`])).text, /changed: designing-agentic-workflows/);
    assert.ok(w.read(NOTE).includes("A line the operator wrote."));
  });
});

test("several drafts in one folder land together: one approval doesn't put the next out of date", async () => {
  await world(async (w) => {
    const ids: string[] = [];
    const drafts: string[] = [];
    for (const t of ["Reading ledgers", "Planting gardens"]) {
      w.setModel(staged({ topics: [{ title: t }], places: [{ branch: "baking", targets: ["career"] }] }));
      const id = await saved(w, t, `${TEXT} ${t}`);
      ids.push(id);
      drafts.push(await drafted(w, id));
    }
    const r = await w.mycelia(["decide", ...ids.flatMap((id, i) => ["--approve", `${id}@${drafts[i] ?? ""}`])]);
    assert.equal(r.code, 0, r.text);
    assert.ok(w.has("30-resources/baking/reading-ledgers.md") && w.has("30-resources/baking/planting-gardens.md"));
    const hub = w.read("30-resources/baking/baking.md");
    assert.ok(hub.includes("reading-ledgers") && hub.includes("planting-gardens"), hub);
    const area = w.read("20-areas/career.md");
    assert.ok(area.includes("[[reading-ledgers]]") && area.includes("[[planting-gardens]]"));
  }, { "30-resources/baking/baking.md": hub("baking") });
});

test("two drafts of the same topic: the second is drafted again instead of overwriting the first", async () => {
  await world(async (w) => {
    const a = await saved(w, "One", `${TEXT} one`);
    const b = await saved(w, "Two", `${TEXT} two`);
    assert.equal((await w.mycelia(["draft"])).code, 0);
    const da = await w.status(a);
    const db = await w.status(b);
    assert.ok(da.state === "ready" && db.state === "ready");
    const r = await w.mycelia(["decide", "--approve", `${a}@${da.draft.id}`, "--approve", `${b}@${db.draft.id}`]);
    assert.equal(r.code, 1);
    assert.match(r.text, new RegExp(`${a}: landed[\\s\\S]*${b}: NOT landed, a note named designing-agentic-workflows exists now`));
    assert.ok(w.read(NOTE).includes(`[[${a}]]`));
  });
});

test("drop: the capture goes to the archive with the reason, whether or not it was drafted", async () => {
  await world(async (w) => {
    const id = await saved(w);
    await drafted(w, id);
    const r = await w.mycelia(["decide", "--drop", id, "--reason", "Already know this"]);
    assert.deepEqual([r.code, w.has(NOTE), w.has(WAITING), w.has(`00-inbox/capture/${id}.md`)], [0, false, false, false], r.text);
    const kept = w.read(`40-archive/capture/${id}.md`);
    assert.ok(/dropped: "?2026-10-12/.test(kept) && kept.includes("Already know this") && kept.includes(TEXT.trim()));
    assert.deepEqual(await w.status(id), { id, title: id, state: "dropped", reason: "Already know this" });
    w.v.write("00-inbox/capture/slides.pdf", "%PDF");
    assert.equal((await w.mycelia(["decide", "--drop", "slides.pdf"])).code, 0);
    assert.equal(w.read("40-archive/capture/slides.pdf"), "%PDF");
  });
});

test("revise: new text is drafted again, the old draft can't be approved, the earlier text is kept", async () => {
  await world(async (w) => {
    const id = await saved(w);
    const draft = await drafted(w, id);
    const r = await w.mycelia(["revise", id, "--title", "Putting", "--area", "nowhere"], `${TEXT} It is about putting.`);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /no area or project is called nowhere/);
    assert.deepEqual([(await w.status(id)).state, w.has(WAITING)], ["waiting", false]);
    assert.equal((await w.mycelia(["decide", "--approve", `${id}@${draft}`])).code, 1);
    assert.ok(w.read(`00-inbox/capture/${id}.md`).startsWith("---\nsource: claude-project\ncaptured: "));
    assert.ok(w.read(`40-archive/capture/${id}-earlier.md`).includes("# Workflows"));
    assert.equal((await w.mycelia(["decide", "--approve", `${id}@${await drafted(w, id)}`])).code, 0);
    assert.match((await w.mycelia(["revise", id, "--title", "x"], "y")).text, /already landed/);
  });
});

test("a stuck capture says why, isn't tried again by itself, and is after a revise", async () => {
  await world(async (w) => {
    w.setModel(thinCapture());
    const id = await saved(w, "Bread", "Sourdough. ".repeat(60));
    assert.equal((await w.mycelia(["draft"])).code, 0);
    const s = await w.status(id);
    assert.ok(s.state === "stuck" && s.reason !== "" && w.has(s.ask), JSON.stringify(s));
    const calls = w.model.requests.length;
    await w.mycelia(["draft"]);
    assert.equal(w.model.requests.length, calls);
    assert.equal((await w.mycelia(["revise", id, "--as-is"])).code, 0);
    assert.deepEqual([(await w.status(id)).state, w.has(s.ask)], ["waiting", false]);
    w.setModel(placing(["career"]));
    await drafted(w, id);
  });
});

test("a decision made while a run is busy is recorded, and lands with the next run", async () => {
  await world(async (w) => {
    const id = await saved(w);
    const draft = await drafted(w, id);
    const lock = await acquireLock(path.join(w.v.root, STATE_DIR), new Date("2026-10-12T06:00:00Z"));
    const r = await w.mycelia(["decide", "--approve", `${id}@${draft}`]);
    assert.deepEqual([r.code, w.has(NOTE), w.has(WAITING)], [0, false, false]);
    assert.match(r.text, /recorded/);
    const s = await w.status(id);
    assert.equal(s.state === "ready" ? s.decided : "", "approve");
    // A drafting run that finds another one busy isn't a failure.
    assert.equal((await w.mycelia(["draft"])).code, 0);
    assert.match((await w.mycelia(["revise", id, "--as-is"])).text, /in progress/);
    lock.release();
    assert.equal((await w.mycelia(["draft"])).code, 0);
    assert.deepEqual([w.has(NOTE), (await w.status(id)).state], [true, "landed"]);
    assert.deepEqual(readdirSync(path.join(w.v.root, ".state/capture/decisions")), []);
  });
});

test("an idle drafting run writes nothing, calls no model, and forgets drafts of deleted captures", async () => {
  await world(async (w) => {
    assert.equal((await w.mycelia(["draft"])).code, 0);
    assert.equal(w.has(".state"), false);
    const id = await saved(w);
    await drafted(w, id);
    const ledger = w.read(LEDGER_REL);
    rmSync(path.join(w.v.root, `00-inbox/capture/${id}.md`));
    assert.equal((await w.mycelia(["draft"])).code, 0);
    assert.equal(w.read(LEDGER_REL), ledger);
    assert.deepEqual([w.has(WAITING), readdirSync(path.join(w.v.root, ".state/capture/drafts")).length], [false, 0]);
  });
});

test("a file dropped in the folder by hand waits for the same review", async () => {
  await world(async (w) => {
    w.v.write("00-inbox/capture/idea.md", TEXT);
    const draft = await drafted(w, "idea");
    assert.equal(w.has(NOTE), false);
    assert.equal((await w.mycelia(["decide", "--approve", `idea@${draft}`])).code, 0);
    assert.equal(w.has(NOTE), true);
  });
});

test("a link marked keep is never opened, so a saved reel doesn't get stuck", async () => {
  await world(async (w) => {
    const id = await saved(w, "Reel", "A putting drill.", ["--keep-link", "https://example.invalid/reel"]);
    await drafted(w, id);
    const other = await saved(w, "Page", "A page.", ["--link", "https://example.invalid/page"]);
    await w.mycelia(["draft"]);
    assert.equal((await w.status(other)).state, "stuck");
  });
});

test("the operator's own note with the waiting note's name is left alone", async () => {
  await world(async (w) => {
    w.v.write(WAITING, "mine\n");
    const id = await saved(w);
    await drafted(w, id);
    assert.equal(w.read(WAITING), "mine\n");
  });
});

test("nothing is written when a path isn't gitignored", async () => {
  await world(async (w) => {
    w.v.write(".gitignore", "");
    const r = await w.mycelia(["save", "--title", "x"], TEXT);
    assert.equal(r.code, 2);
    assert.match(r.text, /aren't gitignored/);
    assert.deepEqual(readdirSync(path.join(w.v.root, "00-inbox/capture")), ["README.md"]);
  });
});

test("usage errors exit 2 and say how", async () => {
  await world(async (w) => {
    for (const args of [[], ["nope"], ["save"], ["save", "--nope"], ["revise"], ["revise", "x"], ["revise", "x", "--as-is", "--title", "y"], ["decide"], ["decide", "--approve", "x"], ["status", "a", "b"]]) {
      const r = await w.mycelia(args, "text");
      assert.equal(r.code, 2, args.join(" "));
      assert.match(r.text, /usage: mycelia capture/);
    }
    assert.deepEqual([(await w.mycelia(["status", "nope"])).code, (await w.mycelia(["status"])).text], [1, "nothing is waiting"]);
    assert.match((await w.mycelia(["decide", "--drop", "../x"])).text, /no such capture/);
  });
});

test("added lines: exactly what is new, without the date line", () => {
  assert.deepEqual(addedLines("a\nupdated: 1\nb\n\nb\nc", "a\nupdated: 2\nb\nnew\n\nb\nc\nend"), ["new", "end"]);
});

test("a dropped capture can be saved again, and reviewed again", async () => {
  await world(async (w) => {
    const id = await saved(w);
    await w.mycelia(["decide", "--drop", id]);
    assert.equal((await w.status(id)).state, "dropped");
    assert.equal(await saved(w), id);
    assert.equal((await w.status(id)).state, "waiting");
    const r = await w.mycelia(["decide", "--approve", `${id}@${await drafted(w, id)}`]);
    assert.equal(r.code, 0, r.text);
    assert.match((await w.mycelia(["save", "--title", "Workflows", "--channel", "claude-project"], TEXT)).text, /already saved/);
  });
});

test("a command without its text, or without the capture folder, says so and changes nothing", async () => {
  await world(async (w) => {
    assert.equal((await w.mycelia(["save", "--title", "Only a title"])).code, 2);
    rmSync(path.join(w.v.root, "00-inbox/capture"), { recursive: true, force: true });
    for (const args of [["draft"], ["status"]]) {
      const r = await w.mycelia(args);
      assert.equal(r.code, 2, r.text);
      assert.match(r.text, /00-inbox\/capture\/ is missing/);
    }
  });
});

test("a capture dropped while a run is drafting another isn't drafted", async () => {
  await world(async (w) => {
    const first = await saved(w);
    const second = await saved(w, "Another", `${TEXT}Again.`);
    const respond = placing(["career"]);
    let dropped = "";
    w.setModel(async (req, call) => {
      if (call === 1) dropped = (await w.mycelia(["decide", "--drop", second])).text;
      assert.ok(!req.userPrompt.includes(second), "the dropped capture reached the model");
      return respond(req, call);
    });
    assert.equal((await w.mycelia(["draft"])).code, 0);
    assert.match(dropped, /recorded/);
    assert.deepEqual([(await w.status(first)).state, (await w.status(second)).state], ["ready", "dropped"]);
  });
});
