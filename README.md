# Morgen for Orca

Morgen in Orca's right sidebar: all the calendars you connected to Morgen, in a **1-day or 3-day**
view, with your Morgen tasks.

- **Calendar**: `1D` / `3D` at the top right (kept between starts), `‹ ›` and **Today**. Events
  take their calendar's colour; overlapping ones sit side by side; a red line shows now.
  - **Create**: click an empty time (30 min), or press and drag over the time you want. A small
    card opens there, like Morgen's: the title is already selected, so type and press Enter. It
    also has notes, attendees, all-day, start and end, repeat, location, a Google Meet / Teams
    room, and busy or free. **Task** at the top of the card makes a Morgen task instead, as
    Morgen's own Task tab: pick the calendar, and it is planned there at the time you clicked
    (start, end, estimate, importance, due date). Tick **all-day** for a task with only a due
    day, not planned in the calendar. **Find a time and more** opens the whole page. Double-click the all-day row for an
    all-day event, or use **+ → New event**.
  - **Move**: drag an event up or down (15-min steps), or sideways to another day in 3D. Drag its
    bottom edge to change its length, or its top edge to change its start (a grip shows on
    hover). All-day events and tasks move by dragging them to another
    day in the all-day row. A repeating event asks: only this one, this and following, or all.
    - The same meeting in two of your calendars shows once, as in Morgen. An invitation you have
    not answered yet is dashed.
  - A task planned in the calendar shows as its session only, not again in the all-day row.
  - The circle on a task planned in the calendar ticks the task and that session (Morgen does
    not tick the session by itself).
- **Look at an event**: a click opens a card, like Morgen's: calendar, title, description (long
    ones fold, links open in the browser), attendees with their answer (expand for the list),
    start, end, time zone, repeat, location, video call with **Join**, reminder, busy or free.
    When you are invited, **Decline / Maybe / Accept** answer the organizer. Only **More**, at
    the bottom right, opens the whole page to edit (title, time, guests, find a time, location,
    description). The bin at the top of the card deletes it (press twice).
- **Nothing waits on Morgen**: a new event, a move, an edit, a delete, an answer to an invitation
  or a task change shows at once and goes to Morgen in the background (the refresh button turns
  while it does). A new event looks striped until Morgen gives it its id. If Morgen refuses, the
  change is put back, the bar says why, and a new event's card opens again with what you typed.
  Weeks and tasks are kept in the plugin, so the panel shows them at once after a start and
  reads Morgen behind them.
  - **Calendars** (the layers button): tick which calendars show. Kept in the plugin (Morgen's
    API cannot change the "visible" switch of its own app), so hiding one here does not hide it
    in Morgen. Holidays and birthdays calendars are read-only.
- **Reminders**: a notification 5 minutes before each meeting. In **Calendars shown**, the bell at
  the right of each calendar turns its reminder on or off (bell = on, crossed bell = muted); it
  does not change what the calendar shows. At first, reminders are on for the calendars you show
  and can write to, and off for read-only ones (holidays, birthdays) and hidden ones. No reminder
  for all-day events, cancelled ones, ones you declined, or ones that already started. Each
  meeting reminds once, also after Orca restarts the plugin; if the plugin was off at the time and
  the meeting has not started yet, the reminder comes late and says the real minutes left.
  - **Native notifications** (Mac): run `brew install vjeantet/tap/alerter` once (alerter 26 or
    later). The notification shows the Morgen icon and three lines: Calendar, then the title with
    `in 5 min · 10:30–11:00`, then the place or the call (Google Meet, Zoom, Teams) with the calendar. A click brings Orca to the
    front on that meeting: its day, and its card with **Join**. Pick the sound (or none) in Orca's **Settings**, under the plugin: **Notification sound**. Without alerter the sound is the one macOS gives Orca.
  - Without alerter (or off a Mac), Orca's own notification shows the same lines instead ("Calendar"
    as its title, after the plugin id Orca puts in front); if you come back to the
    panel within a minute, it opens the meeting.
  - The worker reads this week (10 points per account) only when its copy is older than 10
    minutes and points allow; while the panel shows today, it reads nothing extra.
- **Status bar**: Orca's status bar shows the next meeting of the calendars you show, from an hour
  before: `📅 Standup in 12 min`, then `📅 Standup now` until 10 minutes after its start (hover
  for the time and the calendar). All-day, cancelled and declined events are left out. Because
  the plugin has a status bar item, Orca keeps its worker running while the plugin is enabled, so
  reminders come with no panel open. Clicking the item does nothing: Orca cannot open a plugin
  panel from it.
- **Invite people**: type addresses in **Guests** (Enter, comma or space adds one; known
  colleagues autocomplete). Morgen sends the invites from your calendar account. Each guest shows
  their answer: ✓ accepted, ✕ declined, ? maybe, … no answer yet.
- **Decide a time / check availability**:
  - In the event page, **Find a time** draws you and every guest on that day (7–21). Click a line
    to put the event there, or press one of the times under **Free for everyone**. It warns when
    someone is busy at the chosen time.
  - The people button at the top keeps up to 8 people: their events show among yours as dashed
    boxes in their colour, with their initials, title and time (private ones say Busy). Their
    whole-day events show in the all-day row.
  - This reads the person's calendar through one of your Google accounts (the one with the same
    domain, else the first). It works for people whose calendar that account can see, which is
    usually everyone in the same Google Workspace. Morgen does not document this way of reading a
    calendar; if it stops working, the panel says so per person.
