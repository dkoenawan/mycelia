// The research step (#53): query screening, config, limits, and isolation. All text is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeProvider, structured } from "../../src/notes/adapters/fake.ts";
import { AgentItemError, checkAccess, STAGE_ACCESS, type AgentRequest, type Stage } from "../../src/notes/application/ports.ts";
import { ClaudeCodeProvider } from "../../src/notes/adapters/claude-code.ts";
import { DEFAULT_LIMITS, Researcher, loadResearchConfig, screenQuery, type ResearchConfig } from "../../src/notes/adapters/research.ts";
import { canaryOf } from "../helpers/staged.ts";
import { tempVault } from "../helpers/vault.ts";

const CONFIG: ResearchConfig = { enabled: true, limits: { ...DEFAULT_LIMITS }, blocklist: [] };
const quiet = (): void => undefined;

test("screening refuses an email, IP address, URL with credentials, filesystem path or blocked term, and passes ordinary questions", () => {
  const refused: [string, string][] = [
    ["why did jo.smith@example.org ask about yeast", "email address"],
    ["what is listening on 192.168.4.17 port 80", "IP address"],
    ["what does 2001:db8::8a2e:370:7334 mean", "IP address"],
    ["is https://admin:hunter2@example.org/path safe", "URL with credentials"],
    ["why does /etc/nginx/nginx.conf fail", "filesystem path"],
    ["what lives in ~/notes", "filesystem path"],
    ["what is in ../secrets", "filesystem path"],
    ["why can C:\\Users\\jo\\file.txt not open", "filesystem path"],
    ["is Project Heron late", "blocked term"],
  ];
  for (const [q, why] of refused) assert.equal(screenQuery(q, ["project heron"]), why, q);
  const fine = [
    "What is autolyse in bread baking?", "How does TCP/IP route packets?", "Is it sweet and/or sour?", "Why does a 3.5 mm jack hum?",
    "What changed in version 2.4 of the spec?", "How long does a 10.5.2 migration take?", "Does https://example.org/guide explain proofing?",
  ];
  for (const q of fine) assert.equal(screenQuery(q, ["project heron"]), null, q);
});

test("config: absent gives the documented defaults, research off (#73), with an empty block list; a local file sets limits and terms, and bad values fall back", () => {
  const v = tempVault();
  try {
    assert.deepEqual(loadResearchConfig(v.root), { enabled: false, limits: { searches: 3, pages: 4, timeoutSeconds: 180 }, blocklist: [] });
    v.write("control/research.local.yaml", "enabled: true\nlimits:\n  searches: 2\n  pages: -1\n  timeout_seconds: 99999\nblocklist:\n  - Project Heron\n  - 7\n");
    assert.deepEqual(loadResearchConfig(v.root), { enabled: true, limits: { searches: 2, pages: 4, timeoutSeconds: 900 }, blocklist: ["Project Heron"] });
    v.write("control/research.local.yaml", "enabled: false\n");
    assert.equal(loadResearchConfig(v.root).enabled, false);
    v.write("control/research.local.yaml", ": : not yaml [");
    assert.equal(loadResearchConfig(v.root).enabled, false, "an unreadable file means the defaults");
  } finally { v.done(); }
});

/** A provider whose search answers come from `urls`. */
function searcher(urls: (query: string) => string[]): FakeProvider {
  return new FakeProvider((req) => {
    const query = /source="question"[^\n]*>>>\n([\s\S]*?)\n<<<END/.exec(req.userPrompt)?.[1] ?? "";
    return structured({ canary: canaryOf(req), urls: urls(query) }, { usage: { costUsd: 0.01, input_tokens: 100 } });
  });
}

const ok = (url: string): Promise<{ ok: true; url: string; text: string }> => Promise.resolve({ ok: true, url, text: `Text of ${url}` });

