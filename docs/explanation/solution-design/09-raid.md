# 9. RAID

Risks, assumptions, issues and dependencies. Decisions are in [08-decisions.md](08-decisions.md).

## Risks

- A hostile capture can still skew one note or its filing (accepted in D6).
- Web research for thin captures has not been run against a live model.
- The overlap threshold between notes is a guess, and any overlap fails the note check.
- A Claude Code release can change the flags goal setting relies on.

## Assumptions

- One operator runs each install.
- Claude Code is installed and logged in wherever a run happens.
- Word matching is enough to search the vault, with no embeddings.

## Issues

- No health check yet, so failures are not pushed and G4 is not met.
- The note model and the ingester import each other ([#86](https://github.com/dkoenawan/mycelia/issues/86)).
- The Notion ingester is still live although it is to be retired ([#78](https://github.com/dkoenawan/mycelia/issues/78)).
- If D15 and D16 are accepted, the README's scope and roadmap need changing (proposed).
- The README's roadmap has a daily digest and model routing, which no capability covers, and the job registry has none of its own.
- The README says notes are plain Markdown in git, with history. `.gitignore` keeps them out of git.
- [Pull request #87](https://github.com/dkoenawan/mycelia/pull/87) adds settings for an earlier Trellis runner. Closing it is suggested (proposed).
- Old records and working notes stay outside the four folders until [the second onboarding step](https://github.com/dkoenawan/trellis/issues/12).

## Dependencies

- A Claude subscription and Claude Code, or an API key.
- The Notion API, until the connector is retired.
- Node.js, go-task and git, and python3 with PyYAML to create area notes.
- [#75](https://github.com/dkoenawan/mycelia/issues/75) to [#77](https://github.com/dkoenawan/mycelia/issues/77) before capture can move off Notion.
