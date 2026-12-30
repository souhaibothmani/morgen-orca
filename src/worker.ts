// The plugin's own worker: the only part that talks to Morgen (panel frames have no network).
// Orca starts it on the panel's first plugin.request and transpiles this file when it loads.
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  AuthStatus,
  BusyBlock,
  BusyData,
  CalData,
  EventDraft,
  EventPatch,
  EventRef,
  MCal,
  MEvent,
  MTask,
  Participant,
  SeriesMode,
  ReminderTarget,
  TaskData,
  TaskDraft,
  TaskPatch,
  WeekAsk,
  WeekData,
  WeekSame
} from './protocol'
import { createNotifier, focusedWorktree, openInOrca } from './notify.ts'
import type { NotifierOptions } from './notify.ts'
import { COVER_MS, STATUS_AHEAD_MS, dueReminders, keepReminded, nextMeeting, remindMap, reminderNote, statusItem, weekAt } from './remind.ts'
import type { StatusItem } from './remind.ts'

export const API = 'https://api.morgen.so/v3'
const KEY = 'morgen.key'
const CALS_KEY = 'morgen.cals'
const HIDDEN_KEY = 'morgen.hidden'
const PEOPLE_KEY = 'morgen.people'
const WEEKS_KEY = 'morgen.weeks'
const TASKS_KEY = 'morgen.tasks'
/** Calendar id -> the reminder switch the person chose. */
const REMIND_KEY = 'morgen.remind'
/** Reminder key (calendar|event|start) -> when it was shown, so a restart does not show it again. */
const REMINDED_KEY = 'morgen.reminded'
/** How often the worker looks for meetings about to start. */
const REMIND_EVERY_MS = 30_000
/**
 * The worker reads the current week for reminders only when its copy is older than this. While the
 * panel shows today it keeps that copy younger (5 min) and the worker reads nothing more.
 */
export const REMIND_STALE_MS = 10 * 60_000
/** A week of events younger than this answers alone. */
export const WEEK_MS = 5 * 60_000
/** The task list younger than this answers alone. */
const TASKS_MS = 60_000
/** Morgen lists at most 100 open tasks, with no pages. */
const MAX_TASKS = 100
/** Calendars change rarely: read them again after this. */
const CALS_MS = 6 * 60 * 60_000
/** Weeks kept in storage, so a start shows the last ones at once; also the most kept in memory. */
const KEEP_WEEKS = 12
/** Changes to kept weeks come in bursts (two accounts, a tick in every account): one write each burst. */
const PERSIST_MS = 1_500
/**
 * Morgen allows 300 points in 15 minutes; a list costs 10, anything else 1. Under this many points
 * left, a week that is only old (not asked `fresh`) keeps its copy instead of costing more.
 */
const LOW_BUDGET = 60
/**
 * Availability is extra: under this many points it reads nothing, so the calendar, the tasks and
 * the Morgen MCP (the limit is per Morgen user) keep most of the window.
 */
const BUSY_BUDGET = 150
/**
 * Under BUSY_BUDGET points the copies may get this many times older before a read behind them:
 * the panel, the reminders and the MCP then share what is left instead of running out.
 */
const SLOW_FACTOR = 3
/** A person's busy time, and a refusal to show it, are kept this long. */
export const BUSY_KEEP_MS = 30 * 60_000

type Fail = Error & { code?: string; status?: number }

function fail(code: string, message: string, status?: number): Fail {
  const error: Fail = new Error(message)
  error.code = code
  if (status !== undefined) error.status = status
  return error
}

// ---------- the Morgen API ----------

/** `limitedUntil`: Morgen refused with 429; no call goes out before then (each would be refused too). */
export type Budget = { remaining: number | null; resetAt: number; limitedUntil?: number }

/** The words for a used-up window, with the minutes left. */
export function limitMessage(until: number, now = Date.now()): string {
  return `Morgen's limit is used up (300 points every 15 minutes). New reads in ${Math.max(1, Math.ceil((until - now) / 60_000))} min.`
}

export async function call<T>(
  key: string,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; query?: Record<string, string>; budget?: Budget } = {}
): Promise<T> {
  const query = options.query ? '?' + new URLSearchParams(options.query).toString() : ''
  const limited = options.budget?.limitedUntil ?? 0
  if (Date.now() < limited) throw fail('rate_limited', limitMessage(limited), 429)
  let response: Response
  try {
    response = await fetch(API + path + query, {
      method,
      headers: {
        Authorization: `ApiKey ${key}`,
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(20_000)
    })
  } catch (error) {
    throw fail('unavailable', `Cannot reach Morgen: ${(error as Error).message}`)
  }
  const left = Number(response.headers.get('RateLimit-Remaining'))
  const reset = Number(response.headers.get('RateLimit-Reset'))
  if (options.budget && response.headers.has('RateLimit-Remaining') && Number.isFinite(left)) {
    options.budget.remaining = left
    options.budget.resetAt = Date.now() + (Number.isFinite(reset) ? reset : 900) * 1000
  }
  if (response.status === 401) throw fail('not_permitted', 'Morgen refused the API key (401). Connect again.', 401)
  if (response.status === 429) {
    // At most one window: an odd header (a date, a clock moved) must not pause for hours.
    const wait = Math.min(900, Math.max(1, Number(response.headers.get('Retry-After')) || reset || 60))
    const until = Date.now() + wait * 1000
    if (options.budget) {
      options.budget.remaining = 0
      options.budget.resetAt = options.budget.limitedUntil = until
    }
    throw fail('rate_limited', limitMessage(until), 429)
  }
  const text = await response.text()
  if (!response.ok) {
    let message = text.slice(0, 300)
    try {
      const parsed = JSON.parse(text) as { message?: string }
      if (parsed.message) message = parsed.message.replace(/^Sync service error → /, '').slice(0, 300)
    } catch {}
    if (response.status === 403 && /entitlement/i.test(message))
      throw fail('not_permitted', 'Your Morgen plan does not include API access.', 403)
    throw fail('action_failed', `Morgen answered ${response.status}${message ? `: ${message}` : ''}`, response.status)
  }
  return (text ? JSON.parse(text) : null) as T
}

// ---------- mapping Morgen's shapes to the panel's ----------

type RawCal = {
  id: string
  accountId: string
  integrationId?: string
  baseId?: string
  name?: string
  color?: string
  isDefault?: boolean
  sortOrder?: number
  myRights?: { mayWriteAll?: boolean; mayWriteOwn?: boolean }
  defaultAlertsWithTime?: Record<string, { trigger?: { offset?: string } } | null>
  defaultAlertsWithoutTime?: Record<string, { trigger?: { offset?: string } } | null>
  'morgen.so:metadata'?: { visible?: boolean; overrideColor?: string; overrideName?: string }
}

export function toCals(raw: RawCal[]): MCal[] {
  const emailOf = new Map<string, string>()
  for (const c of raw) if (c.isDefault && c.baseId?.includes('@')) emailOf.set(c.accountId, c.baseId)
  // An account with no default calendar named by address: its first writable one that is.
  for (const c of raw)
    if (!emailOf.has(c.accountId) && c.baseId?.includes('@') && !c.baseId.includes('#') && (c.myRights?.mayWriteAll || c.myRights?.mayWriteOwn))
      emailOf.set(c.accountId, c.baseId)
  return raw.map((c) => {
    const meta = c['morgen.so:metadata'] ?? {}
    return {
      id: c.id,
      accountId: c.accountId,
      provider: c.integrationId ?? '',
      name: meta.overrideName || c.name || c.baseId || 'Calendar',
      color: meta.overrideColor || c.color || '#8a8f98',
      accountEmail: emailOf.get(c.accountId) ?? null,
      writable: !!(c.myRights?.mayWriteAll || c.myRights?.mayWriteOwn),
      isDefault: !!c.isDefault,
      visibleInMorgen: meta.visible !== false,
      sortOrder: c.sortOrder ?? 0,
      defaultAlerts: offsetsOf(c.defaultAlertsWithTime),
      defaultAlertsAllDay: offsetsOf(c.defaultAlertsWithoutTime)
    }
  })
}

function offsetsOf(alerts: Record<string, { trigger?: { offset?: string } } | null> | undefined): string[] {
  return Object.values(alerts ?? {})
    .map((a) => a?.trigger?.offset ?? '')
    .filter(Boolean)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }

/** Google sends descriptions as HTML: the panel shows and edits plain text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_m, href: string, text: string) => (text && text !== href ? `${text} (${href})` : href))
    .replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (m, name: string) => {
      if (ENTITIES[name]) return ENTITIES[name]
      if (!name.startsWith('#')) return m
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

type RawParticipant = {
  name?: string
  email?: string
  roles?: Record<string, boolean>
  accountOwner?: boolean
  participationStatus?: string
}

type RawEvent = {
  id: string
  uid?: string
  accountId: string
  calendarId: string
  title?: string
  description?: string
  descriptionContentType?: string
  start: string
  timeZone?: string | null
  duration?: string
  showWithoutTime?: boolean
  freeBusyStatus?: string
  privacy?: string
  alerts?: Record<string, { trigger?: { offset?: string } } | null>
  useDefaultAlerts?: boolean
  locations?: Record<string, { name?: string }>
  participants?: Record<string, RawParticipant>
  masterEventId?: string
  recurrenceId?: string
  recurrenceIdTimeZone?: string
  'google.com:hangoutLink'?: string
  'morgen.so:derived'?: { virtualRoom?: { url?: string } }
  'morgen.so:metadata'?: { taskId?: string; progress?: string }
  /** confirmed, tentative or cancelled */
  status?: string
}