test("limits: three searches and four pages per topic, one round, every count and the usage returned", async () => {
  const provider = searcher((q) => [`https://example.org/${encodeURIComponent(q).slice(0, 12)}-1`, `https://example.org/${encodeURIComponent(q).slice(0, 12)}-2`]);
  const fetched: string[] = [];
  const r = new Researcher({ provider, config: CONFIG, env: {}, log: quiet, fetch: (u) => { fetched.push(u); return ok(u); } });
  const res = await r.research({
    topics: [{ title: "Autolyse", questions: ["What is autolyse?", "How long is autolyse?", "Who invented autolyse?", "Is autolyse needed?", "Why is autolyse used?"] }],
    openQuestions: ["Does autolyse suit rye?"],
  });
  assert.equal(res.stats.searches, 3, "three searches for the topic");
  assert.equal(res.stats.pages, 4, "four pages for the topic");
  assert.equal(fetched.length, 4);
  assert.equal(res.stats.rounds, 1);
  assert.equal(res.calls, 3);
  assert.ok(Math.abs((res.usage["costUsd"] ?? 0) - 0.03) < 1e-9, "cost is summed over the search calls");
  assert.equal(res.usage["input_tokens"], 300);
  assert.equal(res.sources.length, 4);
});

test("limits are per topic: a second topic gets its own searches and pages", async () => {
  const provider = searcher((q) => [`https://example.org/${q.length}-${q.slice(0, 4)}`]);
  const r = new Researcher({ provider, config: { ...CONFIG, limits: { searches: 1, pages: 1, timeoutSeconds: 60 } }, env: {}, log: quiet, fetch: ok });
  const res = await r.research({ topics: [{ title: "A", questions: ["Alpha question?"] }, { title: "B", questions: ["Bravo question?"] }], openQuestions: [] });
  assert.equal(res.stats.searches, 2);
  assert.equal(res.stats.pages, 2);
});

test("a blocked query is dropped and logged, never sent, and costs no search; the rest go out", async () => {
  const sent: string[] = [];
  const provider = searcher((q) => { sent.push(q); return ["https://example.org/a"]; });
  const logs: string[] = [];
  const r = new Researcher({ provider, config: { ...CONFIG, blocklist: ["heron"] }, env: {}, log: (m) => logs.push(m), fetch: ok });
  const res = await r.research({
    topics: [{ title: "Dough", questions: ["Why did jo.smith@example.org ask about hydration?", "What is hydration?", "Is Project Heron's flour good?", "Look at /home/jo/recipes/x.md"] }],
    openQuestions: [],
  });
  assert.deepEqual(sent, ["What is hydration?"]);
  assert.equal(res.stats.queriesDropped, 3);
  assert.deepEqual(res.stats.droppedReasons, ["email address", "blocked term", "filesystem path"]);
  assert.equal(res.stats.searches, 1);
  assert.ok(logs.some((l) => l.includes("dropped a query (email address)")));
  assert.ok(logs.every((l) => !l.includes("jo.smith") && !l.includes("heron") && !l.includes("/home/jo")), "the log names the reason, never the query");
  assert.ok(provider.requests.every((q) => !q.userPrompt.includes("jo.smith") && !q.userPrompt.includes("Heron") && !q.userPrompt.includes("/home/jo")));
});

test("the time limit stops a topic's research", async () => {
  let clock = 0;
  const provider = searcher(() => ["https://example.org/a", "https://example.org/b"]);
  const r = new Researcher({
    provider, config: { ...CONFIG, limits: { searches: 3, pages: 4, timeoutSeconds: 10 } }, env: {}, log: quiet, now: () => clock,
    fetch: (u) => { clock += 20_000; return ok(u); },
  });
  const res = await r.research({ topics: [{ title: "Dough", questions: ["What is hydration?", "What is proofing?"] }], openQuestions: [] });
  assert.equal(res.stats.timedOut, true);
  assert.equal(res.stats.pages, 1, "the first page took the whole budget");
});

test("a failed search, an invalid answer and a dead page cost their count and nothing else; nothing found returns no sources", async () => {
  const provider = new FakeProvider((req, n) => {
    if (n === 1) throw new AgentItemError("timed out");
    if (n === 2) return structured({ canary: "wrong", urls: [] });
    return structured({ canary: canaryOf(req), urls: ["https://example.org/dead"] });
  });
  const r = new Researcher({ provider, config: CONFIG, env: {}, log: quiet, fetch: (u) => Promise.resolve({ ok: false, url: u, error: "HTTP 404", level: "http" }) });
  const res = await r.research({ topics: [{ title: "Dough", questions: ["Q one?", "Q two?", "Q three?"] }], openQuestions: [] });
  assert.equal(res.stats.searches, 3);
  assert.equal(res.stats.pages, 0);
  assert.equal(res.stats.pagesFailed, 1);
  assert.deepEqual(res.sources, []);
});

