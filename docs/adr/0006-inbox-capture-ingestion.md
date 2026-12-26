---
id: "006"
title: Inbox capture ingestion — a capture subfolder, a confined read-only agent, and a capped batch
date: 2026-10-10
status: accepted
deciders: [operator]
---

> **Amended by [ADR-0011](0011-note-standard-and-resource-structure.md):** the shape of the notes the ingester writes to `30-resources/` (summary and takeaways, flat folder) is superseded by the note standard and folder structure. The journal, rollback, ledger and gate below still apply.

> **Amended 2026-12-24 (#90):** a run now stops with a draft, and only the operator's approval files it. The operator's own Claude project is outside the vault-and-web rule. See D21 to D23 in the [decisions](../explanation/solution-design/08-decisions.md) and [how capture works](../explanation/capture.md).

## Context

`00-inbox/` is the operator's only triage queue (CLAUDE.md, "Where things go"), but it
was doing two jobs: holding decisions and asks that agents raise for the operator, and
holding raw material the operator drops in to read later (pasted text, a bare link).
Raw material piled up and was never turned into reusable `30-resources/` notes linked
from the areas and projects they serve, so the queue the operator is meant to keep
short kept growing. Tracked in issue #12.

Three constraints make the decision non-obvious:

- **Shared inbox.** Agent-raised decisions must never be ingested, moved or edited
  (OUT-03). Whatever marks a note as "material" has to be unmistakable.
- **Untrusted input next to private notes.** Captures, and the pages they link to,
  come from outside. The agent that summarises them should be able to read the vault
  to judge where they belong, which means private notes and hostile text meet in one
  context (OUT-06).
- **Runner rules written for committing jobs.** CLAUDE.md says one unit of work per
  run and that `commits: false` is a defect. An ingester whose every output is
  gitignored vault content can't commit it without breaking ADR-0002.

## Decision Drivers

- OUT-03: the inbox's decision queue is never touched by ingestion.
- OUT-06: a hostile capture or page can't write outside the item's write set, reach
  configuration or secrets, or send anything off the machine.
- The framework/configuration boundary (ADR-0002): vault content stays local.
- The one-queue rule: anything the ingester can't place becomes exactly one
  actionable ask, never a pile.

## Considered Options

| Option | Pros | Cons | Why rejected |
|---|---|---|---|
| **Capture subfolder `00-inbox/capture/` (chosen)** | Structural, visible in Obsidian, can't be set by accident; the rest of `00-inbox/` is untouched by construction | One more folder; Obsidian's new-note folder has to point at it | — chosen |
| A frontmatter marker on inbox notes | No new folder | `.txt` and pasted notes have no frontmatter; a missing marker silently ingests or silently skips | Easy to get wrong in both directions |
| A new top-level capture folder | Fully separate from the inbox | A second place the operator has to look; breaks "the inbox is where things arrive" | More surface for the operator |
| **A tool-using agent with read-only tools, confined by a hook in the ingester (chosen)** | Can read target bodies and nearby notes to decide placement; enforcement is code the ingester owns and tests | Wider read exposure to an injected agent | — chosen |
| A tool-less model given a catalogue | Smallest exposure | Can't read a target's body; placement is guessed from descriptions | Placement quality |
| An agent with WebFetch | Simplest fetching | Private-note reads, outbound requests and untrusted input in one agent form an exfiltration channel | Exfiltration risk |
| **A capped batch, up to 10 items per run (chosen)** | A daily run keeps up with a normal day's captures | Departs from "one unit of work per run" | — chosen, with per-item gates |
| One item per run | Matches the runner rule literally | A day's captures take a week to clear | Doesn't keep the queue short |
| **`commits: false`, outputs gitignored (chosen)** | Vault content stays local (ADR-0002) | Departs from "`commits: false` is a defect" | — chosen, with a required `note` |
| Commit outputs to a branch | Matches the runner rule literally | Commits vault content into the framework repo | Breaks ADR-0002 |

## Decision Outcome

Chosen: **only `00-inbox/capture/` is ingested**, by a deterministic TypeScript runner
(`task ingest-inbox`, ADR-0007) whose one model-driven step is an agent with read-only
tools.

- **Scope of ingestion.** Files directly in `00-inbox/capture/` other than its README
  and dot-files. Everything else under `00-inbox/` is read only for ask frontmatter, and
  only asks the ingester itself created (and recorded in its ledger) are ever modified
  or moved.
- **Read scope (the operator's choice).** The agent may read the whole vault with Read,
  Glob and Grep, except `control/`, `.state/`, every hidden folder at any depth and
  `node_modules/`. A PreToolUse hook in the ingester's own code enforces this, backed by
  a `canUseTool` callback; settings files aren't loaded. Reads are limited to `.md` and
  `.txt` files of at most 256 KB, and searches can't be rooted at the repository root.
- **No egress is the main containment.** The agent has no network, shell, write,
  sub-agent or MCP tools. URLs are fetched by deterministic code before the agent runs,
  only for URLs in the capture item, GET only, with private addresses refused at connect
  time. The agent's only output is one JSON object; links to URLs that weren't in the
  capture are removed from model text, so even a clicked link in the resulting note
  can't carry data out.
- **Six injection layers**, from input to disk: (1) HTML cleaning that drops hidden text,
  scripts, comments and invisible characters; (2) a system-prompt instruction hierarchy
  with nonce-delimited untrusted blocks, and tool output treated as data; (3) the
  capability confinement above; (4) output validation with a per-call canary and an
  allow-list of existing area and project slugs; (5) rendering where the ingester picks
  every path and sanitises every string; (6) a post-write check with exact diffs, a
  write-set assertion and rollback.
- **Worst case accepted.** A successful injection can skew one resource note's content,
  place it under up to three wrong but existing areas or projects, force a single ask,
  copy text from an in-scope note into that one local note, or waste its own item's
  turn and time budget. It can't write, move or delete any file, choose a path, read
  `control/`, `.state/`, hidden folders or anything outside the repository, run
  commands, make network requests, or affect another item. Denied tool calls and
  `injection_suspected` flags are pushed to the daily note.
- **The capped batch** — the agreed departure from "one unit of work per run": up to 10
  eligible items per run, oldest first by modified time then name, each with its own
  journal, check, rollback and ledger record. The CLAUDE.md runner rule carries a
  pointer to this exception.
- **`commits: false`** — the agreed departure from "`commits: false` is a defect", for
  jobs whose every output is gitignored vault content or local state. Such a job must
  carry a `note` in the registry saying so; `doctor.sh` check 7 already enforces a note
  for every `commits: false` job.
- **Local state.** The ledger and the per-item journal live in `.state/ingest-inbox/`,
  gitignored. Holds are visible in the ask notes' own frontmatter, so a lost ledger
  can't cause a repeat ask.
- **Obsidian.** The committed `.obsidian/app.json` sets the new-note folder to
  `00-inbox/capture` and ignores `node_modules/` in Obsidian's views.
- **Platforms.** Linux and macOS. Windows is untested; use WSL.
- **Proxies.** The fetcher ignores environment proxies; supporting `HTTPS_PROXY` is a
  follow-up.

## Consequences

- **Now easier:** the operator drops text or a bare link into one folder and finds a
  linked, summarised resource note the next morning; anything that can't be placed
  becomes exactly one ask.
- **Now harder:** the read scope means an injected agent can see most of the vault.
  Secrets don't belong in ordinary notes; they belong in `control/*.local.*` or outside
  the vault, which the agent can't read. The model provider sees whatever the agent
  reads, as in any Claude Code session over the vault.
- **New constraints:** the ingester never runs `git add`, `git commit` or `git checkout`,
  and refuses to start if any path it writes isn't gitignored. Any new job declaring
  `commits: false` must meet this ADR's condition and carry a `note`.

## Revisit Conditions

- ADR-0003's condition: resource notes that are rarely linked or reused after a few
  months of ingestion.
- The daily capture volume regularly exceeding the 10-item cap (#16).
- Operators wanting resource notes versioned, which would reopen ADR-0002.
- A stored injection observed in practice (instructions planted in an earlier capture
  or archived original): narrow the reader's vault access (`vaultAccess()`) to exclude
  `00-inbox/capture/` and `40-archive/capture/`.

## Amendment: research and folding (#53)

Additions, none of which loosens a layer above.

- **No call has both the vault and the web.** A thin capture may be researched (off by default since
  #73, ADR-0011 amendment). The research call
  is code (`src/ingest/research.ts`), not a skill, so its limits hold on unattended runs. It gets
  one screened question and the provider's web-search tool, and nothing else: no vault tools, no
  capture text, no sources. The call that reads the vault (place, fold, draft) never has the web.
  This keeps private notes off the network even if a capture is hostile: an injected instruction
  can't read a note and send it anywhere, because the call that reads and the call that sends are
  different calls with different tools. A request's tool access is one `Access` value in
  `src/ingest/agent/provider.ts` (none, vault or web), so a request for both can't be written, and
  every provider refuses vault access outside the `read` stage and web access outside `search`
  (#66, which also moved vault reading out of place, fold and draft into a reader call;
  ADR-0011's amendment). `test/ingest/research.test.ts` and `test/ingest/notes.test.ts` prove it
  over a whole run.
- **Queries are screened before anything is sent.** Code drops a query that contains an email
  address, an IP address, a URL with credentials, a filesystem path, or any term of the local
  block list (`control/research.local.yaml`, default empty; the agent can't read `control/`). The
  drop is logged by reason and counted in the ledger, never with the query text.
- **Pages are read by the existing guarded fetcher** (GET only, private addresses refused at
  connect time), not by the model. The search call returns only URLs, validated as http(s)
  without credentials. A fetched page is untrusted data, wrapped and defanged like a capture.
  Limits per topic: 3 searches, 4 pages, one round, 180 seconds (`limits` in the same config
  file may change the first, second and last, up to fixed ceilings). Every count goes in the
  ledger.
- **A fold edits an existing note, additively.** The model returns the note's body; code builds
  the frontmatter (only `updated`, `scope` and `related` may change), checks that every existing
  line survives unchanged and in order, sanitises every added line, keeps the earlier version in
  `40-archive/notes/`, and refuses a note whose `type` is `feedback`. A contradiction becomes an
  ask and the note is untouched. (A fold over 2,500 tokens was an ask too, until #66 withdrew the
  token limit; ADR-0011's amendment.) The write-set check now
  allows exactly the owner and its archived copy, and the post-apply check re-verifies both.

The worst case in "Worst case accepted" grows by one item: a successful injection into a
research page can skew the text added to **one** owner note of that capture, within the checks
above, and the earlier version is archived.

Origin: #12
