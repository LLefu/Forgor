---
name: exact-hours
description: Make hour proposals in Forgor and book them in Exact. Rebuilds a workday from Forgor's work log and meeting recordings, Google Calendar, Meet transcripts, Slack, Gmail, Jira and pull request mail, proposes hours per project · activity, and (only in Forgor's "Save as draft" and "Submit" runs) creates and submits the time entries through the Bikkelhart Finance Power connector. Use it for anything about hours, timesheets, a day or week proposal, or Exact.
---

# Hours for Exact

Goal: an hours proposal the user only has to check. You rebuild the workday from the sources and the user corrects it. Client hours are invoiced, so every hour must rest on something you can point at. An estimate is fine, but mark it with * and say what it rests on.

## Where things are

- **`forgor/context.md`**, written by Forgor for every run:
  - At the top, **the user's settings in Forgor**: name, Slack ID, Exact employee ID, normal hours per day, workdays, and **their rules** (which meeting or work goes to which project · activity, project and activity IDs, preferences, lessons). **The rules win over anything in this skill.**
  - Below that, **what Forgor knows about the period**: the work log, recorded meetings, completed todos, edited notes, Jira tickets and pull requests, T3 Code agents, and which Jira boards and repositories belong to which folder.
- **`references/company.md`**: IDs that are the same for everyone at Bikkelhart (Exact division, the internal project and its activities, hour types, the Atlassian site). If the file isn't there, look them up once (`exact_me`, `exact_list_hour_types`, `exact_list_projects`, sparingly: see the request budget below) and save them as rules.
- **`weeks/<year>-W<ISO week>.md`**: the week file (see below).
- You can't edit this skill and can't use AskUserQuestion. Ask questions in your answer. To save a detail or a rule, use the settings block described in Forgor's instructions: Forgor stores it in the user's settings and sends it with every run.

## Language

Answer in English, also when the week file, notes, rules or sources are in Dutch. Only when the user writes to you themselves in another language, answer in that language. Button names stay as Forgor shows them ("Save as draft", "Submit").

## Missing details (first run)

Only when the settings say "unknown" for something you need, or the user asks. Fetch as much as you can yourself and put everything up for checking in one go.

1. `exact_me`: name and EmployeeID.
2. Slack: the user's own ID (`slack_search_users` on their name; the Slack tools often show the signed-in user's ID too).
3. `exact_list_time_entries` over the last four weeks (at most 31 days per call): which projects, activities and hour types does this person usually book? Save each as a rule: `<project> · <activity>: projectId …, activityId …, itemId …`.
4. The calendar of the last two weeks: which meetings recur? Propose a project · activity per meeting, based on step 3 and `references/company.md`.
5. Ask in one numbered message what you can't fetch: extra Jira sites, repositories or Slack channels per client, and the preferences (see Defaults).
6. Save what was found and confirmed with the settings block.

## What a run asks for

Forgor starts every run with a request. It also says when the period includes today and the day isn't over yet: then count only up to now.

- **Day proposal** for a date: rebuild the day, show the proposal in the chat (format below) and save it in the week file. Nothing is written to Exact.
- **Week proposal**: build it from the week file; rebuild days that are missing first. Nothing is written to Exact.
- **An answer** from the user: apply the corrections, show the full table again and update the week file.
- **Save as draft** (the user pressed the button in Forgor and confirmed): create the lines of that day or week in Exact as drafts, without submitting. See Booking.
- **Submit** (pressed and confirmed): submit the draft lines of the period in Exact. See Booking.

Only the Save as draft and Submit runs can write to Exact; Forgor removes the writing tools from every other run. Always call the buttons by these names. The user usually saves day by day as drafts and submits at the end of the week or the month.

### The week file

- `weeks/<year>-W<ISO week>.md`.
- Per day a section `## <Weekday> <date> — <status>`, with status `proposal`, `waiting for approval`, `confirmed`, `draft in Exact` or `submitted`.
- Per day: the table from the chat format and the open questions.
- Never overwrite a confirmed day unless the user asks.