test("a search answer may not carry a URL with credentials or a non-http scheme", async () => {
  const provider = searcher(() => ["https://user:pw@example.org/a", "file:///etc/passwd", "javascript:alert(1)"]);
  const fetched: string[] = [];
  const r = new Researcher({ provider, config: CONFIG, env: {}, log: quiet, fetch: (u) => { fetched.push(u); return ok(u); } });
  const res = await r.research({ topics: [{ title: "Dough", questions: ["What is hydration?"] }], openQuestions: [] });
  assert.deepEqual(fetched, []);
  assert.deepEqual(res.sources, []);
});

test("switched off in the config: no call is made", async () => {
  const provider = searcher(() => ["https://example.org/a"]);
  const res = await new Researcher({ provider, config: { ...CONFIG, enabled: false }, env: {}, log: quiet, fetch: ok }).research({ topics: [{ title: "A", questions: ["Q?"] }], openQuestions: [] });
  assert.equal(provider.requests.length, 0);
  assert.deepEqual(res.sources, []);
});

test("isolation: the search call has the web and no vault; no call is given both", async () => {
  const provider = searcher(() => ["https://example.org/a"]);
  await new Researcher({ provider, config: CONFIG, env: {}, log: quiet, fetch: ok }).research({ topics: [{ title: "A", questions: ["What is it?"] }], openQuestions: [] });
  const req = provider.requests[0];
  assert.ok(req);
  assert.equal(req.stage, "search");
  assert.deepEqual(req.access, { kind: "web", maxSearches: 1 });
  const base = { stage: "search" as const, systemPrompt: "", userPrompt: "", outputSchema: {}, maxTurns: 1, timeoutMs: 1 };
  const vault = { kind: "vault" as const, root: "/", excluded: [] };
  const web = { kind: "web" as const, maxSearches: 1 };
  // One Access value per call, so vault and web together can't be written; the stage table does the rest.
  const stages = Object.keys(STAGE_ACCESS) as Stage[];
  for (const stage of stages) {
    for (const access of [vault, web]) {
      if (STAGE_ACCESS[stage] === access.kind) assert.doesNotThrow(() => { checkAccess({ ...base, stage, access }); });
      else assert.throws(() => { checkAccess({ ...base, stage, access }); }, /may not have/);
    }
    assert.doesNotThrow(() => { checkAccess({ ...base, stage, access: { kind: "none" } }); });
  }
  assert.deepEqual(stages.filter((s) => STAGE_ACCESS[s] === "web"), ["search"], "only the search stage may have the web");
  assert.deepEqual(stages.filter((s) => STAGE_ACCESS[s] === "vault"), ["read"], "only the read stage may have the vault");
  // Both providers refuse before running anything.
  const wrong: AgentRequest = { ...base, stage: "place", access: web };
  await assert.rejects(() => new FakeProvider(() => structured({})).run(wrong), /may not have web tools/);
  await assert.rejects(() => new ClaudeCodeProvider({ env: { CLAUDE_BIN: "/nonexistent" } }).run(wrong), /may not have web tools/);
  const draft: AgentRequest = { ...base, stage: "draft", access: vault };
  await assert.rejects(() => new ClaudeCodeProvider({ env: { CLAUDE_BIN: "/nonexistent" } }).run(draft), /may not have vault tools/);
});

test("once the character budget is spent, later topics cost no search and no fetch (#55)", async () => {
  let searches = 0;
  let fetches = 0;
  const provider = new FakeProvider((req) => { searches++; return structured({ canary: canaryOf(req), urls: [`https://example.org/p${String(searches)}`], injection_suspected: false }); });
  const r = new Researcher({
    provider, config: CONFIG, env: {}, log: quiet,
    fetch: (url) => { fetches++; return Promise.resolve({ ok: true, url, text: "w ".repeat(200_000) }); },
  });
  const topic = (t: string): { title: string; questions: string[] } => ({ title: t, questions: [`What is ${t}?`] });
  const out = await r.research({ topics: ["a", "b", "c", "d", "e"].map(topic), openQuestions: [] });
  assert.ok(searches < 5, `searched ${String(searches)} times`);
  assert.equal(out.stats.pagesFailed, 0);
  assert.equal(fetches, out.stats.pages);
});
