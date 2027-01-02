# 4. Functional capabilities

**PARA is the frame, with a domain each for Projects, Areas, Resources and Archives. Vision says where to go, and Harness controls how the model helps the operator get there** ([D18 to D20](08-decisions.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-domains-dark.svg">
  <img alt="Vision steers projects. A project serves areas, uses resources and ends in the archives. The inbox feeds resources. The harness runs the agents that file notes, and that will help the vault grow. It will report failed jobs to the inbox." src="drawings/04-domains-light.svg">
</picture>

This lists what is built or planned. Which capabilities a second brain needs is still to be worked through. [File 06](06-technical-capabilities.md) says what is live.

| Domain | Looks after | Someone can | Goal it serves |
|---|---|---|---|
| **Vision** | Where the operator is heading, long term and short term | **F5** Set the year's goals | G5 |
| | | **F6** Choose the quarter's focus | G5 |
| | | **F7** Look back and adjust | G5 |
| **Projects** | Work that ends | **F8** Run a project | G2 |
| | | **F4** Find what a project lacks | G2 |
| **Areas** | A responsibility with no end | **F9** Keep an area | G3 |
| **Resources** | Knowledge, from capture to answer | **F1** Capture something as notes | G1, G6 |
| | | **F2** Ask the vault | G1 |
| | | **F3** Bring notes up to the standard | G1 |
| | | **F10** Correct something once | G1, G6 |
| **Archives** | What is finished or dormant | **F11** Retire what is finished | G4 |
| **Harness** (proposed) | How the model works for the operator: the install, the limits on agents and every scheduled job | **F12** Set up an install | G7 |
| | | **F13** Know what the jobs did | G7 |

## Vision

Today it holds the year and the quarter. A longer view is not designed yet.

### F5. Set the year's goals

**What it can do:** talk goals through, see each main goal as a chart, sign them off and trace them to notes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-set-the-years-goals-dark.svg">
  <img alt="Talk, save a draft, see it as a chart, sign it off." src="drawings/04-set-the-years-goals-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F5.1** | Draft goals in conversation, in the operator's Claude project or the terminal, saving only a draft | T9, T10, T11 |
| **F5.2** | Count goals only after sign-off, and keep replaced ones | T11 |
| **F5.3** | Show which notes serve a goal | T11, T16 |
| **F5.4** | Draw each main goal as a 9 × 9 chart from the saved draft, with its empty cells and each pillar's area ([D28](08-decisions.md)) | T9, T11 |
| **F5.5** | From a project, save over or sign off only the draft the operator was shown | T9, T11 |

**Also meets:** N1, N4, N5. **Patterns:** P6. Details: [how year goals work](../year-goals/overview.md) and [setting them from a project](../../how-to/set-the-years-goals.md).

### F6. Choose the quarter's focus

**What it can do:** mark each goal as focus, maintain or paused.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-choose-the-quarters-focus-dark.svg">
  <img alt="Propose a focus, edit it, confirm it." src="drawings/04-choose-the-quarters-focus-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F6.1** | Propose a status for every goal, from the last quarter | T11, T16 |
| **F6.2** | Count a focus only once confirmed | T11 |

**Also meets:** N1, N4, N5. **Patterns:** P6. Details: [quarterly focus](../../reference/quarterly-focus.md).

### F7. Look back and adjust

**What it can do:** review progress, flag stalls and set priority.

Not designed yet ([#39](https://github.com/dkoenawan/mycelia/issues/39), [#40](https://github.com/dkoenawan/mycelia/issues/40), [#41](https://github.com/dkoenawan/mycelia/issues/41), [#42](https://github.com/dkoenawan/mycelia/issues/42)). **Also meets:** N1, N4, N5.

## Projects

### F8. Run a project

**What it can do:** keep a project's notes, areas and progress together.

Today it is a hand-written note that agents write progress to, and that links to its captured notes. Linking it to areas is planned ([#29](https://github.com/dkoenawan/mycelia/issues/29)). No journey is designed yet. **Also meets:** N1. **Patterns:** P1, P2.

### F4. Find what a project lacks

**What it can do:** find a project's gaps, research them and draft a plan.

Not designed yet ([#27](https://github.com/dkoenawan/mycelia/issues/27)). **Also meets:** N1, N4, N5.

## Areas

### F9. Keep an area

**What it can do:** gather what is known about one part of life.

Today each area on the operator's list gets a note, which links to its captured notes. Proposing areas is planned ([#33](https://github.com/dkoenawan/mycelia/issues/33)). No journey is designed yet. **Also meets:** N1. **Patterns:** P1, P2.

## Resources

A first information architecture is live ([D11](08-decisions.md)). A note names the broader note it sits inside, up to an area ([D27](08-decisions.md)). A draft sets it on new notes, and a plan on old ones. Whether it is right is open ([issues](09-raid.md#issues)).

### F1. Capture something as notes

**What it can do:** turn something said, read or researched into filed, linked notes, once the operator approves them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-capture-something-as-notes-dark.svg">
  <img alt="Capture, plan, draft and check, then the operator reviews. Only what they approve is filed and linked." src="drawings/04-capture-something-as-notes-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F1.1** | Take captures from a Claude project, the terminal, the folder or, until it is retired, Notion, oldest first | T1, T8, T9, T19 |
| **F1.2** | Write one to five one-topic notes that add nothing to the capture, each checked by a separate review | T2, T3, T5 |
| **F1.3** | Fold a fragment into its owning note without changing a line | T5, T6, T7 |
| **F1.4** | Write all of one capture's changes, or none | T4 |
| **F1.5** | Leave what it cannot decide as an ask in the inbox, and go on | T4 |
| **F1.6** | File nothing until the operator approves that exact draft. They can also change or drop it ([D22](08-decisions.md)) | T4, T19 |
| **F1.7** | Keep the operator's own words apart from what research found | T9 |
| **F1.8** | Put each new note under the closest broader one, show its path in the draft, and let the operator change that without drafting again | T5, T6, T9, T19 |
| **F1.9** | Add a page for a new subject when nothing under the area fits, approved with the draft | T5, T6 |

**Also meets:** N1 to N6. **Patterns:** P1 to P5. Details: [how capture works](../capture.md) and [the ingest pipeline](../../reference/ingest-pipeline.md).

### F2. Ask the vault

**What it can do:** get a short answer that cites its notes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-ask-the-vault-dark.svg">
  <img alt="Ask, search in a separate context, then answer with citations." src="drawings/04-ask-the-vault-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F2.1** | Answer in a few lines and cite the notes used | T2, T7, T16 |
| **F2.2** | Read with no write or web tool | T2, T7 |
| **F2.3** | Refuse an answer that cites a note it could not see | T7 |
| **F2.4** | Show an idea's path from its area, its parent, and what is next to it and inside it | T7, T16 |

**Also meets:** N1, N4, N5. **Patterns:** P2, P3. Details: [the vault reader](../../reference/know-reader.md).

### F3. Bring notes up to the standard

**What it can do:** find and rebuild notes that break the [note standard](../../reference/note-format.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-bring-notes-up-to-the-standard-dark.svg">
  <img alt="Check, plan, edit the plan, apply it." src="drawings/04-bring-notes-up-to-the-standard-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F3.1** | Report each note that fails, or has no usable place in the tree | T6, T16 |
| **F3.2** | Change old notes only through an editable plan | T2, T4, T5 |
| **F3.3** | Keep the earlier version, and refuse to break a link | T4 |
| **F3.4** | Suggest a parent for each note and hub without one, and set the ones the operator leaves in the plan | T2, T4, T6 |

**Also meets:** N1, N2, N4, N5. **Patterns:** P2 to P5. Details: [migration](../../reference/know-migrate.md).

### F10. Correct something once

**What it can do:** keep a correction, and why, so it is never made twice.

Today agents write it as a note, by rule. Learning from what the operator trims is planned ([#34](https://github.com/dkoenawan/mycelia/issues/34)). No journey is designed yet. **Also meets:** N1.

## Archives

### F11. Retire what is finished

**What it can do:** move finished work out of the way with its history.

Today code archives replaced goals, earlier notes and used captures. Archiving a project with its outcome is not designed yet ([#14](https://github.com/dkoenawan/mycelia/issues/14)). **Also meets:** N1. **Patterns:** P1.

## Harness (proposed)

The controller for the model. Today it limits the agents that file notes, answer questions and talk goals through. Noticing failures, and helping the operator grow (F4, F7, F10), are planned.

### F12. Set up an install

**What it can do:** turn a clone into the operator's own second brain.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-set-up-an-install-dark.svg">
  <img alt="Run the install, get local settings, edit them, then check the install." src="drawings/04-set-up-an-install-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F12.1** | Create only the settings that are missing | T12 |
| **F12.2** | Say what is wrong with an install | T12 |
| **F12.3** | Keep settings and notes out of the repository | T1 |

**Also meets:** N1. Details: [the README](../../../README.md#install).

### F13. Know what the jobs did

**What it can do:** see what ran, and hear when a job fails.

Today there is a hand-kept registry and a daily note. The health check and digest are on the [roadmap](../../../README.md#roadmap), not designed yet. **Also meets:** N1, N5, N6.