- **Tasks**: the Tasks tab lists open Morgen tasks by **Overdue / Today / Upcoming / No date**.
  The circle marks one done; **Done here** keeps the ones you ticked so you can untick them
  (Morgen's API lists open tasks only). Tasks with a due day also show in the calendar's all-day
  row; a task Morgen planned in your calendar shows as an event with a circle. Add a task at the
  top (optionally for today or tomorrow); click one to change its title, day, priority, estimate
  or notes. Morgen keeps a task's due as a day: it drops a time of day.

## Accents by holding a vowel

In every text box of the panel, hold a, e, i, o or u for a moment: the letter becomes à, è, ì, ò
or ù (Italian accents), and no "eeee" comes out. Hold e longer and è becomes é (perché). Capitals
work the same (È). A short press types the plain letter; Cmd+Z (Ctrl+Z on Linux) undoes one accent at a time.

On a Mac, holding a key opens macOS's own accent menu by default instead of repeating it. For the
plugin's direct accents, turn that off once and restart Orca:

```sh
defaults write -g ApplePressAndHoldEnabled -bool false
```

(`-bool true` brings the menu back.)

## Connect (the API key)

1. In the panel, press **Open platform.morgen.so** and sign in with your Morgen account.
2. Copy your API key on that page (create one if there is none).
3. Paste it in the panel and press **Connect**.

The key is checked with Morgen, then kept in the OS keychain (plugin storage when the machine has
no keychain). If you use the Morgen MCP in Claude, it is the same key as `MORGEN_API_KEY` in its
config. Morgen's API needs a plan that includes API access; otherwise Connect says so.

**Links** ask where to open: **Open in Orca** (Orca's own browser, through Orca's `orca` command line: on a Mac Orca installs it in /usr/local/bin from its Settings; on Linux the desktop app's own copy is used) or **Open in your browser**; tick **Always** to stop asking, Alt (Option) + click to choose again. Without the `orca` command, links open in your browser with a short note.

## Morgen's limits, and how the panel stays inside them

Morgen allows **300 points every 15 minutes**: a list costs 10, anything else 1.

- One week of events costs 10 points **per account** (all calendars of an account in one call).
  A 3-day view across two weeks reads both. A week is kept for 5 minutes, and the last 12 weeks
  are kept in the plugin's storage, so the panel shows them at once after a start.
- While the panel is shown it asks every minute. The worker always answers from its copy (in a
  word when the panel already has it); when the copy is 5 minutes old (tasks: 1 minute) it reads
  Morgen again behind it and the panel takes the new copy when it lands. Under 150 points left
  the copies may get 3 times older (15 minutes, tasks 3, reminders 30), so the panel, the
  reminders and the Morgen MCP (the same 300 points) share what is left. With fewer than 60
  points left, an old copy stays until the window resets. The refresh button always reads Morgen
  again.
- If Morgen still refuses (429), the plugin sends nothing more until the time Morgen gives: every
  call would be refused too. The panel keeps the copies and shows one line with the minutes left;
  the line goes when the window ends.
- The panel keeps a snapshot of what it showed last (calendars, people, the weeks on screen,
  tasks) in its own browser storage and draws it at once when it opens; one call to the worker
  then brings the current copy. Disconnecting removes the snapshot.
- Edits cost 1–2 points and change the kept copy in place, so nothing is read again after them.
- Each person in the availability list costs 10 points per week shown, kept for 30 minutes (a
  calendar you may not see too). Under 150 points left, availability pauses and says so.

## How it works

- `panel/index.html`, `panel/app.js`, `panel/style.css`: the screens, plain DOM in Orca's sandboxed
  frame, coloured from the `--orca-*` theme variables. The frame has no network; it asks the worker.
- `panel/logic.js`: time zones, days, the event layout, free slots and what an edit sends.
- `src/worker.ts`: the only part that calls `https://api.morgen.so/v3`. It runs on the machine
  where the Orca app runs.
- `src/protocol.ts`: the request types both sides share.
- `src/remind.ts`: which events remind and what the notification says; `src/notify.ts`: native
  notifications with a click target (shared by the Orca plugins, copied unchanged).

Times show in your computer's time zone. A moved event keeps its own time zone.

## Update (keeps your key)

Orca has no Update button for a plugin installed from a Git URL. Do **not** use Remove: it deletes
the plugin's data folder (key and kept data). In a terminal on the machine that runs Orca:

```sh
orca plugin update souhaibothmani.morgen-orca
```

If it asks for approval, run it again with `--approve ap1-…` and the code it prints.

## Develop

```sh
TZ=Europe/Brussels node --experimental-strip-types --test test/*.test.mjs   # worker + logic
python3 -m http.server 8781 --bind 127.0.0.1 --directory .                   # then:
CHROME=/path/to/chrome-headless-shell node dev/check.mjs out/                # panel in Chromium
```

`dev/check.mjs` drives the real panel against `dev/mock.js` (invented data) and needs
`playwright-core` next to it (`npm i --no-save playwright-core`).
