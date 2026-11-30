// Spike (#51, item 6): the four readers as in-process SDK tools, so an agent
// could call them instead of Read, Glob and Grep. Nothing uses this yet; see
// docs/research/know-reader-as-sdk-tools.md for what the spike found.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { KnowReader, Reply } from "../application/reader.ts";

export const SERVER_NAME = "know";

/** The tool names the agent sees: `mcp__know__map` and so on. */
export const TOOL_NAMES = ["map", "find", "near", "open"].map((t) => `mcp__${SERVER_NAME}__${t}`);

const asResult = (r: Reply): { content: { type: "text"; text: string }[]; isError?: boolean } => ({
  content: [{ type: "text", text: r.text }],
  ...(r.kind === "ok" ? {} : { isError: true }),
});

/** One server over one reader, so one session budget for the whole agent run. */
export function createKnowServer(reader: KnowReader): ReturnType<typeof createSdkMcpServer> {
  return createSdkMcpServer({
    name: SERVER_NAME,
    version: "0.1.0",
    tools: [
      tool("map", "List the vault's subjects and topics with short labels. Pass a subject to see its topics.", { l1: z.string().optional() }, (a) => Promise.resolve(asResult(reader.map(a.l1)))),
      tool("find", "Search notes by words. Returns up to 8 notes (slug, branch, description, matched field), never their text.", { words: z.string() }, (a) => Promise.resolve(asResult(reader.find(a.words)))),
      tool("near", "Show a note's parent, siblings or children, related notes and links.", { slug: z.string() }, (a) => Promise.resolve(asResult(reader.near(a.slug)))),
      tool("open", "Read one note, or one section of it. Costs one of five opens.", { slug: z.string(), heading: z.string().optional() }, (a) => Promise.resolve(asResult(reader.open(a.slug, a.heading)))),
    ],
  });
}
