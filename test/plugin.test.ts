// The Mycelia plugin (#98): its files are well formed, and every command its
// skills name exists. The plugin can be newer than the code on the operator's
// machine, but never than the code in the same commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { USAGE } from "../src/capture/cli.ts";
import { parseFrontmatter, splitFrontmatter } from "../src/notes/domain/frontmatter.ts";
import { REPO_ROOT } from "../src/lib/paths.ts";
import { GROUPS } from "../src/mycelia.ts";

const PLUGIN = path.join(REPO_ROOT, "plugin");
const skills = readdirSync(path.join(PLUGIN, "skills")).map((name) => ({ name, text: readFileSync(path.join(PLUGIN, "skills", name, "SKILL.md"), "utf8") }));
const json = (rel: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(REPO_ROOT, rel), "utf8")) as Record<string, unknown>;

test("the marketplace points at the plugin, and the names agree", () => {
  const [entry] = json(".claude-plugin/marketplace.json")["plugins"] as { name: string; source: string }[];
  assert.ok(entry && existsSync(path.join(REPO_ROOT, entry.source, ".claude-plugin/plugin.json")));
  const plugin = json("plugin/.claude-plugin/plugin.json");
  assert.equal(plugin["name"], entry.name);
  assert.match(String(plugin["version"]), /^\d+\.\d+\.\d+$/);
  // claude.ai refuses a plugin with a top-level bin/.
  assert.equal(existsSync(path.join(PLUGIN, "bin")), false);
});

test("each skill is named after its folder, says when to use it, and first checks where it is", () => {
  assert.deepEqual(skills.map((s) => s.name).sort(), ["ask", "capture"]);
  for (const s of skills) {
    const fm = parseFrontmatter(splitFrontmatter(s.text).yaml).data;
    assert.equal(fm?.["name"], s.name);
    const d = String(fm["description"]);
    assert.ok(d.length <= 1024 && d.includes("Not for other projects"), d);
    assert.match(s.text, /^## 1\. Check where you are$/m);
  }
});

test("every command and option a skill names exists", () => {
  let seen = 0;
  for (const s of skills) {
    for (const [, group = "", command = "", rest = ""] of s.text.matchAll(/npx mycelia (\w+) ([\w-]+)([^\n`]*)/g)) {
      seen++;
      assert.ok(Object.hasOwn(GROUPS, group), `${s.name}: mycelia ${group}`);
      if (group !== "capture") continue;
      assert.match(USAGE, new RegExp(`^  ${command} `, "m"), `${s.name}: mycelia capture ${command}`);
      for (const [flag] of rest.matchAll(/--[a-z-]+/g)) assert.ok(USAGE.includes(flag), `${s.name}: ${flag}`);
    }
  }
  assert.ok(seen >= 8);
});
