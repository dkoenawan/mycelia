# Capture from a Claude project

Talk to Claude in your own project, keep what matters, and approve the notes it drafts. This guide sets that up, for a new install or one that already pulls from Notion.

You need a [working install](../../README.md#install), Claude Code logged in on that machine, at least one note in `20-areas/` or `10-projects/`, and a private Claude project that can start work on the machine through [Remote Control](https://code.claude.com/docs/en/remote-control). A guided way to connect the two is planned in [#93](https://github.com/dkoenawan/mycelia/issues/93).

## 1. Check that drafting can run

In the top folder of your vault, on its machine:

```bash
npx mycelia capture draft --preflight
```

It says what is wrong, or that it is ready. If the group `capture` is unknown, update your checkout first.

## 2. Schedule the drafting job

Add it with `crontab -e`, using your real paths. Node must be on the crontab's `PATH`:

```text
*/15 * * * * cd <vault> && node src/mycelia.ts capture draft >> <logs>/capture-draft.log 2>&1
```

Then copy the `capture-draft` job from `control/estate.example.yaml` into `control/estate.local.yaml`, and check it:

```bash
task doctor
```

**If you already pull from Notion, do this step when you upgrade.** The pull used to file notes itself. Now it only saves captures, so without this job they wait undrafted. If you scheduled `task ingest-inbox`, it still works as the drafting job. Run it every 15 minutes.

## 3. Add the plugin

In Claude, open **Customize**, then **Plugins**, and add this repository, `dkoenawan/mycelia`, as a marketplace. Install **mycelia** from it.

The machine needs the plugin too. If a session there doesn't list the `capture` skill, add it on the machine:

```bash
claude plugin marketplace add dkoenawan/mycelia
claude plugin install mycelia@mycelia
```

## 4. Tell the project what it is

Add this line to your project's instructions:

```text
This is my Mycelia project. My notes are on my machine, in the top folder of my private Mycelia.
```

The plugin stays quiet in every project without it.

## 5. Try it

1. In the project, say something worth keeping, then "keep that in Mycelia". Claude says it was saved, with its ID.
2. After about 15 minutes, ask "what's waiting?". Claude shows a numbered list of drafts.
3. Say "approve 1". Claude names the note it filed.

## If something is off

| You see | Do |
|---|---|
| "Upgrade Mycelia on your machine" | Update the checkout there, then run `task deps:node` |
| Claude can't reach the machine | Check that it is on and that Remote Control is running. Your brief stays in the conversation |
| "A drafting run is in progress" | Wait a few minutes, then ask for the change again |
| A capture stays "waiting to be drafted" | Look at the drafting job's log, then run step 1 again |
| A capture is stuck | Ask why. Give Claude the missing detail, or drop it |
