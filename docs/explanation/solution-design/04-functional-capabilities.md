# 4. Functional capabilities

This is the target, within the [constraints](02-problem-and-goals.md#constraints). [File 06](06-technical-capabilities.md) says what exists today. The split into two [domains](https://github.com/dkoenawan/trellis/blob/main/docs/reference/solution-design-standard.md#what-counts-as-a-domain) is a suggestion (proposed, [D12](08-decisions.md)).

| Domain | Looks after | Someone can | Goal it serves |
|---|---|---|---|
| **Knowledge** (proposed) | A piece of knowledge, from capture to answer | **F1** Capture something as notes | G1 |
| | | **F2** Ask the vault | G1, G3 |
| | | **F3** Bring notes up to the standard | G1 |
| | | **F4** Grow an area toward a project | G3 |
| **Goals** (proposed) | A goal, from setting it to reviewing it | **F5** Set the year's goals | G2 |
| | | **F6** Choose the quarter's focus | G2 |
| | | **F7** Look back and adjust | G2 |

No capability serves G4 alone: see [N5](07-non-functional-requirements.md).

## Knowledge (proposed)

### F1. Capture something as notes

**What it can do:** turn text, a link or a phone capture into filed, linked notes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-capture-something-as-notes-dark.svg">
  <img alt="Capture, plan, draft and review, then file the note or raise an ask." src="drawings/04-capture-something-as-notes-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F1.1** | Take captures from folder or phone (until [D13](08-decisions.md)), oldest first | T1, T8 |
| **F1.2** | Write one to five one-topic notes that add nothing to the capture | T2, T3, T5 |
| **F1.3** | Fold a fragment into its owning note without changing a line | T5, T6, T7 |
| **F1.4** | Write all of one capture's changes, or none | T4 |
| **F1.5** | Turn what it cannot decide into an ask | T4 |
| **F1.6** | Turn a session brief from Claude Duet into notes (planned) | T9 |

**Also meets:** N1 to N5. **Patterns:** P1, P2, P3. Details: [the ingest pipeline](../../reference/ingest-pipeline.md).

### F2. Ask the vault

**What it can do:** get a short answer that cites its notes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-ask-the-vault-dark.svg">
  <img alt="Ask, search in a separate context, then answer with citations." src="drawings/04-ask-the-vault-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F2.1** | Answer in a few lines and cite the notes used | T2, T7, T16 |
| **F2.2** | Read with no tool that writes or reaches the web | T2, T7 |
| **F2.3** | Refuse an answer that cites a note it could not see | T7 |

**Also meets:** N1, N4, N5. Details: [the vault reader](../../reference/know-reader.md).

### F3. Bring notes up to the standard

**What it can do:** find notes that break the [note standard](../../reference/note-format.md), and rebuild them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-bring-notes-up-to-the-standard-dark.svg">
  <img alt="Check, plan, edit the plan, apply it." src="drawings/04-bring-notes-up-to-the-standard-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F3.1** | Report each note that does not meet the standard | T6, T16 |
| **F3.2** | Rebuild the branch hubs, changing only the generated list | T6 |
| **F3.3** | Change old notes only through an editable plan | T2, T4, T5 |
| **F3.4** | Keep the earlier version, and refuse a change that breaks a link | T4 |

**Also meets:** N1, N2, N4, N5. **Patterns:** P1, P2. Details: [migration](../../reference/know-migrate.md).

### F4. Grow an area toward a project

**What it can do:** find what a project still needs, research it, plan, and propose new areas ([#33](https://github.com/dkoenawan/mycelia/issues/33)).

Not designed yet ([#27](https://github.com/dkoenawan/mycelia/issues/27)). **Also meets:** N1, N4, N5.

## Goals (proposed)

### F5. Set the year's goals

**What it can do:** talk the goals through, sign them off and trace them to notes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-set-the-years-goals-dark.svg">
  <img alt="Talk, save a draft, edit it, sign it off." src="drawings/04-set-the-years-goals-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F5.1** | Draft goals in a conversation that saves only a draft | T10, T11 |
| **F5.2** | Count goals only after sign-off, and keep the ones replaced | T11 |
| **F5.3** | Tell errors, which block, from warnings, which do not | T11 |
| **F5.4** | Check the links between goals and notes, and show the trace | T11, T16 |

**Also meets:** N1, N4, N5. **Patterns:** P4. Details: [how year goals work](../year-goals/overview.md).

### F6. Choose the quarter's focus

**What it can do:** mark each pillar and secondary goal as focus, maintain or paused.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/04-choose-the-quarters-focus-dark.svg">
  <img alt="Propose a focus, edit it, confirm it." src="drawings/04-choose-the-quarters-focus-light.svg">
</picture>

| | It must | Also needs |
|---|---|---|
| **F6.1** | Propose a status for every goal, carried over from the last quarter | T11, T16 |
| **F6.2** | Count a focus only after the operator confirms it | T11 |
| **F6.3** | Treat a paused goal as a choice, never as behind | T11 |

**Also meets:** N1, N4, N5. **Patterns:** P4. Details: [quarterly focus](../../reference/quarterly-focus.md).

### F7. Look back and adjust

**What it can do:** review a quarter or year, hear when a goal stalls, and let goals set priority.

Not designed yet ([#39](https://github.com/dkoenawan/mycelia/issues/39), [#40](https://github.com/dkoenawan/mycelia/issues/40), [#41](https://github.com/dkoenawan/mycelia/issues/41), [#42](https://github.com/dkoenawan/mycelia/issues/42)). **Also meets:** N1, N4, N5.
