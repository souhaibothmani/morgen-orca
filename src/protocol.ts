// The panel <-> worker contract, declared once: panel/app.js and src/worker.ts both follow it.
export {}

declare module 'orca' {
  interface PluginRequests {
    /** A web link in Orca's own browser. */
    'link.orca': { input: { url: string }; output: { ok: true } }
    /** Whether a Morgen API key is stored. */
    'auth.status': { output: AuthStatus }
    /** Checks the key against Morgen (it reads the calendars), then stores it. */
    'auth.connect': { input: { key: string }; output: AuthStatus }
    /** Forgets the stored key and everything kept. */
    'auth.disconnect': { output: AuthStatus }
    /** Every calendar, and the ones hidden in this panel. The kept copy answers; `fresh` reads Morgen. */
    'cals.load': { input: { fresh?: boolean }; output: CalData }
    /** Which calendars the view hides. Kept in the plugin, not in Morgen (its API cannot set that). */
    'cals.hide': { input: { hidden: string[] }; output: { hidden: string[]; remind: Record<string, boolean> } }
    /** Turns the 5-minute reminder of one calendar on or off (kept in the plugin, by calendar id). */
    'cals.remind': { input: { calendarId: string; on: boolean }; output: { remind: Record<string, boolean> } }
    /**
     * The events of one week (Monday `week`, from `from` to `to`, UTC ISO) for the given accounts.
     * A kept copy answers at once (`fresh` waits for Morgen); one older than 5 min is read again
     * in the background, and `weeks.updated` says when. One Morgen call per account.
     * `have`: the stamp of the copy the panel shows; when nothing changed the answer is WeekSame.
     */
    'events.week': { input: WeekAsk; output: WeekData | WeekSame }
    /** A panel's start in one call: auth, people, calendars, the weeks asked (shown accounts) and tasks. */
    'panel.boot': { input: { weeks: { week: string; from: string; to: string }[] }; output: BootData }
    'event.create': { input: EventDraft; output: { event: MEvent } }
    /** `mode` only for an occurrence of a recurring event. `reload`: the series changed, read the weeks again. */
    'event.update': { input: { ref: EventRef; patch: EventPatch; mode?: SeriesMode }; output: { event: MEvent; reload: boolean } }
    /** Your answer to an invitation: accepted, tentative or declined. */
    'event.rsvp': { input: { ref: EventRef; self: Participant; status: 'accepted' | 'tentative' | 'declined'; mode?: SeriesMode }; output: { event: MEvent; reload: boolean } }
    'event.delete': { input: { ref: EventRef; mode?: SeriesMode }; output: { ok: true } }
    /** Open Morgen tasks (Morgen's API lists open tasks only). The kept copy answers at once; one
     *  older than 60 s is read again in the background, announced with `tasks.updated`. */
    'tasks.load': { input: { fresh?: boolean }; output: TaskData }
    'task.create': { input: TaskDraft; output: { task: MTask } }
    /** A new task, planned in a calendar at a time (an event that carries its taskId). */
    'task.plan': { input: { task: TaskDraft; event: Omit<EventDraft, 'title' | 'taskId'> & { title?: string } }; output: { task: MTask; event: MEvent | null; error?: string } }
    'task.update': { input: { id: string; patch: TaskPatch }; output: { task: MTask } }
    /** `session`: the calendar event the tick was on; Morgen does not tick it with the task (verified live), so it is ticked too. */
    'task.close': { input: { id: string; session?: EventRef }; output: { task: MTask } }
    'task.reopen': { input: { id: string; session?: EventRef }; output: { task: MTask } }
    'task.delete': { input: { id: string }; output: { ok: true } }
    /** Someone else's events between `from` and `to` (UTC ISO), read through one of your Google accounts. */
    'busy.get': { input: { email: string; from: string; to: string; fresh?: boolean }; output: BusyData }
    /** The people whose availability the view shows. Kept in the plugin. */
    'people.save': { input: { people: string[] }; output: { people: string[] } }
    'people.load': { output: { people: string[] } }
    /** The event of a reminder shown without a click target (Orca's own notification), once, if recent. */
    'notify.pending': { output: { target: ReminderTarget | null } }
  }
  interface PluginPanelEvents {
    'auth.changed': AuthStatus
    /** A week was read again from Morgen in the background: panels ask the worker for its copy. */
    'weeks.updated': { week: string }
    /** The same for the task list. */
    'tasks.updated': { loadedAt: number }
    /** A reminder was clicked: open that event. */
    'notify.open': { target: ReminderTarget }
  }
}

export type AuthStatus = { connected: boolean; storedIn: 'keychain' | 'storage' | null }

export type MCal = {
  id: string
  accountId: string
  /** google, o365, caldav, icloud... */
  provider: string
  name: string
  color: string
  /** The account's own address (its default calendar), when there is one. */
  accountEmail: string | null
  writable: boolean
  isDefault: boolean
  /** Morgen's own "show this calendar" flag, used until the view hides or shows it here. */
  visibleInMorgen: boolean
  sortOrder: number
  /** The calendar's own reminders for timed events, as offsets like -PT10M. */
  defaultAlerts: string[]
  /** The same for all-day events. */
  defaultAlertsAllDay: string[]
}

export type CalData = {
  calendars: MCal[]
  hidden: string[]
  loadedAt: number
  /** Calendar id -> its 5-minute reminder is on. Your choice, else on for shown calendars you can write to. */
  remind?: Record<string, boolean>
}

