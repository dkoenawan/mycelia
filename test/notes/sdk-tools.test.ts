// The four readers served as in-process SDK tools (#65, #66) answer over the MCP
// protocol; they are the reader call's only tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { tempVault } from "../helpers/vault.ts";
import { readIndex } from "../../src/notes/adapters/vault-files.ts";
import { createKnowServer, SERVER_NAME } from "../../src/notes/adapters/sdk-tools.ts";
import { KnowReader } from "../../src/notes/application/reader.ts";
import { corpusFiles } from "./corpus.ts";

async function connect(): Promise<{ client: Client; done: () => Promise<void> }> {
  const v = tempVault(corpusFiles());
  const cfg = createKnowServer(new KnowReader(readIndex(v.root)));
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
  assert.match(text(await client.callTool({ name: "near", arguments: { slug: "loaf-shaping" } })), /in the folder baking\/bread/);
  const opened = await client.callTool({ name: "open", arguments: { slug: "oven-steam" } });
  assert.match(text(opened), /Preheat a dutch oven/);
  await done();
});

test("a miss is an error result", async () => {
  const { client, done } = await connect();
  const r = await client.callTool({ name: "open", arguments: { slug: "no-such-note" } });
  assert.equal((r as { isError?: boolean }).isError, true);
  assert.match(text(r), /Use find/);
  await done();
});
