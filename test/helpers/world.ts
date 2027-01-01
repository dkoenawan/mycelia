// A throwaway git vault with the capture commands over it (#95). The model is faked; everything else is the real thing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { run, type Deps } from "../../src/capture/cli.ts";
import { captureCore } from "../../src/capture/core.ts";
import type { CaptureStatus } from "../../src/capture/domain/outcome.ts";
import { FakeProvider, type FakeResponder } from "../../src/notes/adapters/fake.ts";
import { Ledger } from "../../src/notes/adapters/ledger.ts";
import { LEDGER_REL } from "../../src/notes/domain/layout.ts";
import { gitIgnoreProbes } from "../../src/notes/adapters/session.ts";
import { REPO_ROOT } from "../../src/lib/paths.ts";
import { BOOTSTRAP_AREA, placing } from "./pipeline.ts";
import { tempVault, type TempVault } from "./vault.ts";

export const TEXT = "Pasted text about designing agentic workflows and planning. ".repeat(15);

export interface World {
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

export async function world(body: (w: World) => Promise<void>, files: Record<string, string> = {}): Promise<void> {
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

export async function saved(w: World, title = "Workflows", text = TEXT, extra: string[] = []): Promise<string> {
  const r = await w.mycelia(["save", "--title", title, "--channel", "claude-project", ...extra], text);
  assert.equal(r.code, 0, r.text);
  return /^saved (\S+)/.exec(r.text)?.[1] ?? "";
}

export async function drafted(w: World, id: string): Promise<string> {
  const r = await w.mycelia(["draft"]);
  assert.equal(r.code, 0, r.text);
  const s = await w.status(id);
  assert.ok(s.state === "ready", JSON.stringify(s));
  return s.draft.id;
}
