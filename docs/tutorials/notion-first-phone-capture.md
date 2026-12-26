# Tutorial: your first phone capture

In this tutorial you connect mycelia to Notion, capture a note on your phone, and watch
it arrive in the vault as a linked resource note once you approve it. It takes about fifteen minutes. At the
end you'll have a working *Capture inbox* in Notion and you'll have seen one capture go
through end to end.

You'll run each step by hand. Scheduling comes afterwards. Notion capture will be retired in
favour of [a Claude project](../how-to/capture-from-a-claude-project.md).

## Before you start

You need:

- a mycelia checkout where `task install` and `task deps:node` have run, with
  [go-task](https://taskfile.dev/installation/) and Node.js 22.18 or later
- Claude Code installed and logged in on this machine, which drafting uses
- at least one note in `20-areas/` or `10-projects/` (run `task bootstrap-areas` if you
  have none)
- a Notion account, and the Notion app on your phone
- outbound HTTPS to `api.notion.com`

Check that drafting is ready:

```bash
npx mycelia capture draft --preflight
```

If that fails, fix what it reports first. A phone capture is drafted like any other.

## 1. Create a Notion integration

1. In Notion, open **Settings**, then **Connections**, then **Develop or manage
   integrations**.
2. Create a new **internal** integration for your workspace. Name it something you'll
   recognise, such as *mycelia*.
3. Give it the capabilities to **read content**, **update content** and **insert
   content**.
4. Copy the integration's **secret**. You'll paste it once, in step 3. Don't put it in a
   file or a note.

## 2. Share a page with the integration

The connector can create its database only under a page your integration can see.

1. Create a page called *Capture* (any name works).
2. Open the page's **...** menu, choose **Connections**, and add your integration.
3. Open **Share** and choose **Copy link**. Keep the link for the next step.

## 3. Run setup

From the root of your checkout, run setup with the page link in quotes:

```bash
task notion:setup -- "<the link you copied>"
```

When it asks for `Notion integration secret (input hidden):`, paste the secret and press
Enter. Nothing shows as you paste. That's expected.

You should see a line like:

```
Created the source inbox "Capture inbox" (database …, status as status); settings saved to control/notion.local.yaml. …
```

Back in Notion, the *Capture* page now holds a database called **Capture inbox**, with
one row: *How to capture (read me)*. Open that row and read it. It's written for you on
your phone.

Run setup again:

```bash
task notion:setup -- "<the link you copied>"
```

This time it says **Already set up** and names the same database. Setup never creates a
second inbox.

## 4. Check the pull is ready

```bash
task notion:pull:preflight
```

You should see `preflight ok: source inbox (database …) reachable`.
The preflight changes nothing, so you can run it as often as you like.

## 5. Capture something on your phone

1. Open the Notion app and go to **Capture inbox**.
2. Add a row. Give it a title, such as *Agentic workflows*.
3. Open the row and write a few sentences in its page, such as: *An agent that plans first
   makes fewer wrong turns. Ask it for the plan, correct the plan, then let it work. Keep
   each step small enough to check. When a step fails, fix the plan before trying again.*
4. Optionally, paste a link into the **URL** column, and put the name of one of your
   area notes (for example `career`) in **Area or project**.

Leave **Status** alone. A new row starts as **New**, which means "waiting to be pulled".

Give the app a moment to sync.

## 6. Pull it into the vault

On the machine, run one pull:

```bash
task notion:pull
```

The log shows the row being **saved**. In Notion, its Status is still **New**, and its Reason
says `saved in Mycelia, waiting for your review`.

## 7. Draft it, and approve the draft

```bash
npx mycelia capture draft
```

It takes a few minutes, because Claude reads your capture, decides where it belongs and checks
its own draft. Then look at the result:

```bash
npx mycelia capture status
```

You see your capture with its ID, the note it would become, and a line that says
`approve with <id>@<draft>`. Nothing has been filed yet. If it says `stuck` or `the last try failed`
instead, it gives the reason: run the draft command again, or drop the capture with
`npx mycelia capture decide --drop <id>` and try a fuller one. If you're happy with the draft,
approve it:

```bash
npx mycelia capture decide --approve <id>@<draft>
```

It says `landed`, with the name of the new note.

## 8. See where it went

- **In `30-resources/`**: there's a new note for your capture, linked from the area or
  project it fits.
- **In `40-archive/capture/`**: the original capture item is there, named
  `notion-agentic-workflows-<32 hex characters>.md`. Open it to see what the connector
  wrote: frontmatter with `source: notion`, the row's ID as `source_id`, and the time
  it was captured, then your title and text.
- **In `daily/`**: today's note has a **Phone capture** block saying
  `1 saved from phone capture`.

Run the pull once more:

```bash
task notion:pull
```

It changes the row's Status to **Ingested**, which you can see on your phone. A row is pulled
only once, and edits you make to it afterwards are ignored.

## What you've done

You connected a Notion inbox to the vault, captured a note on your phone, and saw it
filed as a linked resource note, with its outcome shown back on the phone.

Next:

- Schedule the [drafting job](../how-to/capture-from-a-claude-project.md#2-schedule-the-drafting-job)
  and [the pull](../how-to/notion-capture.md#schedule-the-pull-and-register-it), and register both.
- Look up what each status and reason means:
  [reference](../reference/notion-capture/connector.md#statuses).
- Understand why the connector works the way it does:
  [explanation](../explanation/notion-capture/overview.md).

Origin: #21