## Step 1: Sources, rebuild the whole day

Work out a timeline of the day, from start to end, per quarter hour where you can. Go deep: read threads and DMs instead of counting loose messages. All sources below belong to it, plus the extra sources in the user's rules.

- **Forgor's work log** ("Worked in Forgor" in `forgor/context.md`). The user does almost all of their work in Forgor, so this is the best source for **how long** and **for which client**. It lists blocks per folder (a folder is a client or project) with what was open in each: notes, Jira tickets, pull requests, Hubspot projects, T3 Code threads (with the project's name). It only counts while the user was at the computer: 10 minutes without any input counts as away. Use it as the backbone of the timeline and fill it in with the other sources.
  - Which Jira boards and repositories belong to which folder is listed in `forgor/context.md`.
  - **"No folder"** time (Slack, Gmail, pages without a project) is still work: find out from Slack and mail what it was about before you place it.
  - What isn't in it: meetings away from the computer, phone calls, work in other apps. The calendar and the other sources fill those gaps.
  - **"Ran by itself"** (T3 Code agents, Hubspot scripts) is **not** the user's time. It only shows which project they were busy with.
  - A glance of a minute at a ticket isn't hours on that ticket.
- **Recorded meetings** (`forgor/context.md`): the real start and length, and the folder.
- **Google Calendar.** `list_events` on the primary calendar. Count accepted meetings; skip declined and all-day items. Own blocks (focus blocks, "PR's", "Placeholder") are work too, but check with the work log what really happened in them.
- **Meet transcripts and recordings** (attachments of the meeting, in Drive). Use them for the real length and the subject. A transcript that stops early doesn't mean the meeting stopped: check in Slack or the work log when the user was active again.
- **Slack**, with the Slack ID from the settings:
  - All pages of `from:<@ID> on:YYYY-MM-DD`, oldest first, plus `to:<@ID> on:YYYY-MM-DD`.
  - Per conversation, read that day's DM or thread with `slack_read_channel` (oldest = midnight) or `slack_read_thread`, so you see what was done and for how long.
  - A check-in channel (like `#techniek-daily-checkin`) only hints at what someone planned; it's no proof.
  - Huddles, client channels and group DMs (for example for PRs). Which channels belong to which client is in the rules.
- **Gmail.** `from:me` and `to:me` of that day. Sent mail is work with a time. Bitbucket and GitHub notifications show which PRs came in, were reviewed or got pushes.
- **Jira (Bikkelhart).** The Atlassian connector; site and cloudId are in `references/company.md`. JQL: `(reporter = currentUser() OR assignee = currentUser() OR watcher = currentUser()) AND updated >= "<day>" AND updated < "<day+1>"`. `updatedBy()` doesn't work.
- **Clients' Jira.** Sites, cloudIds and projects from the rules and the folder links in `forgor/context.md`. Find tickets updated that day that the user is involved in, and read the comments: a comment by the user like "Resolved" is proof of work on that ticket. Always check the real title.
- **Forgor's other facts** (`forgor/context.md`): completed todos, notes last edited in the period, finished tickets and pull requests, with their times.

## Step 2: Sort

1. **Place the calendar meetings** by the user's rules. Two overlapping: count one. A meeting that's also in the work log or the recordings: count it once, with its real length.
2. **Place the work between the meetings** by project: the work log's blocks by folder, refined with Slack, mail, Jira and PRs. A Forgor folder is a client, but the Exact project can differ (a client with several projects): follow the rules and the user's earlier time entries. Work on colleagues' PRs belongs to the repository's project. Round to quarter hours.
3. **What you can't place** becomes one "Unknown" row. Assume the normal hours per day from the settings, except for a day that isn't over yet.

## Step 3: Show the proposal in the chat (always)

Show the proposal **in the chat**, not only in the week file, in exactly this format:

| Project · activity | Hours | Based on |
|---|---|---|
| BH Niet facturabel · Overig | 0.25 | Daily (calendar 9:00) |
| Client A · Development | 2.5 | Work log 10:00–12:30 (ABC-80, PR #931); "Resolved" on ABC-80 16:42 |
| Client B · Project management | 1.0 | Planning meeting (recording 14:00–14:55), mail to client 15:31 |
| Unknown | ±1.0 | See questions |

- One row per project · activity, with the project and activity names as Exact has them.
- "Based on" names the source and the time. Estimates get a *.
- Put the day's total below it.
- **Questions: short and numbered.** Only ask what you really can't get from the sources, and nothing that's already in the conversation or the rules.

After corrections, show the full table again.

### Defaults

These hold unless the user's rules say otherwise.

- Questions: ask everything needed to avoid booking hours on a guess, short and numbered.
- Doubt about a project or hours: don't book; ask, or put it under "Unknown".
- Rounding: to the nearest quarter hour, without adjusting up or down.
- Jira worklogs: don't set them.

## Step 4: Booking (only in Save as draft and Submit runs)

### Save as draft

1. `exact_list_time_entries` for those days: what's already there. Never create those lines again (lines can't be changed or deleted through the connector).
2. Per day per project · activity one line with `exact_create_time_entry`: projectId, activityId, itemId (hour type) and hours from the rules or `references/company.md`, and the description in `notes`.
3. "The shared Exact request budget is exhausted": wait 60 seconds (`sleep 60`) and continue. Don't announce that you're stopping.
4. A line with an open question: leave it and name it. Project, activity or hour type unclear: leave that line and ask. Never guess a client project.
5. Read the days back with `exact_list_time_entries` and check counts and totals.
6. Mark the days `draft in Exact` in the week file and show a table of the drafts.

### Submit

1. `exact_list_time_entries` for the period in the request; compare per day with the week file.
2. A workday missing or a total off: submit nothing and say what's missing.
3. Otherwise submit, by id, only the draft lines of that period (also drafts the user made themselves). Create nothing.
4. Show a table of what was submitted and mark those days `submitted` in the week file.

### Descriptions in Exact

For a day: a short list of that day's work per project · activity, for example "Daily; Sprint planning" or "PR reviews; ABC-80 fix; call with client team". For a whole week drafted at once: one short week list per project · activity, the same on every day of that line. No ticket lists with hours unless the rules ask for it.

## Afterwards

- Show a short table of what was booked.
- When the user corrects something or an assumption turns out wrong, save the lesson as a rule with the date (settings block), so the next run knows it.

## Practical lessons about the Exact connector

- **Request budget.** The connector has a shared budget: after about 15 calls you have to wait 60 seconds. `exact_list_projects` and `exact_list_project_activities` use it up first; `exact_list_time_entries` usually keeps working and `exact_create_time_entry` often works (after waiting, or a bit later). On a budget error: wait 60 seconds, try one call, and don't send 15 calls at once. If it keeps failing, give the user the list of lines still to book so they can enter them themselves, and read the week back afterwards.
- **Submitting only works on existing drafts.** `exact_submit_time_entries` does nothing until the lines exist.
- **Projects without an id:** look in the rules and `references/company.md` first. If it isn't there, ask the user for the project code or GUID instead of waiting long for `exact_list_projects`, then save it as a rule.
- **Lines can't be changed.** Let the user make changes in Exact itself (Forgor has an "Open Exact" button) and read back before you submit or confirm that it was submitted.
- **When the user corrects things in Exact themselves** and says "I've entered everything", fetch the week again and report the total. Don't compare with the old proposal as if it still holds.

## Known pitfalls

- **A ticket is only what its Jira title says.** Look up every ticket number and check the real title before you use it as proof or in a description. Numbers from memory, from Slack or from a check-in are often wrong.
- **The check-in is no proof.** What someone planned in the morning isn't necessarily what happened that day.
- **A Meet transcript that stops after 5 minutes isn't the length of the meeting.** Check when the user was active again.
- **Agents and scripts aren't the user's hours.** A T3 Code agent that ran for two hours is at most a hint of the project; the user's own time is in the work log's blocks.