/** Where a reminder leads: the event, and its start (ms) to find the day and the occurrence. */
export type ReminderTarget = { calendarId: string; eventId: string; start: number }

export type WeekAsk = { week: string; from: string; to: string; accounts: string[]; fresh?: boolean; have?: string }

export type WeekData = {
  week: string
  events: MEvent[]
  loadedAt: number
  /** Account id -> why its events could not be read. */
  errors: Record<string, string>
  /** Morgen points left in its 15-minute window, when known. */
  remaining: number | null
  /** Changes when the events or their age change: the panel sends it back as `have`. */
  stamp?: string
}

/** The answer to `events.week` when the panel's copy (`have`) is still the worker's. */
export type WeekSame = { week: string; same: true; remaining: number | null }

/** What `panel.boot` answers. A part that could not be read is null (or its week is missing). */
export type BootData = {
  auth: AuthStatus
  people: string[]
  cals: CalData | null
  weeks: WeekData[]
  tasks: TaskData | null
}

export type Participant = {
  /** The key Morgen uses for this person in `participants`. */
  key: string
  email: string
  name: string
  /** accepted, declined, tentative, needs-action */
  status: string
  organizer: boolean
  /** Morgen's roles as listed (attendee, owner, optional...): an answer sends them back unchanged. */
  roles?: Record<string, boolean>
  /** The account owner (you). */
  self: boolean
}

export type MEvent = {
  id: string
  accountId: string
  calendarId: string
  title: string
  /** LocalDateTime, e.g. 2026-12-02T10:30:00, in `timeZone` (null for all-day). */
  start: string
  timeZone: string | null
  /** ISO 8601, e.g. PT1H30M. */
  duration: string
  allDay: boolean
  description: string
  /** The provider's iCalendar UID: the same meeting in two of your calendars has the same one. */
  uid: string | null
  /** Cut, or turned from HTML into text: saving it would lose part of it, so it is read-only here. */
  descriptionLocked: boolean
  location: string
  /** The key of that location in Morgen's `locations`, needed to change or clear it. */
  locationKey: string | null
  participants: Participant[]
  /** Addresses of the people left out of `participants` (big events list the first 60). */
  moreEmails: string[]
  meet: string | null
  free: boolean
  /** public, private or secret */
  privacy: string
  /** Reminder offsets like -PT10M; null = the calendar's own reminders. */
  alerts: string[] | null
  masterEventId: string | null
  recurrenceId: string | null
  recurrenceIdTimeZone: string | null
  /** Set when the event is a scheduled Morgen task. */
  taskId: string | null
  /** The task session's state: needs-action or completed. */
  progress: string | null
  /** Morgen marks the event cancelled (it may still list it). */
  cancelled?: boolean
}

export type EventRef = {
  id: string
  accountId: string
  calendarId: string
  masterEventId?: string | null
  recurrenceId?: string | null
  recurrenceIdTimeZone?: string | null
}

export type SeriesMode = 'single' | 'future' | 'all'

export type EventDraft = {
  accountId: string
  calendarId: string
  title: string
  start: string
  timeZone: string | null
  duration: string
  allDay: boolean
  description?: string
  location?: string
  /** Email addresses to invite. */
  invite?: string[]
  /** Add a Google Meet / Teams room. */
  videoCall?: boolean
  repeat?: Repeat
  /** Shows as free (does not block time). */
  free?: boolean
  /** Makes the event a planned session of this Morgen task. */
  taskId?: string
}

export type Repeat = '' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly'

export type EventPatch = {
  title?: string
  description?: string
  location?: string
  /** The event's current location key (MEvent.locationKey), when it has one. */
  locationKey?: string | null
  /** Timing: all four together, as Morgen requires. */
  start?: string
  timeZone?: string | null
  duration?: string
  allDay?: boolean
  invite?: string[]
  /** Participant keys to remove. */
  uninvite?: string[]
  videoCall?: boolean
  free?: boolean
}

export type MTask = {
  id: string
  title: string
  description: string
  /** See MEvent.descriptionLocked. */
  descriptionLocked: boolean
  /** LocalDateTime; a time of 23:59:59 means "this day, no time". */
  due: string | null
  timeZone: string | null
  /** 0 none, 1 highest ... 9 lowest. */
  priority: number
  /** needs-action, in-process, completed, failed, cancelled */
  progress: string
  estimatedDuration: string | null
  /** Morgen has planned it in the calendar. */
  scheduled: boolean
  updated: string | null
}

export type TaskData = {
  tasks: MTask[]
  loadedAt: number
  /** Morgen sent its maximum (100): there may be more. */
  capped?: boolean
  /** Why the last background read failed (the list is the kept copy). */
  error?: string
  /** Changes when the list or its age changes (see WeekData.stamp). */
  stamp?: string
}

export type TaskDraft = {
  title: string
  due?: string | null
  timeZone?: string | null
  priority?: number
  estimatedDuration?: string | null
  description?: string
}

export type TaskPatch = {
  title?: string
  due?: string | null
  timeZone?: string | null
  priority?: number
  estimatedDuration?: string | null
  description?: string
}

export type BusyBlock = { start: string; timeZone: string | null; duration: string; allDay: boolean; free: boolean; title: string }

export type BusyData = { email: string; blocks: BusyBlock[]; loadedAt: number }
