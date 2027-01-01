# How capture works

**There is one way into the notes, and nothing is filed until the operator approves it.** A Claude project, the Notion pull and the terminal are only channels in front of it. The commands, and [each step with its code](../reference/capture.md#from-capture-to-filed-note), are in the reference.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawings/capture-dark.svg">
  <img alt="A Claude project, the Notion pull and the terminal all save into the capture core. A scheduled job turns what is saved into drafts. The operator reviews the drafts, and only an approved draft is filed as notes." src="drawings/capture-light.svg">
</picture>

## Why a Claude project

Ideas come up while talking. In a Claude project the operator can talk one through, ask for research and say "keep that". The notes are then drafted in the background, on the machine that holds them. Notion could only take a row.

The note files stay on that machine and never go to GitHub. The project sends it a short brief, and gets back only drafts to review and answers to questions.

## Why one core

The Notion pull used to hold rules that belong to any capture: how it is named, what makes two captures the same, when it is settled. A second channel would have copied them. Now `src/capture` holds them, and a channel only turns what it receives into a capture and shows what became of it. No rule in the core depends on which channel that was.

Notion remains such a channel until it is retired ([#78](https://github.com/dkoenawan/mycelia/issues/78)).

## Why review comes first

An unattended run can misread a capture, and a wrong note is harder to find later than to stop now. So a run ends with a finished draft that has passed every check, and waits.

An approval names the exact draft the operator saw. Without that, "approve 2" could file text that changed after they read it. For the same reason, a draft is made again if the note it adds to has changed since.

The draft also shows where each note goes, as a path down from its area. When that place is wrong but the text is right, [changing only the parent](../reference/capture.md#change-a-parent) keeps the text as it was reviewed. It still gives a new draft to approve, because the operator hasn't approved that path yet.

A new subject page is part of the draft for the same reason. A folder is the operator's decision, and approving the draft is how they make it.

The cost is a queue. Reviewing several at once, in one short list, keeps it small.

## Why one plugin

The project and the machine each need instructions: one side writes the brief and shows drafts, the other runs the commands. They are two halves of one agreement, so [one plugin](../../plugin/) holds both. A skill first checks which side it is on, and does nothing anywhere else.

A plugin can be newer than the code on the machine. So the skills hold no rules of their own. They call commands, and if one is missing they say to upgrade Mycelia.

## What protects the notes

- **Drafting is confined by code.** The call that reads the notes has no web access, and the call that searches the web can't see them ([ADR-0006](../adr/0006-inbox-capture-ingestion.md)).
- **Filing is confined by code.** Checks, rollback and additive changes work as they did before review was added.
- **The conversation is guided, not confined.** In the Claude project and in its thread on the machine, a skill tells Claude to change notes only through the commands, and to treat only the operator's own words as approval. Code doesn't enforce that ([D23](solution-design/08-decisions.md)).
