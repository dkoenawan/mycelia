// Spike check (#51): the four readers served as in-process SDK tools answer
// over the MCP protocol, share one budget, and carry their caps with them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { tempVault } from "../helpers/vault.ts";
import { readIndex } from "../../src/know/adapters/disk.ts";
import { createKnowServer, SERVER_NAME } from "../../src/know/adapters/sdk-tools.ts";
import { KnowReader, newSession } from "../../src/know/application/reader.ts";
import { corpusFiles } from "./corpus.ts";

async function connect(): Promise<{ client: Client; done: () => Promise<void> }> {
  const v = tempVault(corpusFiles());
  const cfg = createKnowServer(new KnowReader(readIndex(v.root), newSession()));
  assert.equal(cfg.type, "sdk");
  assert.equal(cfg.name, SERVER_NAME);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await cfg.instance.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return { client, done: async () => { await client.close(); v.done(); } };
}

const text = (r: unknown): string => ((r as { content: { text: string }[] }).content[0]?.text ?? "");

test("the server lists map, find, near and open, and each answers", async () => {
  const { client, done } = await connect();
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ["find", "map", "near", "open"]);
  assert.match(text(await client.callTool({ name: "map", arguments: {} })), /baking/);
  assert.match(text(await client.callTool({ name: "find", arguments: { words: "levain" } })), /sourdough-starter/);
  assert.match(text(await client.callTool({ name: "near", arguments: { slug: "loaf-shaping" } })), /parent: bread/);
  const opened = await client.callTool({ name: "open", arguments: { slug: "oven-steam" } });
  assert.match(text(opened), /Preheat a dutch oven/);
  assert.match(text(await client.callTool({ name: "open", arguments: { slug: "oven-steam" } })), /already opened/);
  await done();
});

test("the budget is shared across tools, and a refusal is an error result", async () => {
  const { client, done } = await connect();
  for (const s of ["oven-steam", "loaf-shaping", "bread-scoring", "pie-crust", "composting"]) await client.callTool({ name: "open", arguments: { slug: s } });
  const r = await client.callTool({ name: "find", arguments: { words: "tomato" } });
  assert.equal((r as { isError?: boolean }).isError, true);
  assert.match(text(r), /state what is missing/i);
  await done();
});
