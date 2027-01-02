# mycelia

A second brain, structured by PARA (projects, areas, resources, archives), that keeps what you
learn easy to find again and puts it to work on your goals. You capture; your agents do the filing, and later the research and growing.

Most personal knowledge systems fail the same way: they need constant input, the input is
work, and the work is the thing you were trying to reduce. Mycelia inverts that. Scheduled
agents do the writing; you read a digest and steer. The vault is plain Markdown in git, so
it stays yours, portable, and readable without this tool.

> **Status: early.** Layers 0 and 1 are usable. Circulation and growth are specified but
> not built. See [Roadmap](#roadmap).

The [docs map](docs/index.md) leads to the design: the goals, the capabilities and the decisions.

## The idea

A mycelial network connects separate organisms, routes nutrients between them, and grows.
Mycelia does the same three things for the systems you already run:

1. **Connect** — one registry that knows every scheduled job, repo, and agent you have.
2. **Route** — move information to where it is needed, so you stop being the message bus.
3. **Grow** — capture every correction once, so each cycle starts from a higher floor.

## Why there is a registry

If you already run scheduled agents, you have probably met these failure modes:

- **Silent death.** A shared credential expires. Every job fails within seconds of its next
  trigger. Each writes to its own log file. Nobody finds out for days.
- **Green but useless.** A job edits files and exits without committing. The logs report
  success every night while the next branch checkout quietly deletes the work.
- **Finished but unlanded.** A branch passes its tests, is never merged, and a later agent
  keeps improving the thing that branch was meant to replace.
- **Drift.** A queue is exhausted, nothing re-aims the agent, and it spends months producing
  progressively less valuable work — still reporting success the whole time.

None of these are capability problems. The agents work. What is missing is something that
knows what *should* be running and notices when it isn't. That is the estate registry.

## Layout

```
mycelia/
├── 00-inbox/       # the only queue you triage
├── 01-vision/      # your signed-off year goals, one note per year
├── 10-projects/    # PARA: active, time-bound
├── 20-areas/       # PARA: ongoing responsibility — life admin included
├── 30-resources/   # PARA: reference, standards, captured corrections
├── 40-archive/     # PARA: done or dormant
├── daily/          # agent-written daily notes
├── control/        # the estate registry, the areas manifest, and their schemas
├── scripts/        # bash runners, and the shared library they build on
├── src/            # TypeScript runners (notes, capture, year goals, the `mycelia` command) and their shared library
├── test/           # tests for src/, run by `task check:node`
├── plugin/         # the Mycelia plugin for Claude: skills for your project and your machine
├── integration/    # optional third-party connectors (Notion phone capture), with their tests
├── docs/           # ADRs, research briefs, and Diátaxis docs (tutorials, how-to, reference, explanation)
└── handoff/        # TUI design specification
```

PARA is used because it is well-understood and tool-agnostic. The vault opens in Obsidian
with no plugins; `.obsidian/app.json` is committed so the config is reproducible.

## Install

**Prerequisites:** [go-task](https://taskfile.dev/installation/) (the `task` command, which runs every install step), Node.js 22.18 or later, Claude Code, and python3 with PyYAML for the areas bootstrap. The install runs on Linux and macOS, and on Windows under WSL.

1. Clone the repository and seed your local configuration:

   ```bash
   git clone <this-repo> mycelia && cd mycelia
   task install
   ```

   `task install` creates only the `control/*.local.yaml` files that are missing and never overwrites an existing one, so it is safe to re-run.

2. Edit `control/roots.local.yaml`: set this machine's `home`, `repos` and `logs` paths (each must be an existing directory) and your repo aliases.

3. Edit `control/estate.local.yaml`: describe your own scheduled jobs, or leave the jobs list empty.

4. Install the pinned Node dependencies:

   ```bash
   task deps:node
   ```

   Taskfile is for installation. Runtime commands run as `npx mycelia <group> …` from the
   repository (or `mycelia …` after `npm link`).

5. Verify the install:

   ```bash
   task doctor
   ```

   The install is healthy when doctor reports no failed checks.

6. Edit `control/areas.local.yaml` to list the areas of your life (slug and one-line description), or keep the shipped defaults.

7. Create one `20-areas/` note per area:

   ```bash
   task bootstrap-areas
   ```

Then open the folder as a vault in Obsidian, or just use it as plain Markdown files.

## Framework vs. configuration

This repository holds **fundamentals only**. Your estate never enters it:

| Committed — the framework | Local — your configuration |
|---|---|
| Vault structure and conventions | Every note you write |
| `control/*.example.yaml` (schema, documented) | `control/*.local.yaml` (your jobs, real paths, and areas) |
| `scripts/lib/common.sh`, `src/` | `FEEDBACK.md`, logs, Obsidian workspace state |
| `package.json` and its lockfile | `node_modules/`, runner state in `.state/` |

Anything matching `*.local.*` is gitignored, as is all vault content — the PARA directories
ship with only a README explaining what belongs inside them.

Keep that boundary if you fork this. It is what lets you pull framework updates without
merge conflicts against your own notes, and what keeps paths, client names, and personal
material out of a public repository.

## Year goals

Set each year's goals with an agent: one or more **main goals**, each drafted as a Mandala
Chart (a centre goal, up to 8 pillars, up to 8 actions per pillar), plus a short list of
**secondary goals**, each linked to the areas it touches. The goal-pursuit features steer by
them. Nothing counts until you sign it off, and the notes stay local in `01-vision/`.

Set them in your own Claude project, where you see each main goal as a 9 × 9 chart: [set the
year's goals from a Claude project](docs/how-to/set-the-years-goals.md). Or use the terminal:

```bash
npx mycelia goals session 2027      # talk it through with the agent; the draft lands in 00-inbox/2027-goals.md
npx mycelia goals sign-off 2027     # make the draft 2027's goals, in 01-vision/; an earlier one moves to 40-archive/vision/
npx mycelia goals show 2027         # print what is saved for the year, as JSON
npx mycelia goals validate <path>   # check a note: errors, warnings and what it found
```

Each quarter, choose which pillars and secondary goals are in **focus**, **maintain**ed or
**paused** (paused is a choice, never a failure). The agent drafts it; you confirm it:

```bash
npx mycelia focus draft 2027-q1     # proposal in 00-inbox/2027-q1-focus.md
npx mycelia focus confirm 2027-q1   # make it the quarter's focus, in 01-vision/ ([reference](docs/reference/quarterly-focus.md))
```

**Needs:** Node.js 22.18 or later (`task deps:node`), and for the session, Claude Code
installed and logged in. The terminal session's agent can only save the draft; it can't write
anywhere else, and no goals command writes to `20-areas/`.

- **Reference:** [the note format, its errors and warnings, the commands and their exit
  codes](docs/reference/year-goals/format.md), with a [template](docs/reference/year-goals/template.md)
  and a [complete example](docs/reference/year-goals/example-2027-goals.md); [the `mycelia`
  command](docs/reference/mycelia-command.md)
- **Explanation:** [why year goals exist, the session, sign-off and how code reads the
  goals](docs/explanation/year-goals/overview.md)
- **Decisions:** [ADR-0009](docs/adr/0009-interactive-goal-setting-session-outside-the-agent-provider-seam.md),
  the session as interactive Claude Code; [ADR-0010](docs/adr/0010-taskfile-install-only-and-the-mycelia-command.md),
  Taskfile install-only and the `mycelia` command

Origin: #36

## Knowledge notes

Resource notes in `30-resources/` follow a note standard, in folders by subject and optional
topic. Each names the broader note it sits inside, up to an area. `mycelia know check` reports what doesn't meet it and
`mycelia know hubs` regenerates each branch's hub. Agents look things up with
`mycelia know ask "<question>"`, a reader call that reads in its own context and returns a short
answer citing its notes (see the [vault reader](docs/reference/know-reader.md)). See the [note
format](docs/reference/note-format.md) and
[ADR-0011](docs/adr/0011-note-standard-and-resource-structure.md) and
[ADR-0012](docs/adr/0012-parent-in-each-note.md).

## Capture

Talk to Claude in your own project, say "keep that", and approve the notes it drafts. Nothing is
filed until you do. The notes stay on your machine.

- **Set it up:** [capture from a Claude project](docs/how-to/capture-from-a-claude-project.md). In
  Claude Code, the plugin installs with `/plugin marketplace add dkoenawan/mycelia`, then
  `/plugin install mycelia@mycelia`
- **Look it up:** [the commands, states and exit codes](docs/reference/capture.md)
- **Why it works this way:** [how capture works](docs/explanation/capture.md)

You can also drop pasted text, a note or a bare link into `00-inbox/capture/` (Obsidian's new-note
folder), or run `npx mycelia capture save`. A scheduled job drafts from each capture one to five atomic `30-resources/` notes, each one
topic of one type (tutorial, how-to, reference or explanation), planned, checked for overlap,
drafted, then checked by a separate call and revised at most twice. When you approve a draft, its
notes are linked from the areas and projects they serve and listed in their branch hub, and the
original moves to `40-archive/capture/`. A note says what its capture says: no added background, so a short capture
makes a short note. Web research for thin captures is off unless
`control/research.local.yaml` ([example](control/research.example.yaml)) switches it on.
A fragment of a topic an existing note owns is folded into that note without changing a line
of it, and the earlier version is kept in `40-archive/notes/`; a contradiction or a
`type: feedback` note raises one ask instead. How it works:
[`docs/reference/ingest-pipeline.md`](docs/reference/ingest-pipeline.md). The rest of `00-inbox/` is never ingested. See
[`00-inbox/capture/README.md`](00-inbox/capture/README.md) and
[ADR-0006](docs/adr/0006-inbox-capture-ingestion.md).

**Needs:** go-task, Node.js 22.18 or later, Claude Code installed and logged in (or
`ANTHROPIC_API_KEY` set), and at least one note in `20-areas/` or `10-projects/`
(`task bootstrap-areas` creates the defaults). Linux and macOS; on Windows, use WSL.

```bash
npx mycelia capture draft --preflight              # check readiness; changes nothing
npx mycelia capture draft                          # draft what is waiting: oldest first, up to 10
npx mycelia capture status                         # what waits for your review, with each draft's code
npx mycelia capture decide --approve <id>@<draft>  # file that exact draft
```

Schedule the drafting every 15 minutes like the `capture-draft` example in
`control/estate.example.yaml`. It never commits: everything it writes is gitignored vault content
or local state. A run that drafts, files or drops something appends a block to the day's note in `daily/`.

Known issues:

- An expired Claude subscription login that `claude auth status` still reports as logged
  in gets past preflight. The run then stops with exit 4, without saying how to log in,
  after it may have written the ledger and, for items held before the first agent call,
  an ask and the daily note. The next run fails preflight with the login message. A rate
  limit gets past preflight the same way. See ADR-0007.
- When a run stops early (exit 4), the daily note doesn't say so.
- A resource note often gets a `-2` suffix, because the archived original already has the
  item's name.

Origin: #12, #90

## Phone capture (Notion)

Capture on your phone into a Notion database. A scheduled pull saves each row as a
capture, which is drafted and reviewed like any other, and later writes the outcome back onto the
row: Ingested, or Failed with a reason. It needs the drafting job above. The connector lives in
`integration/notion/`. It's optional, and will be retired (#78).

**Needs:** everything drafting needs, plus a Notion account with an internal
integration, and outbound HTTPS to `api.notion.com`.

```bash
task notion:setup -- "<link to a page shared with your integration>"   # once; asks for the secret
task notion:pull:preflight                                             # check readiness; changes nothing
task notion:pull                                                       # one run: oldest first, up to 10 rows
```

The secret lives only in `control/notion.local.yaml` (gitignored, mode 600) and is sent
only to `api.notion.com`. In Notion, the connector changes only the Status and Reason of
rows it processes. Nothing it writes is committed.

- **Tutorial:** [your first phone capture](docs/tutorials/notion-first-phone-capture.md)
- **How-to:** [schedule and register the pull, reconnect, rotate the key, retry a Failed
  row, test against a throwaway workspace](docs/how-to/notion-capture.md)
- **Reference:** [commands, exit codes, config, columns, statuses, file formats and the
  ledger](docs/reference/notion-capture/connector.md)
- **Explanation:** [why it's pull-only and one-way, the security boundary, and how
  it uses the capture core](docs/explanation/notion-capture/overview.md)
- **Decision:** [ADR-0008](docs/adr/0008-credentialed-egress-for-capture-source-connectors.md),
  credentialed egress for capture-source connectors

Origin: #21

## Writing a runner

`scripts/lib/common.sh` provides logging, `claude` resolution that survives cron's bare
environment, git-safety helpers, and vault writers. The conventions it enforces are derived
from observed failures, not preference:

- **One unit of work per run**, chosen by a deterministic rule ("the first unchecked item"),
  never "decide what matters most." Undirected agents drift.
- **Keep state in a committed ledger** so a missed day costs nothing — the next run reads
  the ledger and continues.
- **Run a gate before landing.** The gate is what licenses autonomy.
- **On failure, still commit the ledger.** Record what broke, revert the work, stop.
- **Stage named files only.** `git_commit_files` refuses `.` and `-A` by design.
- **Use a dedicated branch, restore the original on exit**, so unattended work never
  collides with what you have checked out.
- **Never swallow errors to keep cron quiet.** A log file nobody reads is not monitoring.

New workflow runners are TypeScript on Node under `src/`, gated by `task check:node`, and
follow the same rules; `src/lib/` mirrors the `common.sh` helpers they need
([ADR-0007](docs/adr/0007-typescript-node-runners-and-agent-provider.md)).

Full detail in [`CLAUDE.md`](CLAUDE.md), which doubles as the instruction file agents read
when working in the vault.

## Roadmap

| Layer | What it does | Status |
|---|---|---|
| 0 — Substrate | Vault structure, conventions, shared runner library | ✅ |
| 1 — Nervous system | Estate registry; health checks that push alerts instead of logging them | ◐ registry done |
| 2 — Routing | Dispatch jobs to model tiers so routine work uses cheaper models | ○ |
| 3 — Circulation | Daily digest; a mobile surface for reading and capture | ○ |
| 4 — Growth | Weekly planner that re-aims the estate; feedback channel that steers it | ○ |
| — Capture | Turn captures into linked resource notes, once the operator approves the draft | ✅ |
| — TUI | Terminal workspace: tasks, journal, threads, live telemetry | ○ spec in `handoff/` |

## Design commitments

**Plain Markdown in git.** No database, no proprietary store. History, backup, and conflict
resolution come free, and the vault outlives this tool.

**Autonomy is licensed by gates.** Where a machine-checkable gate exists, agents land their
own work. Where none exists, they open a PR and surface it. Review is the exception, not the
default path — because review is where systems like this stall. Captured notes are such an
exception: nothing is filed until the operator approves it.

**Failures are pushed, not logged.** Monitoring that requires you to go looking is not
monitoring.

## License

MIT

<!-- compass:anchor -->
## Project anchor

### Vision

A second brain for one person: what they learn from books, videos and social media stays structured and easy to find again, and a self-growing agent puts it to work on their goals. It learns their life through the PARA structure, researches and plans on their behalf, and grows that structure to fit them. The operator sets direction and trims what grows, and stops being the message bus between their own systems.

### Mission

Mycelia is an installable framework: vault conventions, an estate registry and runner tooling. With it, scheduled agents run a loop for the operator. They link each project to the areas it serves, work out what the operator still needs to know or own, research it into cited resources, and turn that into plans. Yearly goals (one or more main goals, each a Mandala Chart, plus secondary goals) and quarterly focus and retros steer where that effort goes. Everything lands in plain Markdown behind machine-checkable gates. Decisions that are the operator's go to the inbox, and what the operator prunes teaches the agents what not to grow.

### Scope

- Vault structure and conventions: PARA directories, note format and linking, as plain Markdown in git, readable without mycelia.
- A structure that grows from evidence: areas hold the knowledge that accumulates over the year, and new areas, sub-areas and resource branches are proposed, then accepted or pruned by the operator. The operator's goals and direction live in the goal-pursuit layer, not in areas.
- Proactive support: project → area linking, gap detection, web research into cited resources, and plan generation.
- Goal pursuit: yearly goal setting, quarterly focus, in-quarter guidance, and agent-drafted quarterly retros and year reviews built from vault evidence.
- The estate registry and health checks for every scheduled job, with failures pushed to the operator rather than logged: the safety layer under all of the above.
- Capture and delivery channels (inbox folder, phone capture, and later email).
- Framework only: generic defaults, schemas and shareable area templates. Every operator's notes and estate stay local configuration.

### Non-goals

- Acting outside the vault on the operator's behalf without their decision: purchases, commitments, messages.
- Even growth: the agent follows the operator's goals and focus, and isn't meant to fill every area.
- Committing an operator's notes, estate or paths to the framework repository, or requiring an instance to be its own repo or fork.
- A database or proprietary store; the vault stays plain Markdown in git.
- Depending on Obsidian plugins.
- Advancing the operator's code projects, which is left to [Trellis](https://github.com/dkoenawan/trellis).
<!-- /compass:anchor -->
