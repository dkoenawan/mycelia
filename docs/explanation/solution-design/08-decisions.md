# 8. Decisions

Rows D1 to D11 keep the number, status and date of the record they link to.

| | Chosen | Rejected | Why | What it costs | Status |
|---|---|---|---|---|---|
| **D1** | [go-task runs install steps](../../adr/0001-install-and-update-tooling.md) | Plain bash, just, make | Works across operating systems | One more thing to install | Accepted 2026-08-03 |
| **D2** | [Settings stay local YAML in one clone](../../adr/0002-framework-instance-separation.md) | Hand-edited settings in note frontmatter, a repository per instance | Obsidian can rewrite frontmatter, and a second repository was ruled out | A change that breaks the settings needs an upgrade note | Accepted 2026-08-03 |
| **D3** | [Write progress back into the note worked on, and reusable lessons into resources](../../adr/0003-session-writeback-protocol.md) | Copy everything to resources, or log it daily | Keeps resources curated | A judgement call every session | Accepted 2026-08-17 |
| **D4** | [Releases are SemVer tags pushed by hand](../../adr/0004-release-versioning-policy.md) | CalVer, automated releases, one version for release and settings | Releases and the settings format break on different schedules | Release notes written by hand | Accepted 2026-08-19 |
| **D5** | [A generic list of areas that each operator edits](../../adr/0005-default-areas-taxonomy-and-bootstrap.md) | Committed area notes, advice only, the operator's own areas as default | Areas are personal | The note generator must follow the note format | Accepted 2026-09-27 |
| **D6** | [Ingest only the capture folder, with no call that can both read the vault and reach the web](../../adr/0006-inbox-capture-ingestion.md) | A frontmatter marker, a top-level folder, an agent with web access | A hostile capture cannot send data out | Fetching and writing stay in code | Accepted 2026-10-10, amended since |
| **D7** | [TypeScript run straight by Node, behind a provider seam](../../adr/0007-typescript-node-runners-and-agent-provider.md) | A build step, a loader, Python, bash | One typed language, the operator's choice | Node is one more thing to install | Accepted 2026-10-10 |
| **D8** | [Only connector code holds a source's key](../../adr/0008-credentialed-egress-for-capture-source-connectors.md) | Giving an agent a Notion tool, a vendor SDK | Keeps the ingester's containment | The framework now stores a key | Accepted 2026-10-17 |
| **D9** | [Goal setting is a confined Claude Code conversation](../../adr/0009-interactive-goal-setting-session-outside-the-agent-provider-seam.md) | A project skill, a chat loop of single calls | A real conversation, limited by code | Tied to Claude Code's flags | Accepted 2026-11-14 |
| **D10** | [Taskfile installs, one `mycelia` command runs](../../adr/0010-taskfile-install-only-and-the-mycelia-command.md) | A task or a binary for each feature | One place to find commands | Two ways to run things until [#47](https://github.com/dkoenawan/mycelia/issues/47) | Accepted 2026-11-14 |
| **D11** | [One parent per note, at most two folder levels](../../adr/0011-note-standard-and-resource-structure.md) | Tags, links everywhere, a deep tree, hand-written hubs | Code can check it, and reads stay bounded | Filing needs a branch to exist | Accepted 2026-12-01, amended since |
| **D12** | Two domains, Knowledge and Goals, over one vault structured by PARA | A third for the registry and runner rules (proposed) | Each looks after one thing from start to end (proposed) | The registry has no domain of its own | Replaced by D18, 2026-12-24 |
| **D13** | [Capture moves to briefs of what a Claude Duet session decided, and the Notion ingester is retired after](https://github.com/dkoenawan/mycelia/issues/74) | Not recorded | Not recorded | A capture skill and a handoff to build | Agreed 2026-12-14 |
| **D14** | Capture work comes before the self-growing loop | The loop first | The loop needs good notes to build on (proposed) | The growth loop (F4) waits | Agreed 2026-12-24 |
| **D15** | Trellis advances code projects, and builds Mycelia itself | Keeping it in Mycelia's scope | That is Trellis's job | Two systems to run (proposed) | Agreed 2026-12-24 |
| **D16** | No terminal app | Building the design in `handoff/` | Claude's own apps already give a place to work (proposed) | The design goes unused | Proposed 2026-12-23 (proposed) |
| **D17** | Information architecture comes before capture, which comes before the loop | Capture first | It is the fundamental thing to solve | New capture work waits for the structure (proposed) | Agreed 2026-12-24 |
| **D18** | PARA frames the whole design. A domain for each of its four parts is a suggestion (proposed) | Two domains, Knowledge and Goals (D12) | Those two are only a part of the second brain | More domains, some with little built (proposed) | Agreed 2026-12-24 |
| **D19** | A Vision domain stands above PARA, for the long and the short term | Calling it Direction, or filing goals under a PARA domain | Vision is the operator's word for it | Nothing holds a view longer than a year yet | Agreed 2026-12-24 |
| **D20** | A Harness domain runs beneath PARA: the controller through which the model helps the operator grow | Calling it Estate, a list of jobs only | It controls how the model helps, and does not just list jobs | The registry's files keep the name estate | Proposed 2026-12-24 (proposed) |

The rule that a note says only what its capture says, and the types of note, are amendments inside D11.