/** Long descriptions are cut: an answer to the panel is capped at 1 MiB. */
const MAX_DESCRIPTION = 4000
/** A company-wide event can list hundreds of people: the panel gets the first ones. */
const MAX_PARTICIPANTS = 60

export function toEvent(raw: RawEvent): MEvent {
  const description = raw.description
    ? raw.descriptionContentType === 'text/html' || /<\w+[^>]*>/.test(raw.description)
      ? htmlToText(raw.description)
      : raw.description
    : ''
  const all = Object.entries(raw.participants ?? {})
  // Yourself first, so the cut never drops you (your answer shows declined events).
  all.sort(([, a], [, b]) => Number(!!b.accountOwner) - Number(!!a.accountOwner))
  const participants: Participant[] = all.slice(0, MAX_PARTICIPANTS).map(([key, p]) => ({
    key,
    email: p.email ?? '',
    name: p.name ?? '',
    status: p.participationStatus ?? 'needs-action',
    organizer: !!p.roles?.owner,
    roles: { ...(p.roles ?? {}) },
    self: !!p.accountOwner
  }))
  const meta = raw['morgen.so:metadata'] ?? {}
  const located = Object.entries(raw.locations ?? {}).find(([, l]) => l?.name)
  return {
    id: raw.id,
    accountId: raw.accountId,
    calendarId: raw.calendarId,
    title: raw.title ?? '',
    start: raw.start,
    timeZone: raw.timeZone ?? null,
    duration: raw.duration ?? 'PT0M',
    allDay: !!raw.showWithoutTime,
    description: description.slice(0, MAX_DESCRIPTION),
    uid: raw.uid ?? null,
    descriptionLocked: description.length > MAX_DESCRIPTION || description !== (raw.description ?? ''),
    location: located?.[1].name ?? '',
    locationKey: located?.[0] ?? null,
    participants,
    // Only the addresses of the others: re-inviting one of them must not look new (it resets their answer).
    moreEmails: all.slice(MAX_PARTICIPANTS, 1000).map(([, p]) => (p.email ?? '').toLowerCase()).filter(Boolean),
    meet: raw['google.com:hangoutLink'] || raw['morgen.so:derived']?.virtualRoom?.url || null,
    free: raw.freeBusyStatus === 'free',
    privacy: raw.privacy ?? 'public',
    alerts: raw.useDefaultAlerts ? null : offsetsOf(raw.alerts),
    masterEventId: raw.masterEventId ?? null,
    recurrenceId: raw.recurrenceId ?? null,
    recurrenceIdTimeZone: raw.recurrenceIdTimeZone ?? null,
    taskId: meta.taskId ?? null,
    progress: meta.progress ?? null,
    cancelled: raw.status === 'cancelled'
  }
}

type RawTask = {
  id: string
  title?: string
  description?: string
  descriptionContentType?: string
  due?: string
  timeZone?: string
  priority?: number
  progress?: string
  estimatedDuration?: string
  updated?: string
  deleted?: boolean
  'morgen.so:derived'?: { scheduled?: boolean }
}

export function toTask(raw: RawTask): MTask {
  const description = raw.description
    ? raw.descriptionContentType === 'text/html'
      ? htmlToText(raw.description)
      : raw.description
    : ''
  return {
    id: raw.id,
    title: raw.title ?? '',
    description: description.slice(0, MAX_DESCRIPTION),
    descriptionLocked: description.length > MAX_DESCRIPTION || description !== (raw.description ?? ''),
    due: raw.due ?? null,
    timeZone: raw.timeZone ?? null,
    priority: raw.priority ?? 0,
    progress: raw.progress ?? 'needs-action',
    estimatedDuration: raw.estimatedDuration ?? null,
    scheduled: !!raw['morgen.so:derived']?.scheduled,
    updated: raw.updated ?? null
  }
}

/** Morgen's calendar id is base64url of ["accountId","calendar"]; for a Google account, a person's
 *  address is their primary calendar. Not documented by Morgen, but it is how its own ids are made. */
export function personCalendarId(accountId: string, email: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify([accountId, email]))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function attendee(email: string): Record<string, unknown> {
  return {
    '@type': 'Participant',
    name: email.split('@')[0],
    email,
    roles: { attendee: true },
    participationStatus: 'needs-action'
  }
}

export function cleanEmails(list: string[] | undefined): string[] {
  const out: string[] = []
  for (const raw of list ?? []) {
    const email = raw.trim().toLowerCase()
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !out.includes(email)) out.push(email)
  }
  return out
}

/** The body of /events/create from the panel's draft. */
export function createBody(draft: EventDraft): Record<string, unknown> {
  const title = draft.title.trim()
  if (!title) throw fail('invalid_params', 'An event needs a title.')
  const body: Record<string, unknown> = {
    accountId: draft.accountId,
    calendarId: draft.calendarId,
    title,
    start: draft.start,
    duration: draft.duration,
    timeZone: draft.allDay ? null : draft.timeZone,
    showWithoutTime: draft.allDay
  }
  if (draft.description?.trim()) {
    body.description = draft.description
    body.descriptionContentType = 'text/plain'
  }
  if (draft.location?.trim()) body.locations = { '1': { '@type': 'Location', name: draft.location.trim() } }
  const invite = cleanEmails(draft.invite)
  if (invite.length) body.participants = Object.fromEntries(invite.map((e) => [e, attendee(e)]))
  if (draft.videoCall) body['morgen.so:requestVirtualRoom'] = 'default'
  if (draft.free) body.freeBusyStatus = 'free'
  // A planned session of a Morgen task (task.plan).
  if (draft.taskId) body['morgen.so:metadata'] = { taskId: draft.taskId }
  const rule = repeatRule(draft.repeat, draft.start)
  if (rule) body.recurrenceRules = [rule]
  return body
}

