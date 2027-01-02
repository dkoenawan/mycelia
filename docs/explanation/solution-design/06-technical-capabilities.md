# 6. Technical capabilities

| Part | | Capability | Provided by | Supports | Status |
|---|---|---|---|---|---|
| Vault | **T1** | Keep notes as plain files that git ignores | Folders, `.gitignore` | F1 to F13 | live |
| Notes | **T2** | Run a model with only that step's tools, through the agent provider | `src/notes`, Claude Agent SDK | F1 to F3, F5 | live |
| | **T7** | Search and read the vault in a separate context, and show where a note sits in the tree | `src/notes`, with its commands in `src/ask` | F1 to F3 | live |
| | **T3** | Fetch a page, never a private address | `src/notes` | F1, F3 | live |
| | **T4** | One run at a time, journalled, with rollback | `src/notes` | F1, F3 | live |
| | **T5** | Plan, draft and review notes, each under a parent | `src/notes` | F1, F3 | live |
| | **T15** | Research a thin capture on the web, off by default | `src/notes` | F1, F3 | partly |
| Note commands | **T6** | Check notes and their parents, and rebuild hubs | `src/notes`, with its commands in `src/migrate` | F1, F3 | live |
| Capture core | **T19** | Save, draft, show, change, move under another parent and decide captures the same way for every channel | `src/capture` | F1 | live |
| Notion connector | **T8** | Turn Notion rows into captures and write the outcome back | `integration/notion` | F1 | live |
| Goals | **T10** | Hold a conversation that can only save a draft | `src/goals`, Claude Code | F5 | live |
| | **T11** | Show, parse, check, link and sign off goals and focus, and refuse a draft that changed since it was shown | `src/goals`, `src/focus` | F5, F6 | live |
| Command | **T16** | One command for runtime features | `src/mycelia.ts` | F1 to F3, F5, F6 | partly |
| Install and registry | **T12** | Install, and check that an install works | Taskfile, `scripts/` | F12 | live |
| | **T17** | Create a note for each area on the operator's list | `scripts/` | F9 | live |
| | **T18** | Append what a run did to the day's note | `src/lib`, `scripts/lib` | F1, F13 | live |
| | **T13** | Know every scheduled job and say when one fails | `control/` registry | F13 | partly |
| Mycelia plugin | **T9** | Teach Claude, in a project and on the machine, to capture, review, ask, and set and draw the year's goals | `plugin/` | F1, F2, F5 | partly |
| Growth loop | **T14** | Find a project's gaps, research and plan | [#27](https://github.com/dkoenawan/mycelia/issues/27) | F4 | planned |
