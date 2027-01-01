# CLAUDE.md — conventions for agents working in mycelia

This repository is both a **vault** (Obsidian-compatible Markdown) and a **control plane**
(the registry of the operator's automated estate). Read this before writing anything here.

## What mycelia is for

Mycelia is a self-growing agent that supports one person in achieving their goals. PARA is its
structure. Agents link projects to areas, find gaps, research them, and plan, all steered by
yearly goals and quarterly focus and retros. The operator sets direction and prunes. The estate
registry and runner rules below are the safety layer under that loop, not its purpose. The
canonical statement is the project anchor (Vision, Mission, Scope, Non-goals) at the end of
`README.md`. Read it before scoping features, and update it, not this paragraph, when the
direction changes.

## The one rule

Mycelia exists to **reduce the operator's workload**. Every change should move information toward
them without requiring them to come looking. If a change adds something for them to maintain,
it is probably wrong.

## Note format

Every note carries YAML frontmatter:

```markdown
---
name: <short-kebab-case-slug>        # must match the filename stem
description: <one line — used to judge relevance during recall>
type: project | area | resource | feedback | reference | daily | vision | hub
created: YYYY-MM-DD
updated: YYYY-MM-DD
scope: <one line: what it covers; what it leaves out and which slug owns that>   # required in 30-resources/
parent: "[[<slug>]]"                 # the one broader note it sits inside; for type resource and hub
related: [<plain-slug>]              # optional: links to other L1 branches
aliases: [<other-name>]              # optional
---

Body. Link related notes with [[wikilinks]] — this is what makes the vault a network
rather than a folder of files. A `[[link]]` to a note that does not exist yet is fine;
it marks something worth writing.
```

Resource notes in `30-resources/` follow the note standard: atomic, one Diátaxis type
(`kind: tutorial | how-to | reference | explanation`) with only that type's sections, `scope`, no
added background, one owning note per topic and type. The format and examples are in
[`docs/reference/note-format.md`](docs/reference/note-format.md); `mycelia know check`
enforces it (ADR-0011).

**One parent per note (ADR-0012).** A resource note or hub names one broader note, `parent: "[[slug]]"`,
and the parents lead up to an area. A subject's hub sits under an area, a note under a hub or another
note, in the same folder as its parent. Code works out the path, level and children
(`src/notes/domain/tree.ts`, the only place that does), so never write them down. A `type: feedback`
note needs no parent. Existing notes and hubs get one with `mycelia know migrate plan --parents`,
never by an agent's own edit. A capture's draft names one for each new note, the operator can change it
with `mycelia capture set-parent`, and filing refuses a new note whose parent is wrong or missing (#117).
An area note links its subjects, not every note below them.

**A how-to's first principle gets one shared explanation note (#73).** The how-to declares it in
`principles:` and both notes link each other. An existing explanation is reused; else one is
written from the capture, plus light research when research is on; else the link stays open.

**The ingester never pads a note (#73).** It writes what the capture says, to the standard above:
plan, overlap lookup, draft, a separate review call, at most two revisions, then a hold with the
findings. A fragment of a topic an existing note owns is **folded in**, additively: every
existing line survives unchanged, the earlier version goes to `40-archive/notes/`, and a
`type: feedback` note is never folded into. Research for a thin capture is off by
default, and when on it is done by code, never by a call that can read the vault: **no call has both vault tools and web tools** (ADR-0006
amendment). Never weaken the gate (`src/notes/application/compose.ts`), the additive check
(`src/notes/domain/fold.ts`) or that isolation to make a capture land; fix the capture or the
prompt. Pipeline and rules: [`docs/reference/ingest-pipeline.md`](docs/reference/ingest-pipeline.md).

**Nothing is filed without the operator's approval (#90).** Every channel saves through
`mycelia capture` (`src/capture`), a run only drafts, and only `capture decide` with the exact
draft the operator approved lands it. Never add a path that files a capture without that, and
never put a rule for one channel in the core. See
[`docs/explanation/capture.md`](docs/explanation/capture.md).

**Reading the vault.** An agent that needs knowledge from the vault asks for it:
`mycelia know ask "<question>"`, or a subagent of its own that uses only
`mycelia know map | find | near | open`. Either reads in its own context and hands back a short
answer citing the notes it used. Never bulk Read, Glob or Grep the vault into your own context
([`docs/reference/know-reader.md`](docs/reference/know-reader.md)).

**Linking rule.** Use `[[wikilinks]]` inside one L1 branch of `30-resources/`. Between
branches use `related:` frontmatter with plain slugs, never a wikilink. Links to areas and
projects are fine anywhere. `parent` is a link too, and stays inside one L1 branch or goes to an area.

For `type: feedback` (a correction the operator made, captured so it never has to be made twice),
always include **Why:** and **How to apply:** lines. The why is what survives; without it the
rule gets misapplied later.

## Where things go

| Directory | Use |
|---|---|
| `00-inbox/` | Anything needing the operator's decision, and anything captured but not yet filed. This is the **only** queue they are expected to triage — keep it short and each item actionable. |
| `01-vision/` | The signed-off year-goals notes, `<year>-goals.md`, one per year (`type: vision`). Notes get here only through `mycelia goals sign-off`; drafts wait in the root of `00-inbox/`. Format: [`docs/reference/year-goals/format.md`](docs/reference/year-goals/format.md). |
| `10-projects/` | Active, time-bound. Has a finish line. |
| `20-areas/` | Ongoing responsibility with no finish line — client engagements, life admin, health, finances. |
| `30-resources/` | Reference that applies across projects: standards, patterns, playbooks. Migrated corrections live here. Structure: `<L1 subject>/[<L2 topic>/]<note>.md`, no deeper than L2, hubs generated by `mycelia know hubs`. The folder is storage; the parent is the note's `parent:` (ADR-0012). New L1 or L2 folders are the operator's decision: raise an inbox ask. The one exception is a draft that adds a subject page under an area: approving that draft is the decision. A note with no known area that fits nowhere stays unfiled in the root, without a parent, with an ask (ADR-0011). |
| `40-archive/` | Finished or dormant. Move, don't delete — history is the point. |
| `daily/` | `YYYY-MM-DD.md`, one per day, agent-written. |

Existing resource notes are brought onto the note standard with `mycelia know migrate` (plan,
edit the plan, apply), never by a script or an agent editing `30-resources/` directly. It is the
one path that takes the ingester's lock, journals every write, keeps the earlier version in
`40-archive/notes/`, and refuses a change that breaks a link. Runbook:
[`docs/how-to/migrate-resources.md`](docs/how-to/migrate-resources.md).

## Writing back after doing work (ADR-0003)

When work happens in a `10-projects/` or `20-areas/` note, write the progress back into
that note as part of the work, not as a remembered afterthought — bump `updated:` and
record what happened, including decisions deferred, not just decisions taken.

Separately: if what you learned would help in a *different* project or area — a reusable
pattern, a gotcha, a corrected assumption — write or update a `30-resources/` note and
link it from the project/area note with `[[wikilink]]`. If it only describes what happened
in this one project, it stays local to that note; don't mirror it into `30-resources/`.
Corrections from the operator (`type: feedback`) always clear this bar.

This is a write-back rule, not a daily-logging requirement — `daily/` is unaffected and
stays optional per session. See `docs/adr/0003-session-writeback-protocol.md` for the full
reasoning.

## The estate registry

`control/estate.local.yaml` is the single source of truth for every automated job. **A job
that is not registered is invisible**, and invisible failures are the ones that last for
days. If you add, change, or retire a scheduled job anywhere, update the registry in the
same change.

The committed `control/estate.example.yaml` documents the schema and is the file to read
when you need to know what a field means. The `.local.` version is the operator's actual
estate and is never committed.

Schema, one entry per job:

| Field | Meaning |
|---|---|
| `id` | Unique, kebab-case. |
| `repo` | Path to the repo it operates on, written with `${roots}` placeholders. |
| `script` | Path to the runner, same placeholder rules. |
| `schedule` | Cron expression, matching the live crontab exactly. |
| `ledger` | Repo-relative committed file holding progress state, or `null`. |
| `gate` | Command that must pass before work may land, or `null` if none exists. |
| `commits` | Whether the job commits its own work. **`false` is a defect**, not a configuration — it means the job's output is lost on the next branch switch. Exception: a job whose every output is gitignored vault content or local state may declare `false` with a `note` saying so (ADR-0006). |
| `branch` | Branch it commits to. A dedicated branch is safer than `main`. |
| `log` | Path to its log file, same placeholder rules. |
| `tier` | `cheap` \| `standard` \| `deep`. Declared now, unused until the routing layer exists. |
| `max_silence_hours` | Health check flags the job if it has not run within this window. |
| `status` | `healthy` \| `degraded` \| `broken` — current known state, with a `note` explaining anything not healthy. |

## Framework vs. configuration — the boundary that matters most

Mycelia is a **framework other people install**. The operator's estate is a *configuration*
of it. These never mix.

**Committed (the framework):** vault structure, conventions, `scripts/lib/`, and
`control/*.example.yaml` — schema and documentation, using fictional jobs and
generic default areas.

**Local (the configuration):** `control/*.local.yaml`, `FEEDBACK.md`, logs, and **all vault
content**. The PARA directories ship with only a README; everything written into them stays
on the machine.

When you learn something from a real incident, commit the *lesson*, never the incident.
"A job that does not commit its own work will lose it to the next checkout" belongs in the
framework. Which repo it happened in, on what date, does not.

This repository is public and world-readable. Before writing anything, assume a stranger
will read it.

**Never commit:**
- Real names, email addresses, or usernames — including in paths like `/home/<user>/…`.
- Client, employer, or customer names. Refer to engagements by neutral alias
  (`side-business`, `client-a`), and keep the mapping in the gitignored roots file.
- Absolute filesystem paths. Use the `${home}` / `${repos}` / `${logs}` placeholders
  defined in `control/roots.example.yaml`.
- Credentials, tokens, hostnames, or internal URLs.

**Where machine-specific truth lives:** `control/roots.local.yaml`, gitignored. It is the
only file that maps placeholders to real directories. This keeps the registry publishable
*and* keeps the estate portable to another machine — the privacy constraint and the
portability win are the same change.

**When writing prose,** refer to the human as "the operator" and use they/them. Vault
*content* under `10-projects/`, `20-areas/`, etc. is the operator's own material and may
name whatever they choose; this rule governs the committed framework — README, CLAUDE.md,
`control/`, and `scripts/`.

## Writing runners

New workflow runners are TypeScript on Node (`src/`, gated by `task check:node`) and follow
the same rules below; Bash runners remain until #18; Python is reserved for data-analysis
tasks. See ADR-0007.

New runtime commands are subcommand groups of the one `mycelia` command (`src/mycelia.ts`,
the `package.json` bin, run as `npx mycelia <group> …`), not new Taskfile targets: Taskfile is
for installation only. `ingest-inbox` is an older name for
`mycelia capture draft`, and the `notion:*` targets go when the Notion pull is retired (#78).

Scripts in `scripts/` source `lib/common.sh`. The patterns below are not stylistic
preferences — each is derived from a failure mode that recurs in unattended agent work.

**Do:**
- `set -euo pipefail`, and validate inputs before doing anything.
- Resolve `claude` explicitly; cron does not source a shell profile.
- **One** unit of work per run, chosen by a *deterministic* rule ("the first unchecked item"),
  never "decide what is most valuable". Undirected agents drift.
  Exception: a capped batch in a deterministic order, where each item has its own gate,
  rollback and ledger record, counts as one unit per item (ADR-0006).
- Keep state in a **committed ledger** so a missed day costs nothing.
- Run a **gate** before landing anything. The gate is what licenses autonomy.
- On failure: revert the work, record the failure in the ledger, commit *the ledger only*, stop.
  A failed run should still leave a trace of why.
- Stage **named files only**. Never `git add -A` or `git add .`.
- If you change branches, restore the original branch before exiting.

**Do not:**
- Leave work uncommitted at exit. The next branch checkout destroys it silently, while the
  logs still read as success. This is the most expensive failure in unattended agent work.
- Swallow errors to keep cron quiet. Suppressing a non-zero exit removes the only alert
  channel a scheduled job has, and outages then last as long as nobody happens to look.
- Pipe through `tee` into a log the scheduler already redirects to — it duplicates every line.

## Working with the operator

- Assume high technical fluency — a senior engineer or architect. Skip basics.
- Report outcomes plainly. If something failed, say so with the evidence.
- Prefer landing work behind a gate over asking. Asking is the expensive path — it puts them
  back in the loop, which is the thing mycelia exists to prevent.
- When a decision genuinely is theirs, write it to `00-inbox/` as a note with a clear ask,
  rather than blocking on it.

## Two checkouts, two roles — do not conflate them

There is one framework repo (`github.com/<owner>/mycelia`), but the operator runs two
independent local clones of it with different jobs:

- **Framework-development checkout** — where framework changes happen: feature branches,
  ADRs, script changes, PRs back to the repo. Ordinary git-development hygiene applies here.
- **Second-brain checkout** — the operator's daily-use instance: stays on `main`, pulls
  framework updates, accumulates real vault notes and real `.obsidian/` state from actual
  Obsidian use. It is not expected to branch, and its Obsidian churn is normal, not a signal
  of anything wrong.

**In the framework-development checkout:** a local branch sitting behind an already-merged
`origin/main` (no local `main` yet, or local `main` stale) is routine, expected git state —
not evidence of repo confusion or something to investigate and narrate. Resolve it plainly:
fast-forward or create local `main` from `origin/main`, then move on. Do not treat "which
checkout/role am I in" as something to re-derive and explain each session — check `git
remote -v` and the branch name if genuinely unsure, decide once, and act.

**In the second-brain checkout:** `.obsidian/*` files being modified or untracked (besides
the committed `app.json`) is expected from normal use, not a git anomaly requiring
explanation. If `.gitignore` isn't catching a new one, that's a framework-level `.gitignore`
gap to fix (see the `.obsidian/` block above) — not something to narrate per session.

## Docs

Before you write or change docs, and before you open a pull request that changes behaviour, use the `trellis:document` skill. Without it, follow the [documentation standard](https://github.com/dkoenawan/trellis/blob/main/docs/reference/documentation-standard.md).