const WEEKDAY_CODES = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa']

/** A repeat choice as Morgen's recurrence rule (verified live: weekly by day). */
export function repeatRule(repeat: string | undefined, start: string): Record<string, unknown> | null {
  if (!repeat) return null
  const rule = (frequency: string, days?: string[]) => ({
    '@type': 'RecurrenceRule',
    frequency,
    interval: 1,
    ...(days ? { byDay: days.map((day) => ({ '@type': 'NDay', day })) } : {})
  })
  const [y, m, d] = start.slice(0, 10).split('-').map(Number)
  const weekday = WEEKDAY_CODES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  if (repeat === 'daily') return rule('daily')
  if (repeat === 'weekdays') return rule('weekly', ['mo', 'tu', 'we', 'th', 'fr'])
  if (repeat === 'weekly') return rule('weekly', [weekday])
  if (repeat === 'monthly') return rule('monthly')
  if (repeat === 'yearly') return rule('yearly')
  throw fail('invalid_params', `Unknown repeat "${repeat}".`)
}

/** The body of /events/update: only what changed, timing always as four fields together. */
export function updateBody(ref: EventRef, patch: EventPatch): Record<string, unknown> {
  const body: Record<string, unknown> = { accountId: ref.accountId, calendarId: ref.calendarId, id: ref.id }
  if (patch.title !== undefined) {
    if (!patch.title.trim()) throw fail('invalid_params', 'An event needs a title.')
    body.title = patch.title.trim()
  }
  if (patch.description !== undefined) {
    body.description = patch.description
    body.descriptionContentType = 'text/plain'
  }
  // The same key replaces the location; `locations: null` removes it (an empty map does nothing,
  // a null entry is refused: both verified live).
  if (patch.location !== undefined)
    body.locations = patch.location.trim() ? { [patch.locationKey || '1']: { '@type': 'Location', name: patch.location.trim() } } : null
  const timing = [patch.start, patch.duration, patch.allDay, patch.timeZone]
  if (timing.some((v) => v !== undefined)) {
    if (patch.start === undefined || patch.duration === undefined || patch.allDay === undefined)
      throw fail('invalid_params', 'Start, duration and all-day go together.')
    body.start = patch.start
    body.duration = patch.duration
    body.showWithoutTime = patch.allDay
    body.timeZone = patch.allDay ? null : (patch.timeZone ?? null)
  }
  const invite = cleanEmails(patch.invite)
  const people: Record<string, unknown> = {}
  for (const e of invite) people[e] = attendee(e)
  for (const k of patch.uninvite ?? []) people[k] = null
  if (Object.keys(people).length) body.participants = people
  if (patch.videoCall) body['morgen.so:requestVirtualRoom'] = 'default'
  if (patch.free !== undefined) body.freeBusyStatus = patch.free ? 'free' : 'busy'
  return body
}

// ---------- the key ----------

/** Where the key lives: the OS keychain when Orca has one, else the plugin's own storage. */
async function useKeychain(orca: OrcaWorkerApi): Promise<boolean> {
  try {
    const { status } = await orca.host.call('secrets.protection')
    return status === 'os-keyring'
  } catch {
    return false
  }
}

async function readKey(orca: OrcaWorkerApi): Promise<string | null> {
  if (await useKeychain(orca)) {
    const value = await orca.secrets.get(KEY)
    if (value) return value
  }
  const stored = await orca.storage.get(KEY)
  return typeof stored === 'string' && stored ? stored : null
}

async function status(orca: OrcaWorkerApi): Promise<AuthStatus> {
  const keychain = await useKeychain(orca)
  if (keychain && (await orca.secrets.get(KEY))) return { connected: true, storedIn: 'keychain' }
  const stored = await orca.storage.get(KEY)
  if (typeof stored === 'string' && stored) return { connected: true, storedIn: 'storage' }
  return { connected: false, storedIn: null }
}

