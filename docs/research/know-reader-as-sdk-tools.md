---
name: know-reader-as-sdk-tools
description: Spike result - the bounded reader served as in-process SDK tools, and whether it can replace Read, Glob and Grep in the ingester's provider.
type: reference
created: 2026-12-01
updated: 2026-12-01
---

# Spike: the bounded reader as in-process SDK tools

Question from #51 (and the next issue in #49): can `map`, `find`, `near` and `open` be served
as `createSdkMcpServer` tools, and can they replace Read, Glob and Grep in the ingester's
Claude Code provider?

## Answer

**Yes for the tools, and probably yes for the replacement, with one unverified step.**

Verified (`test/know/sdk-tools.test.ts`, run in `npm test`):

- `createKnowServer(reader)` builds an SDK server named `know` with four tools. An MCP client
  connected over an in-memory transport lists exactly `map`, `find`, `near`, `open`, calls
  each, gets the reader's text, and sees `already opened` on a repeat.
- One reader serves all four, so the 12,000-token and 5-open budget is shared. A refusal at
  the limit comes back with `isError: true`.
- Only `zod` and the already-pinned `@anthropic-ai/claude-agent-sdk` are used. No new dependency.

**Not verified:** a live run through the Claude Code CLI. The spike ran unattended with no
model call. The provider's own notes (`src/ingest/agent/claude-code.ts`) say its `tools`,
`mcpServers` and `strictMcpConfig` settings behaved as documented for built-in tools; that SDK
servers pass the same init-message and hook checks is expected, not shown.

## What replacing Read, Glob and Grep would take

The ingester agent reads vault notes only to decide where a capture belongs (its system
prompt). The reader covers that: `find` and `map` replace Glob and Grep, `open` replaces Read,
`near` adds the structure none of them gave.

In `claude-code.ts`:

1. `tools: []` and `mcpServers: { know: createKnowServer(reader) }`; permit
   `mcp__know__map|find|near|open`.
2. The init-message guard rejects any MCP server today (`m.mcp_servers.length > 0`). It must
   expect exactly the `know` server and its four tools.
3. The PreToolUse hook and `canUseTool` consult the path policy (`policy.ts`), which only
   understands Read, Glob and Grep. They would allow the four tool names and nothing else.
4. The path policy and `ReadScope` become unnecessary for this agent: the tools take no path,
   so the agent cannot name one. Scope comes from the index (resources, areas, projects;
   no inbox, archive, daily, `control/`, `.state/`, hidden or symlinked paths).
5. The system prompt's TOOLS section is rewritten for the four tools.

## Costs and differences to weigh

- **Stronger confinement, less reach.** No path input is a smaller attack surface than the
  path policy. But the agent can no longer read `docs/` or other top-level folders, which the
  current prompt mentions as a Glob example. If that matters, it is a decision for the operator.
- **A budget the agent can hit.** 5 opens is tight for an ingester that reads several area
  notes; it may need its own limits (the `LIMITS` constants are a single place to vary).
- **MCP tool results are not scanned by the hooks the way file reads are**, but the reader
  sanitises its own output, so the injection layers in ADR-0006 still hold.
- **Auth and process model are unchanged.** The server runs in the provider's own process.

## Recommendation for the next issue

Build the ingester change on these four tools, behind a live check: run one capture through the
real CLI with the `know` server, confirm the init message lists the four tools, and confirm a
denied non-know tool call is still refused. The in-process part is already tested.

Origin: #51
