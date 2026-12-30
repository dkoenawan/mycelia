// The four readers as in-process SDK tools: the only tools the reader call has
// (#66, ADR-0011 amendment). The Claude Code provider serves one server per read
// call, over the index the call's vault access allows.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { KnowReader, Reply } from "../application/reader.ts";

export const SERVER_NAME = "know";
/** The names the tools take inside the agent, as the SDK prefixes them. */
export const KNOW_TOOLS = ["map", "find", "near", "open"].map((t) => `mcp__${SERVER_NAME}__${t}`);

const asResult = (r: Reply): { content: { type: "text"; text: string }[]; isError?: boolean } => ({
  content: [{ type: "text", text: r.text }],
  ...(r.kind === "ok" ? {} : { isError: true }),
});

export function createKnowServer(reader: KnowReader): ReturnType<typeof createSdkMcpServer> {
  return createSdkMcpServer({
    name: SERVER_NAME,
    version: "0.1.0",
    tools: [
      tool("map", "List the vault's areas and subjects with short labels and counts. Pass an area, subject or note to see what sits directly inside it.", { l1: z.string().optional() }, (a) => Promise.resolve(asResult(reader.map(a.l1)))),
      tool("find", "Search notes by words. Returns up to 8 notes (slug, path of broader notes above it or its folder, description, matched field), never their text.", { words: z.string() }, (a) => Promise.resolve(asResult(reader.find(a.words)))),
      tool("near", "Show a note's path from its area, its broader parent, the notes next to it and inside it, related notes and links.", { slug: z.string() }, (a) => Promise.resolve(asResult(reader.near(a.slug)))),
      tool("open", "Read one note whole, or one section of it by heading.", { slug: z.string(), heading: z.string().optional() }, (a) => Promise.resolve(asResult(reader.open(a.slug, a.heading)))),
    ],
  });
}