/** What a pasted key may carry around it: quotes, "ApiKey ", a MORGEN_API_KEY= line. */
export function cleanKey(value: string): string {
  return value
    .trim()
    .replace(/^MORGEN_API_KEY\s*[=:]\s*/i, '')
    .replace(/^["']|["'],?$/g, '')
    .replace(/^ApiKey\s+/i, '')
    .trim()
}

// ---------- weeks of events ----------

/** `rev`: the number of the last change made to it here (see `change`), so a panel copy can be compared. */
type WeekEntry = { week: string; accountId: string; from: string; to: string; events: MEvent[]; loadedAt: number; rev?: number }

function isEntry(v: unknown): v is WeekEntry {
  const e = v as WeekEntry
  return !!e && typeof e.week === 'string' && typeof e.accountId === 'string' && Array.isArray(e.events) && typeof e.loadedAt === 'number'
}

/** Rough UTC span of an event, wide enough to never miss its week (zones go to ±14 h). */
function roughSpan(event: MEvent): [number, number] {
  const start = Date.parse(event.start + 'Z')
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(event.duration)
  const ms = m ? ((+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * 24 * 60 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0)) * 60_000 + +(m[5] ?? 0) * 1000 : 0
  const pad = 15 * 60 * 60_000
  return [start - pad, start + ms + pad]
}

/** Node timers have unref(); the DOM typings do not know it. */
function unref(handle: unknown): void {
  ;(handle as { unref?: () => void } | null)?.unref?.()
}

let stopWorker: (() => Promise<void>) | null = null
/** Orca awaits it before the worker stops: the reminder timer and waiting notifications end with it, and the weeks not written yet are written. */
export async function deactivate(): Promise<void> {
  const stop = stopWorker
  stopWorker = null
  await stop?.()
}

/** Tests keep notifications off alerter, also on a Mac that has it. */
let testNotify: NotifierOptions | null = null
export function useNotifyOptions(options: NotifierOptions | null): void {
  testNotify = options
}

/** Tests run the checks by hand (checkReminders); Orca runs them on its own. */
let autoReminders = true
let checkNow: (() => Promise<void>) | null = null
/** Tests: false turns off every check the worker starts itself (the timer, after a week is read). */
export function useReminders(auto: boolean): void {
  autoReminders = auto
}
/** Runs one reminder check now (tests). */
export function checkReminders(): Promise<void> {
  return checkNow ? checkNow() : Promise.resolve()
}

/** Orca checks answers as strict JSON too: no `undefined` anywhere. */
export function jsonOnly<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

export default function activate(orca: OrcaWorkerApi): void {
  /** orca.panels.handle, with every answer sent as strict JSON (see jsonOnly). */
  const serve: OrcaWorkerApi['panels']['handle'] = ((name: string, fn: (input: never, ctx: never) => unknown) =>
    orca.panels.handle(name as never, (async (input: never, ctx: never) => jsonOnly(await fn(input, ctx))) as never)) as never
  const auto = autoReminders
  const notifier = createNotifier(orca as unknown as Parameters<typeof createNotifier>[0], 'morgen-orca', new URL('../assets/notify.png', import.meta.url), { app: 'Calendar', ...testNotify })
  const budget: Budget = { remaining: null, resetAt: 0 }
  /** New for each start of the worker: a panel copy from an earlier start never looks the same. */
  const life = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  let cals: CalData | null = null
  const weeks = new Map<string, WeekEntry>()
  /** Week -> when it was last asked, so the cap on kept weeks drops the one not used for longest. */
  const usedAt = new Map<string, number>()
  let tasks: TaskData | null = null
  const busy = new Map<string, BusyData & { refused?: string }>()
  /** Grows on connect and disconnect: an answer for the old key must not be kept. */
  let epoch = 0
  /** Two asks for the same week share one Morgen call. */
  const inFlight = new Map<string, Promise<WeekEntry>>()
  /**
   * Why the last background read of a week (by `week|account`) or of the tasks failed, until one
   * succeeds. `until`: a used-up window, said again with the minutes left.
   */
  type Why = { message: string; until: number }
  const behindErrors = new Map<string, Why>()
  let tasksError: Why | null = null
  const whyOf = (e: Fail): Why => ({ message: e.message, until: e.code === 'rate_limited' ? (budget.limitedUntil ?? 0) : 0 })
  /** The words to show now; a window that has ended says nothing (the next read tells). */
  const said = (why: Why | null | undefined): string | null =>
    !why ? null : !why.until ? why.message : Date.now() < why.until ? limitMessage(why.until) : null
  /** Changes to kept weeks, numbered, for reads that were on their way (see `change`). */
  let seq = 0
  const journal: { seq: number; accountId: string; apply: (entry: WeekEntry) => void }[] = []
  /** The same for tasks: ids changed (null = gone from the open list) since a list read started. */
  let taskSeq = 0
  const taskJournal: { seq: number; id: string; task: MTask | null }[] = []

  const below = (points: number) => budget.remaining !== null && Date.now() < budget.resetAt && budget.remaining < points
  const lowBudget = () => below(LOW_BUDGET)
  /** How old a copy may get before a read behind it: longer while points are short. */
  const keepFor = (ms: number) => (below(BUSY_BUDGET) ? ms * SLOW_FACTOR : ms)

  let hydrated: Promise<void> | null = null
  function hydrate(): Promise<void> {
    hydrated ??= (async () => {
      try {
        const c = (await orca.storage.get(CALS_KEY)) as CalData | null
        if (!cals && c && Array.isArray(c.calendars)) cals = c
        const t = (await orca.storage.get(TASKS_KEY)) as TaskData | null
        if (!tasks && t && Array.isArray(t.tasks)) tasks = t
        const w = await orca.storage.get(WEEKS_KEY)
        if (Array.isArray(w)) for (const e of w) if (isEntry(e) && !weeks.has(`${e.week}|${e.accountId}`)) weeks.set(`${e.week}|${e.accountId}`, e)
      } catch (e) {
        orca.log(`kept data not read: ${(e as Error).message}`)
      }
    })()
    return hydrated
  }

  let writing: Promise<unknown> = Promise.resolve()
  let weeksTimer: ReturnType<typeof setTimeout> | null = null
  /** Writes the kept weeks after PERSIST_MS without a new change; `now` writes at once. */
  function persistWeeks(now = false): void {
    if (weeksTimer !== null) clearTimeout(weeksTimer)
    weeksTimer = null
    if (!now) {
      weeksTimer = setTimeout(() => persistWeeks(true), PERSIST_MS)
      unref(weeksTimer)
      return
    }
    const keep = [...weeks.values()].sort((a, b) => b.loadedAt - a.loadedAt).slice(0, KEEP_WEEKS)
    writing = writing.then(() => orca.storage.set(WEEKS_KEY, keep as never)).catch((e) => orca.log(`weeks not kept: ${(e as Error).message}`))
  }

  /**
   * At most KEEP_WEEKS weeks in memory: the ones not asked for longest go first. The weeks the
   * reminders and the status bar need stay (the weeks on screen are the ones asked last).
   */
  function trimWeeks(): void {
    const all = new Set([...weeks.values()].map((e) => e.week))
    if (all.size <= KEEP_WEEKS) return
    const t = Date.now()
    const needed = new Set([weekAt(t), weekAt(t + COVER_MS), weekAt(t + STATUS_AHEAD_MS)].map((w) => w.week))
    const old = [...all].filter((w) => !needed.has(w)).sort((a, b) => (usedAt.get(a) ?? 0) - (usedAt.get(b) ?? 0))
    for (const w of old.slice(0, all.size - KEEP_WEEKS)) {
      for (const [id, entry] of weeks) if (entry.week === w) weeks.delete(id)
      usedAt.delete(w)
    }
  }
  function persistTasks(): void {
    writing = writing.then(() => (tasks ? orca.storage.set(TASKS_KEY, tasks as never) : orca.storage.delete(TASKS_KEY))).catch((e) => orca.log(`tasks not kept: ${(e as Error).message}`))
  }
  function persistCals(): void {
    writing = writing.then(() => (cals ? orca.storage.set(CALS_KEY, cals as never) : orca.storage.delete(CALS_KEY))).catch((e) => orca.log(`calendars not kept: ${(e as Error).message}`))
  }

  /**
   * The key, read once from the keychain or storage and kept in memory: set on connect, cleared on
   * disconnect. A 401 forgets it, so the next call reads the store again.
   */
  let keyNow: Promise<string | null> | null = null
  function currentKey(): Promise<string | null> {
    if (keyNow) return keyNow
    const read = readKey(orca)
    keyNow = read
    // Only a key is kept: no key (a keychain not unlocked yet) or a failed read is read again next time.
    const drop = () => void (keyNow === read && (keyNow = null))
    read.then((value) => value || drop(), drop)
    return read
  }

  async function key(): Promise<string> {
    await hydrate()
    const value = await currentKey()
    if (!value) throw fail('not_permitted', 'Not connected to Morgen.')
    return value
  }

  /** Every call goes through here, so a refused key shows Connect in every panel. */
  async function morgen<T>(method: 'GET' | 'POST', path: string, options: { body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
    try {
      return await call<T>(await key(), method, path, { ...options, budget })
    } catch (error) {
      if ((error as Fail).status === 401) {
        keyNow = null
        orca.panels.post('auth.changed', { connected: false, storedIn: null })
      }
      throw error
    }
  }

  async function forget(): Promise<void> {
    await hydrate()
    epoch += 1
    cals = null
    calsLoading = null
    tasks = null
    weeks.clear()
    usedAt.clear()
    busy.clear()
    inFlight.clear()
    behindErrors.clear()
    tasksError = null
    journal.length = 0
    taskJournal.length = 0
    persistCals()
    persistWeeks(true)
    persistTasks()
    await writing
  }

  /** One calendar read at a time: the weeks read side by side all need it. */
  let calsLoading: Promise<CalData> | null = null
  async function loadCals(fresh: boolean): Promise<CalData> {
    await hydrate()
    if (cals && !fresh && Date.now() - cals.loadedAt < CALS_MS) return cals
    // A fresh ask joins a read already on its way: that one has just started.
    calsLoading ??= readCals().finally(() => (calsLoading = null))
    return calsLoading
  }

  async function readCals(): Promise<CalData> {
    const started = epoch
    const raw = await morgen<{ data: { calendars: RawCal[] } }>('GET', '/calendars/list')
    const calendars = toCals(raw.data.calendars)
    const stored = await orca.storage.get(HIDDEN_KEY)
    const hidden = Array.isArray(stored)
      ? (stored as string[]).filter((id) => calendars.some((c) => c.id === id))
      : calendars.filter((c) => !c.visibleInMorgen).map((c) => c.id)
    if (epoch !== started) throw fail('conflict', 'The Morgen account changed while loading.')
    cals = { calendars, hidden, loadedAt: Date.now() }
    persistCals()
    return cals
  }

  async function fetchWeek(ask: WeekAsk, accountId: string): Promise<WeekEntry> {
    const id = `${ask.week}|${accountId}`
    const running = inFlight.get(id)
    if (running) return running
    const started = epoch
    const since = seq
    const work = (async () => {
      try {
        const { calendars } = await loadCals(false)
        const ids = calendars.filter((c) => c.accountId === accountId).map((c) => c.id)
        if (!ids.length) throw fail('invalid_params', 'This account has no calendars.')
        const raw = await morgen<{ data: { events: RawEvent[] } }>('GET', '/events/list', {
          query: { accountId, calendarIds: ids.join(','), start: ask.from, end: ask.to }
        })
        const entry: WeekEntry = { week: ask.week, accountId, from: ask.from, to: ask.to, events: raw.data.events.map(toEvent), loadedAt: Date.now() }
        // Morgen was read before the changes made meanwhile: put them back on top of its answer.
        for (const change of journal) if (change.seq > since && change.accountId === accountId) change.apply(entry)
        if (epoch === started) {
          weeks.set(id, entry)
          trimWeeks()
          behindErrors.delete(id)
          persistWeeks()
          // New events may start within minutes.
          if (auto) void check()
        }
        return entry
      } finally {
        inFlight.delete(id)
      }
    })()
    inFlight.set(id, work)
    return work
  }

  /**
   * Every change to kept weeks goes through here: it is applied to them now, and noted, so a week
   * read from Morgen before it (and answered after) gets it too instead of undoing it.
   */
  function change(accountId: string, apply: (entry: WeekEntry) => void): void {
    seq += 1
    journal.push({ seq, accountId, apply })
    // Reads in flight started at most a minute ago: older notes are not needed.
    if (journal.length > 200) journal.splice(0, journal.length - 200)
    for (const entry of weeks.values())
      if (entry.accountId === accountId) {
        apply(entry)
        entry.rev = seq
      }
    persistWeeks()
  }

  /** One background read per week and account at a time (fetchWeek shares one in flight). */
  function refreshBehind(ask: WeekAsk, accountId: string): void {
    const id = `${ask.week}|${accountId}`
    // Already on its way: the read that started it says when it lands (one post per read).
    if (inFlight.has(id)) return
    const started = epoch
    fetchWeek(ask, accountId)
      .then(() => {
        behindErrors.delete(id)
        if (epoch === started) orca.panels.post('weeks.updated', { week: ask.week })
      })
      .catch((e: Fail) => {
        orca.log(`background week ${ask.week} failed: ${e.message}`)
        // Shown with the copy on the next ask (a refused key already showed Connect).
        if (epoch === started) behindErrors.set(id, whyOf(e))
      })
  }

  /** After a change: the event leaves every kept week of its account, and joins the weeks it falls in. */
  function placeEvent(event: MEvent, removeId?: string): void {
    const [from, to] = roughSpan(event)
    change(event.accountId, (entry) => {
      let events = entry.events.filter((e) => e.id !== event.id && e.id !== removeId)
      if (Date.parse(entry.from) < to && Date.parse(entry.to) > from) events = [...events, event]
      entry.events = events
    })
  }

  function dropEvent(accountId: string, id: string): void {
    change(accountId, (entry) => (entry.events = entry.events.filter((e) => e.id !== id)))
  }

  /** A change to a whole series: every kept week of that account is read again on next ask. */
  function staleAccount(accountId: string): void {
    change(accountId, (entry) => (entry.loadedAt = 0))
  }

  /** A task ticked or unticked: its planned sessions in the calendar follow (one write for all: persistWeeks waits). */
  function taskProgress(taskId: string, progress: string): void {
    // Every account, also one whose week is on its way and has the session: change() notes it for that read.
    const accounts = new Set<string>([...(cals?.calendars ?? []).map((c) => c.accountId), ...[...weeks.values()].map((e) => e.accountId)])
    for (const accountId of accounts)
      change(accountId, (entry) => (entry.events = entry.events.map((e) => (e.taskId === taskId ? { ...e, progress } : e))))
  }

  async function readTask(id: string): Promise<MTask> {
    const raw = await morgen<{ data: { task: RawTask | null } }>('GET', '/tasks', { query: { id } })
    if (!raw.data.task || raw.data.task.deleted) throw fail('conflict', 'This task no longer exists in Morgen.', 404)
    return toTask(raw.data.task)
  }

  function keepTask(task: MTask | null, id = task?.id ?? ''): void {
    const open = !!task && task.progress !== 'completed' && task.progress !== 'cancelled'
    taskSeq += 1
    taskJournal.push({ seq: taskSeq, id, task: open ? task : null })
    if (taskJournal.length > 200) taskJournal.splice(0, taskJournal.length - 200)
    if (tasks) tasks = { ...tasks, tasks: [...tasks.tasks.filter((t) => t.id !== id), ...(open && task ? [task] : [])] }
    persistTasks()
  }

  // ---------- handlers ----------

  /** A web link in Orca's own browser (the panel asked the person where to open it). */
  serve('link.orca', async ({ url }) => {
    await openInOrca(String(url ?? ''), undefined, await focusedWorktree(() => orca.host.call('workspace.readContext')))
    return { ok: true as const }
  })

  serve('auth.status', () => status(orca))

  serve('auth.connect', async ({ key: value }) => {
    const clean = cleanKey(value)
    if (!clean) throw fail('invalid_params', 'Paste your Morgen API key first.')
    // Prove the key works before keeping it. Its own budget: a pause of the old key is not this one's.
    const trial: Budget = { remaining: null, resetAt: 0 }
    const raw = await call<{ data: { calendars: RawCal[] } }>(clean, 'GET', '/calendars/list', { budget: trial })
    Object.assign(budget, trial, { limitedUntil: trial.limitedUntil ?? 0 })
    if (await useKeychain(orca)) {
      await orca.secrets.set(KEY, clean)
      await orca.storage.delete(KEY)
    } else {
      await orca.storage.set(KEY, clean)
    }
    keyNow = Promise.resolve(clean)
    await forget()
    await orca.storage.delete(HIDDEN_KEY)
    await orca.storage.delete(REMIND_KEY)
    const calendars = toCals(raw.data.calendars)
    cals = { calendars, hidden: calendars.filter((c) => !c.visibleInMorgen).map((c) => c.id), loadedAt: Date.now() }
    persistCals()
    const result = await status(orca)
    orca.panels.post('auth.changed', result)
    orca.log(`connected, key kept in ${result.storedIn}`)
    return result
  })

  serve('auth.disconnect', async () => {
    if (await useKeychain(orca)) await orca.secrets.delete(KEY)
    await orca.storage.delete(KEY)
    keyNow = null
    await forget()
    await orca.storage.delete(HIDDEN_KEY)
    await orca.storage.delete(PEOPLE_KEY)
    await orca.storage.delete(REMIND_KEY)
    await orca.storage.delete(REMINDED_KEY)
    const result = await status(orca)
    orca.panels.post('auth.changed', result)
    return result
  })

  let remindWrites: Promise<unknown> = Promise.resolve()

  async function chosenReminders(): Promise<Record<string, boolean>> {
    const stored = await orca.storage.get(REMIND_KEY)
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, boolean>) : {}
  }

  async function remindOf(data: { calendars: MCal[]; hidden: string[] } | null): Promise<Record<string, boolean>> {
    return data ? remindMap(data.calendars, data.hidden, await chosenReminders()) : {}
  }

  async function calsAnswer(fresh: boolean): Promise<CalData> {
    const data = await loadCals(fresh)
    return { ...data, remind: await remindOf(data) }
  }

  serve('cals.load', ({ fresh }) => calsAnswer(!!fresh))

  serve('cals.hide', async ({ hidden }) => {
    const clean = [...new Set(hidden.filter((id) => typeof id === 'string'))]
    await orca.storage.set(HIDDEN_KEY, clean)
    if (cals) {
      cals = { ...cals, hidden: clean }
      persistCals()
    }
    return { hidden: clean, remind: await remindOf(cals) }
  })

  serve('cals.remind', async ({ calendarId, on }) => {
    if (typeof calendarId !== 'string' || !calendarId) throw fail('invalid_params', 'Which calendar?')
    // One change at a time: two quick clicks must not read the same old list.
    const work = remindWrites.then(async () => {
      const chosen = { ...(await chosenReminders()), [calendarId]: !!on }
      // Calendars gone from Morgen leave the list.
      if (cals) for (const id of Object.keys(chosen)) if (!cals.calendars.some((c) => c.id === id)) delete chosen[id]
      await orca.storage.set(REMIND_KEY, chosen)
    })
    remindWrites = work.catch(() => undefined)
    await work
    return { remind: await remindOf(cals) }
  })

  serve('notify.pending', () => ({ target: notifier.takePending() as ReminderTarget | null }))

  /** What the panel's copy of a week is: the same text means the same events and the same age. */
  function stampOf(parts: WeekEntry[]): string {
    return `${life}|${parts.map((p) => `${p.accountId}:${p.loadedAt}:${p.rev ?? 0}`).join(',')}`
  }

  async function weekAnswer(ask: WeekAsk): Promise<WeekData | WeekSame> {
    await hydrate()
    usedAt.set(ask.week, Date.now())
    const errors: Record<string, string> = {}
    const parts = await Promise.all(
      ask.accounts.map(async (accountId) => {
        const kept = weeks.get(`${ask.week}|${accountId}`)
        const sameSpan = kept && kept.from === ask.from && kept.to === ask.to
        const young = sameSpan && Date.now() - kept.loadedAt < keepFor(WEEK_MS)
        // The kept copy answers at once, so the panel never waits on Morgen to show a week;
        // an old one is read again behind it and the panels hear when it lands.
        if (sameSpan && !ask.fresh) {
          if (!young && !lowBudget()) refreshBehind(ask, accountId)
          const why = said(behindErrors.get(`${ask.week}|${accountId}`))
          if (why) errors[accountId] = why
          return kept
        }
        try {
          return await fetchWeek(ask, accountId)
        } catch (error) {
          const e = error as Fail
          if (e.code === 'not_permitted') throw error
          errors[accountId] = e.message
          return sameSpan ? kept : null
        }
      })
    )
    const got = parts.filter((p): p is WeekEntry => !!p)
    const stamp = stampOf(got)
    // The panel already shows this copy: a short answer, no events sent again.
    if (ask.have && ask.have === stamp && !Object.keys(errors).length) return { week: ask.week, same: true, remaining: budget.remaining }
    const answer: WeekData = {
      week: ask.week,
      events: got.flatMap((p) => p.events),
      loadedAt: got.length ? Math.min(...got.map((p) => p.loadedAt)) : 0,
      errors,
      remaining: budget.remaining,
      stamp
    }
    return answer
  }

  serve('events.week', (ask) => weekAnswer(ask))

  serve('event.create', async (draft) => {
    const raw = await morgen<{ data: { event: RawEvent } }>('POST', '/events/create', { body: createBody(draft) })
    const event = toEvent(raw.data.event)
    placeEvent(event)
    // A series comes back as one event: its days are read again (also by a read already on its way).
    if (draft.repeat) staleAccount(event.accountId)
    return { event }
  })

  serve('event.update', async ({ ref, patch, mode }) => {
    const series = !!(ref.masterEventId && mode && mode !== 'single')
    const raw = await morgen<RawEvent>('POST', '/events/update', {
      body: updateBody(ref, patch),
      query: series ? { seriesUpdateMode: mode as SeriesMode } : undefined
    })
    const event = toEvent(raw)
    if (series) staleAccount(ref.accountId)
    else placeEvent(event, ref.id)
    return { event, reload: series }
  })

  serve('event.rsvp', async ({ ref, self, status, mode }) => {
    if (!['accepted', 'tentative', 'declined'].includes(status)) throw fail('invalid_params', `Unknown answer "${status}".`)
    const series = !!(ref.masterEventId && mode && mode !== 'single')
    // Morgen wants the whole participant, roles included (verified live), keyed as it listed them.
    const body = {
      accountId: ref.accountId,
      calendarId: ref.calendarId,
      id: ref.id,
      participants: {
        [self.key]: { '@type': 'Participant', email: self.email, roles: { ...(self.roles ?? {}), attendee: true, ...(self.organizer ? { owner: true } : {}) }, participationStatus: status }
      }
    }
    const raw = await morgen<RawEvent>('POST', '/events/update', { body, query: series ? { seriesUpdateMode: mode as SeriesMode } : undefined })
    const event = toEvent(raw)
    if (series) staleAccount(ref.accountId)
    else placeEvent(event, ref.id)
    return { event, reload: series }
  })

  serve('event.delete', async ({ ref, mode }) => {
    const series = !!(ref.masterEventId && mode && mode !== 'single')
    try {
      await morgen('POST', '/events/delete', {
        body: { accountId: ref.accountId, calendarId: ref.calendarId, id: ref.id },
        query: series ? { seriesUpdateMode: mode as SeriesMode } : undefined
      })
    } catch (error) {
      // Already gone (deleted elsewhere): what was asked is true.
      if ((error as Fail).status !== 404) throw error
    }
    if (series) staleAccount(ref.accountId)
    else dropEvent(ref.accountId, ref.id)
    return { ok: true as const }
  })

  let tasksLoading: Promise<TaskData> | null = null
  function readTasks(): Promise<TaskData> {
    tasksLoading ??= loadTasksNow().finally(() => (tasksLoading = null))
    return tasksLoading
  }

  /** What the panel's copy of the task list is (see stampOf). */
  const withStamp = (t: TaskData): TaskData => ({ ...t, stamp: `${life}|${taskSeq}|${t.loadedAt}` })

  async function tasksAnswer(fresh: boolean): Promise<TaskData> {
    await hydrate()
    if (tasks && !fresh) {
      // At once from the copy; an old one is read again behind it.
      if (Date.now() - tasks.loadedAt >= keepFor(TASKS_MS) && !lowBudget() && !tasksLoading) {
        const started = epoch
        readTasks()
          .then((t) => {
            tasksError = null
            if (epoch === started) orca.panels.post('tasks.updated', { loadedAt: t.loadedAt })
          })
          .catch((e: Fail) => {
            orca.log(`background tasks failed: ${e.message}`)
            if (epoch === started) tasksError = whyOf(e)
          })
      }
      const why = said(tasksError)
      return withStamp(why ? { ...tasks, error: why } : tasks)
    }
    return withStamp(await readTasks())
  }

  serve('tasks.load', ({ fresh }) => tasksAnswer(!!fresh))

  /**
   * Everything a panel shows at its start, in one call: whether it is connected, the people, the
   * calendars, the weeks on screen and the tasks. A part that fails is left out (null, or no week):
   * the panel then asks for it alone, which shows why.
   */
  serve('panel.boot', async ({ weeks: asked }) => {
    const auth = await status(orca)
    if (!auth.connected) return { auth, people: [], cals: null, weeks: [], tasks: null }
    const [people, data] = await Promise.all([
      orca.storage.get(PEOPLE_KEY).then((v) => (Array.isArray(v) ? (v as string[]) : [])),
      calsAnswer(false).catch(() => null)
    ])
    // The accounts the panel asks for: those with at least one calendar shown.
    const off = new Set(data?.hidden ?? [])
    const accounts = [...new Set((data?.calendars ?? []).filter((c) => !off.has(c.id)).map((c) => c.accountId))]
    const [shown, list] = await Promise.all([
      accounts.length
        ? Promise.all((Array.isArray(asked) ? asked : []).map((w) => weekAnswer({ week: w.week, from: w.from, to: w.to, accounts }).catch(() => null)))
        : Promise.resolve([]),
      tasksAnswer(false).catch(() => null)
    ])
    return { auth, people, cals: data, weeks: shown.filter((w): w is WeekData => !!w && !('same' in w)), tasks: list }
  })

  async function loadTasksNow(): Promise<TaskData> {
    const started = epoch
    const since = taskSeq
    const raw = await morgen<{ data: { tasks: RawTask[] } }>('GET', '/tasks/list', { query: { limit: String(MAX_TASKS) } })
    let list = raw.data.tasks.filter((t) => !t.deleted).map(toTask)
    // A tick or edit made while the list was on its way wins over what Morgen said before it.
    for (const c of taskJournal) if (c.seq > since) list = [...list.filter((t) => t.id !== c.id), ...(c.task ? [c.task] : [])]
    const loaded: TaskData = { tasks: list, loadedAt: Date.now(), capped: raw.data.tasks.length >= MAX_TASKS }
    if (epoch === started) {
      tasks = loaded
      tasksError = null
      persistTasks()
    }
    return loaded
  }

  async function makeTask(draft: TaskDraft): Promise<MTask> {
    const title = draft.title.trim()
    if (!title) throw fail('invalid_params', 'A task needs a title.')
    const body: Record<string, unknown> = { title }
    if (draft.due) {
      body.due = draft.due
      if (draft.timeZone) body.timeZone = draft.timeZone
    }
    if (draft.priority) body.priority = draft.priority
    if (draft.estimatedDuration) body.estimatedDuration = draft.estimatedDuration
    if (draft.description) body.description = draft.description
    const raw = await morgen<{ data: { id: string } }>('POST', '/tasks/create', { body })
    let task: MTask
    try {
      task = await readTask(raw.data.id)
    } catch {
      // Created: the read-back only fills the fields. Show what was sent.
      task = { id: raw.data.id, title, description: draft.description ?? '', due: draft.due ?? null, timeZone: draft.timeZone ?? null, priority: draft.priority ?? 0, progress: 'needs-action', estimatedDuration: draft.estimatedDuration ?? null, scheduled: false, updated: new Date().toISOString(), descriptionLocked: false }
    }
    keepTask(task)
    return task
  }

  serve('task.create', async (draft: TaskDraft) => ({ task: await makeTask(draft) }))

  /**
   * A task planned in a calendar, as Morgen's own Task tab: the task, then an event in the chosen
   * calendar that carries its taskId (Morgen then marks the task scheduled; verified live).
   * If the event fails, the task stays (made) and `error` says why it is not in the calendar.
   */
  serve('task.plan', async ({ task: draft, event }) => {
    const task = await makeTask(draft)
    try {
      const raw = await morgen<{ data: { event: RawEvent } }>('POST', '/events/create', { body: createBody({ ...event, title: task.title, taskId: task.id }) })
      const planned = toEvent(raw.data.event)
      placeEvent(planned)
      const scheduled = { ...task, scheduled: true }
      keepTask(scheduled)
      return { task: scheduled, event: planned }
    } catch (error) {
      return { task, event: null, error: `The task is made, but not put in the calendar: ${(error as Error).message}` }
    }
  })

  serve('task.update', async ({ id, patch }: { id: string; patch: TaskPatch }) => {
    const body: Record<string, unknown> = { id }
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw fail('invalid_params', 'A task needs a title.')
      body.title = patch.title.trim()
    }
    // Morgen's task update refuses descriptionContentType (HTTP 400, verified live).
    if (patch.description !== undefined) body.description = patch.description
    if (patch.due !== undefined) {
      body.due = patch.due
      if (patch.due && patch.timeZone !== undefined) body.timeZone = patch.timeZone
    }
    if (patch.priority !== undefined) body.priority = patch.priority
    if (patch.estimatedDuration !== undefined) body.estimatedDuration = patch.estimatedDuration
    await morgen('POST', '/tasks/update', { body })
    const task = await readTask(id)
    keepTask(task)
    return { task }
  })

  /**
   * The calendar session a tick was on follows the task: Morgen leaves it at needs-action when the
   * task closes (verified live), and the panel would show it open again on the next read.
   * Best effort: the task itself is what was asked.
   */
  async function tickSession(session: EventRef | undefined, progress: string): Promise<void> {
    if (!session?.id) return
    try {
      await morgen('POST', '/events/update', {
        body: { accountId: session.accountId, calendarId: session.calendarId, id: session.id, 'morgen.so:metadata': { progress } }
      })
    } catch (error) {
      orca.log(`session not ticked: ${(error as Error).message}`)
    }
  }

  serve('task.close', async ({ id, session }) => {
    await morgen('POST', '/tasks/close', { body: { id } })
    await tickSession(session, 'completed')
    let task: MTask
    try {
      task = await readTask(id)
    } catch {
      task = { ...(tasks?.tasks.find((t) => t.id === id) ?? toTask({ id })), progress: 'completed' }
    }
    keepTask({ ...task, progress: 'completed' })
    taskProgress(id, 'completed')
    // A recurring task makes its next occurrence: the list is read again on next ask.
    if (tasks) tasks = { ...tasks, loadedAt: 0 }
    return { task: { ...task, progress: 'completed' } }
  })

  serve('task.reopen', async ({ id, session }) => {
    await morgen('POST', '/tasks/reopen', { body: { id } })
    await tickSession(session, 'needs-action')
    taskProgress(id, 'needs-action')
    const task = await readTask(id)
    keepTask(task)
    return { task }
  })

  serve('task.delete', async ({ id }) => {
    await morgen('POST', '/tasks/delete', { body: { id } })
    keepTask(null, id)
    return { ok: true as const }
  })

  serve('busy.get', async ({ email, from, to, fresh }) => {
    const who = cleanEmails([email])[0]
    if (!who) throw fail('invalid_params', `"${email}" is not an email address.`)
    const id = `${who}|${from}|${to}`
    const kept = busy.get(id)
    const young = kept && Date.now() - kept.loadedAt < BUSY_KEEP_MS
    // A calendar we may not see stays refused for a while: asking again costs the same 10 points.
    if (young && kept.refused) throw fail('action_failed', kept.refused, 403)
    // Availability is the first thing to give up when points run low, asked fresh or not.
    if (kept && !kept.refused && (below(BUSY_BUDGET) || (!fresh && young))) return kept
    if (below(BUSY_BUDGET)) throw fail('rate_limited', 'Paused to save Morgen points (few left in this 15-minute window).')
    const { calendars } = await loadCals(false)
    const google = calendars.filter((c) => c.provider === 'google' && c.accountEmail)
    const domain = who.split('@')[1]
    const via = google.find((c) => c.accountEmail!.endsWith('@' + domain)) ?? google[0]
    if (!via) throw fail('unavailable', 'Availability needs a Google account connected to Morgen.')
    let raw: { data: { events: RawEvent[] } }
    try {
      raw = await morgen('GET', '/events/list', { query: { accountId: via.accountId, calendarIds: personCalendarId(via.accountId, who), start: from, end: to } })
    } catch (error) {
      const e = error as Fail
      if (e.status === 403 || e.status === 404 || e.status === 400) {
        const refused = `Cannot see ${who}'s calendar from ${via.accountEmail}. They must share it (at least free/busy) with that account.`
        busy.set(id, { email: who, blocks: [], loadedAt: Date.now(), refused })
        if (busy.size > 50) busy.delete(busy.keys().next().value as string)
        throw fail('action_failed', refused, e.status)
      }
      throw error
    }
    const blocks: BusyBlock[] = raw.data.events.map((r) => ({
      start: r.start,
      timeZone: r.timeZone ?? null,
      duration: r.duration ?? 'PT0M',
      allDay: !!r.showWithoutTime,
      free: r.freeBusyStatus === 'free',
      // Their private events come without a title.
      title: (r.title ?? '').slice(0, 80)
    }))
    const data: BusyData = { email: who, blocks, loadedAt: Date.now() }
    busy.set(id, data)
    if (busy.size > 50) busy.delete(busy.keys().next().value as string)
    return data
  })

  serve('people.load', async () => {
    const stored = await orca.storage.get(PEOPLE_KEY)
    return { people: Array.isArray(stored) ? (stored as string[]) : [] }
  })

  serve('people.save', async ({ people }) => {
    const clean = cleanEmails(people).slice(0, 8)
    await orca.storage.set(PEOPLE_KEY, clean)
    return { people: clean }
  })

  // ---------- reminders, 5 minutes before ----------

  let checking = false
  /** A week the reminders could not read waits this long before the next try (week|account -> when). */
  const failedAt = new Map<string, number>()
  /** What the status bar item shows now, so Orca is told only of a change. */
  let statusShown = ''
  let calsFailedAt = -Infinity
  /** Set by deactivate(): a check on its way shows nothing more. */
  let stopped = false

  async function showStatus(item: StatusItem): Promise<void> {
    const text = JSON.stringify(item)
    if (text === statusShown) return
    try {
      await orca.host.call('statusBar.update', item)
      statusShown = text
    } catch (error) {
      orca.log(`status bar not updated: ${(error as Error).message}`)
    }
  }

  /**
   * Looks for meetings about to start: reminds of those in calendars whose reminder is on (once
   * each), and shows the next meeting of the shown calendars in the status bar. Never throws: the
   * timer and the week reads call it without waiting.
   */
  async function check(): Promise<void> {
    if (checking) return
    checking = true
    try {
      await hydrate()
      if (!(await currentKey())) return await showStatus({ id: 'next', visible: false })
      // No calendars kept and the last read failed: wait before paying 10 points again.
      if (!cals && Date.now() - calsFailedAt < REMIND_STALE_MS / 2) return
      let data: CalData
      try {
        data = cals ?? (await loadCals(false))
      } catch (error) {
        calsFailedAt = Date.now()
        throw error
      }
      const on = remindMap(data.calendars, data.hidden, await chosenReminders())
      const hiddenIds = new Set(data.hidden)
      const shown = new Set(data.calendars.filter((c) => !hiddenIds.has(c.id)).map((c) => c.id))
      const accounts = [...new Set(data.calendars.filter((c) => on[c.id] || shown.has(c.id)).map((c) => c.accountId))]
      if (!accounts.length) return await showStatus({ id: 'next', visible: false })
      const t = Date.now()
      // The kept weeks must reach ahead (reminders, status bar): the panel may show another week, or be closed.
      const spans = [weekAt(t), weekAt(t + COVER_MS), weekAt(t + STATUS_AHEAD_MS)].filter((w, i, all) => all.findIndex((x) => x.week === w.week) === i)
      for (const span of spans)
        for (const accountId of accounts) {
          const kept = weeks.get(`${span.week}|${accountId}`)
          const covered = kept && kept.from === span.from && kept.to === span.to
          // A stale copy is read again only when points allow; else it answers as it is.
          if (covered && (t - kept.loadedAt < keepFor(REMIND_STALE_MS) || lowBudget())) continue
          const id = `${span.week}|${accountId}`
          if (t - (failedAt.get(id) ?? -Infinity) < REMIND_STALE_MS / 2) continue
          try {
            await fetchWeek({ ...span, accounts: [accountId] }, accountId)
            failedAt.delete(id)
            // A panel showing this week takes the new copy now, not at its next poll.
            orca.panels.post('weeks.updated', { week: span.week })
          } catch (error) {
            failedAt.set(id, t)
            orca.log(`reminders: week ${span.week} not read: ${(error as Error).message}`)
          }
        }
      // Only the weeks the reminders and the status bar need (other kept weeks start too late).
      const seen = new Set<string>()
      const events: MEvent[] = []
      for (const span of spans)
        for (const accountId of accounts)
          for (const ev of weeks.get(`${span.week}|${accountId}`)?.events ?? [])
            if (!seen.has(ev.id + '|' + ev.calendarId)) seen.add(ev.id + '|' + ev.calendarId), events.push(ev)
      const byId = new Map(data.calendars.map((c) => [c.id, c]))
      const next = nextMeeting(events, shown, Date.now())
      await showStatus(statusItem(next, next ? byId.get(next.ev.calendarId) : undefined, Date.now()))
      const stored = await orca.storage.get(REMINDED_KEY)
      const reminded = keepReminded(stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, number>) : {}, Date.now())
      const due = dueReminders(events, on, reminded, Date.now())
      if (!due.length) {
        if (stored && Object.keys(reminded).length !== Object.keys(stored).length) await orca.storage.set(REMINDED_KEY, reminded)
        return
      }
      // Kept before they show: a restart in between must not show them twice.
      for (const d of due) reminded[d.key] = Date.now()
      await orca.storage.set(REMINDED_KEY, reminded)
      for (const d of due) {
        if (stopped) return
        try {
          await notifier.show(reminderNote(d, byId.get(d.ev.calendarId), Date.now()))
        } catch (error) {
          orca.log(`reminder not shown: ${(error as Error).message}`)
        }
      }
    } catch (error) {
      orca.log(`reminders: ${(error as Error).message}`)
      // An old "in 12 min" must not stay: hidden until a check succeeds.
      await showStatus({ id: 'next', visible: false })
    } finally {
      checking = false
    }
  }
  checkNow = check

  let timer: ReturnType<typeof setInterval> | null = null
  let first: ReturnType<typeof setTimeout> | null = null
  if (auto) {
    // The worker's own timer: Orca keeps the worker running while the plugin is enabled (it has a
    // status bar item), so reminders come with no panel open. Unref'd: it never holds Node alone.
    timer = setInterval(() => void check(), REMIND_EVERY_MS)
    // At start: catches up on meetings starting within 5 min that were not reminded yet.
    first = setTimeout(() => void check(), 3_000)
    unref(timer)
    unref(first)
  }
  stopWorker = async () => {
    stopped = true
    if (timer !== null) clearInterval(timer)
    if (first !== null) clearTimeout(first)
    timer = first = null
    notifier.dispose()
    if (checkNow === check) checkNow = null
    // Weeks waiting for their write are written now.
    if (weeksTimer !== null) persistWeeks(true)
    await writing
  }
}
