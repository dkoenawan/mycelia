# Docs map

Start with [the solution design](explanation/solution-design/02-problem-and-goals.md): what Mycelia is for, what it can do and what was decided. Its nine files are in [explanation/solution-design](explanation/solution-design/).

| Folder | Holds |
|---|---|
| [tutorials](tutorials/) | A first run: [phone capture](tutorials/notion-first-phone-capture.md) |
| [how-to](how-to/) | One task, such as [capture from a Claude project](how-to/capture-from-a-claude-project.md) or [set the year's goals](how-to/set-the-years-goals.md) |
| [reference](reference/) | What is true now |
| [explanation](explanation/) | Why it is this way |
| [adr](adr/), briefs, findings, research, sessions, trails | Old records, until [the second onboarding step](https://github.com/dkoenawan/trellis/issues/12) |

## By layer

| Layer | Docs | Last change | Date |
|---|---|---|---|
| Know (note standard, `mycelia know`) | [note-format](reference/note-format.md), [know-reader](reference/know-reader.md), [know-migrate](reference/know-migrate.md), [migrate runbook](how-to/migrate-resources.md), [reader as SDK tools](research/know-reader-as-sdk-tools.md), [ADR-0011](adr/0011-note-standard-and-resource-structure.md), [ADR-0012](adr/0012-parent-in-each-note.md) | #115 | 2026-12-31 |
| Quarterly focus (`mycelia focus`) | [quarterly-focus](reference/quarterly-focus.md) | #38 | 2026-12-08 |
| Capture (`mycelia capture`, the plugin) | [how capture works](explanation/capture.md), [capture](reference/capture.md), [set it up](how-to/capture-from-a-claude-project.md) | #90 | 2026-12-24 |
| Ingest (full, reviewed notes; research and folding) | [ingest-pipeline](reference/ingest-pipeline.md), [ADR-0006](adr/0006-inbox-capture-ingestion.md), [note-evaluation](reference/note-evaluation.md) | #96 | 2026-12-24 |
| CLI | [mycelia-command](reference/mycelia-command.md) | #122 | 2027-01-02 |
| Goals (year goals, traceability, `mycelia goals`, the plugin) | [set the year's goals](how-to/set-the-years-goals.md), [year-goals format](reference/year-goals/format.md), [how year goals work](explanation/year-goals/overview.md) | #122 | 2027-01-02 |
| Privacy gate | [privacy-test](reference/privacy-test.md) | #24 | 2026-12-06 |
