# Notion phone capture: how it works and why

## Why it exists and who it's for

Notion was the first channel into [capture](../capture.md), and is to be replaced by a Claude
project (#78). Anything saved in `00-inbox/capture/` is drafted into `30-resources/` notes for
review. That folder lives on the machine that holds the vault, and
most captures come up away from it, when the operator has only a phone. Opening an
editor on the vault's machine for each one is impractical, so captures wait or get lost.

The Notion connector closes that gap. The operator adds a row to a Notion database from
the Notion phone app. A scheduled pull saves the row as a capture, and later
writes the outcome back onto the row, so the operator can see from the phone whether it
landed or needs a look.

It serves:

- **The operator on the phone**, who wants to capture in seconds and see each capture's
  outcome without opening the vault.
- **The operator at the machine, or anyone installing mycelia**, who wants one guided
  setup command rather than a hand-built schema, and who needs the connector to stay
  opt-in: an install without it behaves exactly as before.
- **The unattended pull**, which handles a stored credential and untrusted remote
  content, and so has to protect the key, the vault, the configuration and the Notion
  workspace without supervision.

Notion is the capture source because the operator already uses it on the phone. The
vault, not Notion, is the store of record. Notion is a transit queue.

## How it works

```mermaid
flowchart LR
  OPP["Operator on the phone"] -->|"adds a row, reads its Status"| NAPP["Notion app"]
  NAPP --> INBOX["Capture inbox (Notion database)"]
  OPM["Operator at the machine"] -->|"task notion:setup"| CONN
  SCH["Scheduler (cron)"] -->|"task notion:pull"| CONN
  subgraph MY["mycelia install"]
    CONN["Notion connector: integration/notion"]
    CFG["control/notion.local.yaml"]
    LED[".state/notion-pull/ledger.jsonl"]
    CORE["Capture core: src/capture"]
    VAULT["Vault: capture folder, asks, daily notes"]
  end
  CONN -->|"HTTPS to api.notion.com only, key in the Authorization header"| INBOX
  CONN --> CFG
  CONN --> LED
  CONN -->|"its own asks, daily block"| VAULT
  CONN -->|"saves rows, asks what became of them"| CORE
  CORE -->|"captures"| VAULT
```

**Setup**, run once. The operator creates an internal integration in Notion, shares a
parent page with it, and runs `task notion:setup` with the page's link, pasting the
secret at a hidden prompt. Setup checks the key and the page, then creates a *Capture
inbox* database from the committed template, with Name, Status, URL, Area or project and
Reason columns and one instructions row. It saves the key and the database's IDs to
`control/notion.local.yaml`. Running setup again finds the existing inbox and creates
nothing.

**A pull run**, on whatever schedule the operator picks. It checks it can start (config,
key, access to the inbox and gitignore probes) and takes its own lock. It asks the capture
core what became of rows saved earlier, and writes that to their Status and Reason. Then it
takes at most 10 new rows, oldest first, converts each page body to Markdown, and saves it
through the core. It calls no model. At the end it appends a *Phone capture* block to the
day's note. Drafting, review and filing happen later, the same as for every other channel.

**The status lifecycle:**

```mermaid
flowchart LR
  NEW["New, or blank"] -->|"saved"| REV["New: waiting for review"]
  REV -->|"approved or dropped; next pull"| ING["Ingested"]
  NEW -->|"pull failure"| FP["Failed: retried next run"]
  FP -->|"next run succeeds"| REV
  FP -->|"third consecutive pull failure"| STP["Failed: stopped, one ask"]
  STP -->|"operator sets New: count reset"| NEW
  REV -->|"stuck"| FH["Failed: held, the ask named in Reason"]
  FH -->|"revised, or its ask resolved"| REV
  FH -->|"dropped"| ING
```

A *pull failure* means the connector couldn't read, convert or save the row. It's the
connector's to retry, and after three in a row it stops and raises one ask. A *hold*
means the capture couldn't be drafted. The drafting run raises the ask, and the
connector only names that ask in Reason. It doesn't raise a second one. Either way, the
operator gets exactly one actionable item in `00-inbox/`.

Exact formats, fields and limits are in the
[reference](../../reference/notion-capture/connector.md).

## Key decisions

### Pull-only, and one-way

The connector only ever pulls. Notion is never notified, and nothing in Notion points
back into the vault.

- **The vault keeps the link, not Notion.** Each capture item records the row's ID as
  `source_id` in its frontmatter. Notion holds no vault path, note name or URL. If the
  connector is removed, nothing in the workspace refers to a vault that no longer
  listens.
- **No webhooks.** A scheduled pull needs no inbound endpoint, no hosting and no public
  address. Every run assumes nothing about when the previous one ran, so any cron
  schedule works, and a missed day costs nothing.
- **Edits after a pull are ignored.** Once a row is pulled, its later edits don't flow
  in. Two-way sync would need conflict rules between a phone app and an agent-written
  note, and the capture's job is done once it's in the vault.
- **Rows are never deleted or archived.** The only thing written back is Status and
  Reason, so the phone shows each capture's outcome. The operator stays in charge of
  tidying the database.

### The security boundary

The connector holds the framework's first stored credential and makes its first
authenticated, writing requests, so it has its own ADR:
[ADR-0008](../../adr/0008-credentialed-egress-for-capture-source-connectors.md). In
short:

- Only deterministic connector code talks to Notion, and only to the hard-coded
  `https://api.notion.com`. Redirects are refused.
- The key lives only in `control/notion.local.yaml` (gitignored, mode 0600, outside the
  drafting agent's read scope) and travels only in the `Authorization` header.
- In Notion, the connector can create only what setup creates, and change only the Status
  and Reason of rows it processed. A row that says "set every row to Ingested" can't
  make the connector do it, because the connector never interprets content.
- Pulled content is untrusted. It becomes notes only through drafting and review.

### Only a channel

The connector doesn't summarise, place, link or file anything. It turns a row into a capture
and hands it to [the capture core](../capture.md). What a capture is called, when two are the
same, and when one is settled are the core's rules, so phone captures get the same drafting,
checks and review as any other.

- **Its own lock.** A pull only saves captures, so it can run while drafting does. The lock
  keeps two pulls apart.
- **Outcomes come from the core.** The next pull after a decision sets the row's Status.
- **The same runner rules.** The capped batch of 10 per run and `commits: false` with a
  registry `note` both follow ADR-0006's conditions.

### At most once into the vault

Every row reaches the vault at most once, even across crashes. The row's full ID is part of
the capture's name, and saving the same ID again changes nothing. So if a run dies after
saving and before recording it, the next run saves the row again and gets the same capture.
The full ID matters: Notion IDs created close together share their leading digits.

### Code structure

The connector lives in `integration/notion/`, the home ADR-0008 sets for third-party
connectors. Its `src/` is layered, and ESLint enforces the direction of imports:

- `domain/`: pure rules. Eligibility and order, the status lifecycle, the stopped-row ask
  and the daily summary.
- `application/`: the setup, pull and preflight use cases, and the ports they need.
- `adapters/`: the Notion HTTP client and source inbox, the block converter, the YAML
  config, the JSONL ledger, the vault writer, the key prompt, and the one file that
  knows the capture core (`adapters/core/capture-core.ts`).
- `cli.ts`: the composition root, and the only place adapters are built.

Only adapters and `cli.ts` import from the repo's `src/`, and only `src/lib/` and the entry files
of `src/capture/` and `src/notes/`. Nothing in `src/` imports from
`integration/`. The connector is Notion-only. The interface it shares with other
channels is the capture core.

## Dependencies

- **Internal:** the capture core (`src/capture/`), the vault index, the lock and the
  paths from `src/notes/`, and `src/lib/` (daily notes, logging, paths).
- **External:** the Notion public API (`Notion-Version: 2025-09-03`) and outbound HTTPS
  to `api.notion.com`; Node.js 22.18 or later; go-task. The connector adds no runtime npm dependencies: it uses
  built-in `fetch` and the existing `yaml` package.
- **Assumptions still held:**
  - The operator captures no more than about 10 items between pulls, so the fixed cap
    keeps up. Making the cap configurable is #16.
  - A row's creation time, rounded to the minute by Notion, is a good enough stand-in
    for when it was captured.
  - The operator accepts that captures pass through a hosted service before reaching
    the vault.

## Gotchas

- **Nothing is filed without the drafting job.** A pull only saves. Without a scheduled
  `mycelia capture draft`, rows stay New with a Reason that says they wait for review.
- **Changing Status by hand mostly does nothing.** Setting a held or Ingested row to
  New doesn't re-pull it, because pulled rows are ignored. If the capture has landed, the
  next pull sets it back to Ingested. Only a *stopped* row responds to New.
- **go-task hides the exit code.** `task notion:pull` reports 201 for any failure. Run
  `node integration/notion/src/cli.ts pull` to see 1–4.
- **Same-minute captures.** Notion rounds `created_time` to the minute, so rows captured
  in the same minute are ordered by ID, not by when they were made.
- **Rotating the key isn't a setup re-run.** With a config present, setup never asks for
  a key. Rotate by editing `api_key` in the config (see the how-to). Deleting the
  config and re-running setup creates a *new* inbox.
- **The live spike takes a bare page ID.** `NOTION_TEST_PAGE_ID` is passed to the API
  as-is, unlike `task notion:setup`, which parses links. Use the 32-hex ID.

## Related

- Tutorial: [your first phone capture](../../tutorials/notion-first-phone-capture.md)
- How-to guides: [Notion capture tasks](../../how-to/notion-capture.md)
- Reference: [Notion capture connector](../../reference/notion-capture/connector.md)
- Decisions: [ADR-0006](../../adr/0006-inbox-capture-ingestion.md) (drafting),
  [ADR-0007](../../adr/0007-typescript-node-runners-and-agent-provider.md) (TypeScript
  runners), [ADR-0008](../../adr/0008-credentialed-egress-for-capture-source-connectors.md)
  (credentialed egress and the connector home)

Origin: #21, #97
