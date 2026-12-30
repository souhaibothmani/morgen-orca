// The Morgen panel: plain DOM in Orca's sandboxed frame. It talks only to the plugin's own
// worker (`orca.plugin.request`), which is the part that calls Morgen.
// Screens: Connect -> Calendar (1 or 3 days) / Tasks, and the event and task pages.
import { flushKeptNow, keep, kept, keptLoaded, loadKept, onKeptLate } from './keep.js'
import { installAccents } from './accent.js'
import { openLink as chooseLink } from './links.js'
import {
  HOUR,
  MIN,
  TIME_GROUP,
  addDays,
  alertLabel,
  applyPatch,
  atLocal,
  colorOf,
  dayKey,
  daysBetween,
  minutesInDay,
  dayLabel,
  draftOf,
  draftSpan,
  dueLabel,
  dueOf,
  eventPatch,
  eventsOnDay,
  formatDuration,
  freeSlots,
  hasTime,
  hhmm,
  initials,
  isDone,
  isEmail,
  keyToMs,
  layout,
  localToMs,
  merge,
  minutesOf,
  moved,
  nameOf,
  parseDuration,
  personColor,
  rangeLabel,
  rebase,
  shiftDays,
  spanOf,
  taskDay,
  taskSections,
  timingOf,
  weekOf,
  weekSpan,
  weekdayOf,
  weeksFor
} from './logic.js'

const orca = window.orca
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
/**
 * What the panel showed last (calendars, people, weeks on screen, tasks): drawn at once on the next
 * start. In the plugin's storage, apart from keep.js's state: it is the big one.
 */
const SNAP_KEY = 'panel.snapshot'
/** A bigger snapshot is not written (the plugin's storage is 5 MB in all, the worker's keys too). */
const SNAP_MAX = 300_000
/** A storage that does not answer does not hold the first screen back longer than this. */
const LOAD_MS = 1500
/** The longest text kept of one field of a draft. */
const FIELD_MAX = 20_000
/** An older snapshot is not drawn: what it shows is too far from today. */
const SNAP_AGE = 7 * 24 * HOUR
/** An older kept page (keep.js) does not come back: the draft is stale. */
const PAGE_AGE = 7 * 24 * HOUR
/** Weeks of events and of people's busy time kept in the panel (as the worker's KEEP_WEEKS). */
const KEEP_WEEKS = 12
const HOUR_PX = 48
const SNAP = 15
const API_PAGE = 'https://platform.morgen.so/developers-api'
/** The availability timeline in the event page runs over these hours. */
const LINE_FROM = 7
const LINE_TO = 21

// ---------- icons (lucide paths, drawn inline: the frame has no network) ----------

const ICONS = {
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  video: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  bellOff:
    '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>'
}

function icon(name, cls) {
  const span = document.createElement('span')
  span.innerHTML = `<svg viewBox="0 0 24 24"${cls ? ` class="${cls}"` : ''}>${ICONS[name]}</svg>`
  return span.firstChild
}

// ---------- tiny DOM helper ----------

/**
 * h('div', { class, key, keep, style, onclick, ...attrs }, ...children). `key` lets render() keep
 * focus; `keep` (with a key) keeps the very same element across renders on the same screen.
 */
function h(tag, props, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'key') el.dataset.k = v
    else if (k === 'keep') el.dataset.keep = ''
    else if (k === 'style' && typeof v === 'object') for (const [name, value] of Object.entries(v)) el.style.setProperty(name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), value)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value') el.value = v
    else if (k === 'checked') el.checked = true
    else if (k === 'disabled') el.disabled = true
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c)
  }
  return el
}

// ---------- state ----------

const today = () => dayKey(Date.now())

/** The kept view (keep.js). The day shown and the grid's scroll come back the same day only. */
function loadView() {
  const v = kept('view')
  if (!v || typeof v !== 'object') return { days: 3, tab: 'cal', start: today() }
  const view = { days: v.days === 1 ? 1 : 3, tab: v.tab === 'tasks' ? 'tasks' : 'cal', start: today() }
  if (v.on === today() && /^\d{4}-\d{2}-\d{2}$/.test(v.start ?? '')) {
    view.start = v.start
    if (typeof v.gridTop === 'number') S.gridTop = v.gridTop
  }
  return view
}

function saveView() {
  keepWhere()
}

const S = {
  auth: null,
  cals: null,
  /** week (Monday key) -> the worker's WeekData */
  weeks: {},
  tasks: null,
  /** The worker's stamp of the task list shown (see takeTasks). */
  tasksStamp: null,
  /** Tasks ticked here, newest first, so they can be unticked (Morgen lists open tasks only). */
  done: [],
  people: [],
  /** `${email}|${week}` -> { blocks } or { error } */
  busy: {},
  /** Read from keep.js at the start (see start()). */
  view: { days: 3, tab: 'cal', start: today() },
  /** null, or the event / task page: { kind, ev | task, draft } */
  page: null,
  /** A card over the calendar: { kind: 'view', ev, anchor } or { kind: 'create', mode, draft, anchor }. */
  pop: null,
  /** The open drop-down: 'cals', 'people' or 'add'. */
  menu: null,
  pending: 0,
  /** Changes on their way to Morgen. */
  syncing: 0,
  /** Loads to run when no card, page or save is open (see flushWanted). */
  want: { weeks: false, tasks: false },
  error: null,
  /** When a used-up-window error ends ({ text, at }), see run(). */
  errorEnds: null,
  /** A question with buttons over everything (repeating events). */
  ask: null,
  key: '',
  newTask: '',
  newTaskDay: '',
  personInput: '',
  personError: null,
  deleteArmed: false,
  gridTop: null
}

const busyNow = () => S.pending > 0
/** Grows with every change made here, so a load asked before it does not undo it. */
let edits = 0
/** People's busy time is asked again after this. */
const BUSY_MS = 30 * 60_000
/** After a failure that may pass (points, network), ask again sooner. */
const BUSY_RETRY_MS = 5 * 60_000
const calsById = () => new Map((S.cals?.calendars ?? []).map((c) => [c.id, c]))
const hidden = () => new Set(S.cals?.hidden ?? [])

/** Accounts that have at least one calendar shown: only those are read. */
function shownAccounts() {
  const off = hidden()
  return [...new Set((S.cals?.calendars ?? []).filter((c) => !off.has(c.id)).map((c) => c.accountId))]
}

function shownDays() {
  return Array.from({ length: S.view.days }, (_, i) => addDays(S.view.start, i))
}

/** Every loaded event once, from the weeks given (all loaded weeks by default). */
function allEvents(weeks = Object.keys(S.weeks)) {
  const seen = new Map()
  for (const w of weeks) for (const ev of S.weeks[w]?.events ?? []) if (!seen.has(ev.id + '|' + ev.calendarId)) seen.set(ev.id + '|' + ev.calendarId, ev)
  return [...seen.values()]
}

function visibleEvents() {
  const off = hidden()
  return onePerMeeting(allEvents(weeksFor(S.view.start, S.view.days)).filter((ev) => !off.has(ev.calendarId)))
}

/**
 * The same meeting in two of your calendars (same iCalendar UID, same start) shows once, as Morgen
 * shows it: the copy you organize, else the one in the calendar listed first.
 */
function onePerMeeting(events) {
  const order = new Map((S.cals?.calendars ?? []).map((c, i) => [c.id, i]))
  const rank = (ev) => (ev.participants.some((p) => p.self && p.organizer) ? -1 : 0) * 1000 + (order.get(ev.calendarId) ?? 999)
  const best = new Map()
  const out = []
  for (const ev of events) {
    if (!ev.uid) {
      out.push(ev)
      continue
    }
    // The instant, not the local time: Google and Microsoft may write the same start in other zones.
    const key = `${ev.uid}|${spanOf(ev).startMs}`
    const kept = best.get(key)
    if (!kept || rank(ev) < rank(kept)) best.set(key, ev)
  }
  return [...out, ...best.values()]
}

// ---------- worker calls ----------

/**
 * Orca checks every request input as strict JSON: one `undefined` anywhere (a `mode` left out for
 * an event that does not repeat) makes it "input: Invalid input". Sent as JSON, it drops them.
 */
const request = (name, input) => orca.plugin.request(name, input === undefined ? undefined : JSON.parse(JSON.stringify(input)))

/** The refresh button turns while a load or a save is on its way. */
function showSpin() {
  const button = root.querySelector('[aria-label="Refresh"]')
  if (button) button.classList.toggle('spin', busyNow() || !!S.syncing)
}

/**
 * Runs a worker call; an error shows in the bar (unless `quiet`) and answers undefined.
 * A quiet call that goes well only turns the refresh button: the caller draws what changed.
 */
async function run(work, quiet = false) {
  S.pending += 1
  if (!quiet) S.error = null
  // The Tasks tab says "Loading tasks…" while there are none yet.
  const draw = () => (!quiet || (!S.tasks && S.view.tab === 'tasks') ? render() : showSpin())
  draw()
  let failed = false
  try {
    return await work()
  } catch (e) {
    failed = true
    if (e && e.code === 'not_permitted' && /key|Connect|Not connected/i.test(e.message || '')) lostKey()
    if (!quiet || (e && e.code !== 'not_permitted')) {
      S.error = (e && e.message) || String(e)
      // Morgen's used-up window says its minutes once: the line goes when they have passed.
      const left = e && e.code === 'rate_limited' && /New reads in (\d+) min/.exec(S.error)
      if (left) S.errorEnds = { text: S.error, at: Date.now() + Number(left[1]) * 60_000 }
    }
    return undefined
  } finally {
    S.pending -= 1
    // Buttons drawn while busy are disabled: draw again once nothing is on its way.
    if (failed || (!S.pending && drewBusy)) render()
    else draw()
  }
}

/** Morgen refused the key: the Connect screen, and no snapshot of the old account. */
function lostKey() {
  S.auth = { connected: false, storedIn: null }
  dropSnapshot()
}

/** Disconnected: nothing of the old account stays. */
function signedOut() {
  S.cals = null
  S.weeks = {}
  S.tasks = null
  S.tasksStamp = null
  S.page = null
  pageToFind = null
  S.pop = null
  S.newTask = ''
  S.people = []
  S.busy = {}
  S.done = []
  usedAt.clear()
  keep('lastCal', undefined)
  dropSnapshot()
}

// ---------- the snapshot: the last screen, drawn at once on the next start ----------

let snapTimer = null
/** Snapshot writes one after the other, so a drop is not undone by a write before it. */
let snapWriting = Promise.resolve()

/** Keeps what is shown now, at most every 2 s (loads come in bursts). Only after good loads. */
function saveSnapshot() {
  if (snapTimer) return
  snapTimer = setTimeout(() => {
    snapTimer = null
    if (!S.auth?.connected) return
    const weeks = {}
    for (const w of weeksFor(S.view.start, S.view.days)) if (S.weeks[w]) weeks[w] = S.weeks[w]
    let snap = { auth: S.auth, cals: S.cals, people: S.people, weeks, tasks: S.tasks, savedAt: Date.now() }
    if (JSON.stringify(snap).length > SNAP_MAX) {
      // Too big: the events go without their descriptions (the start loads them again).
      const short = {}
      for (const [w, data] of Object.entries(weeks)) short[w] = { ...data, events: (data.events ?? []).map(({ description, ...ev }) => ev) }
      snap = { ...snap, weeks: short }
    }
    // Still too big: no snapshot rather than an old one (up to 7 days) drawn on the next start.
    if (JSON.stringify(snap).length > SNAP_MAX) return dropSnapshot()
    snapWriting = snapWriting.then(() => orca.storage.set(SNAP_KEY, snap)).catch(() => {})
  }, 2000)
}

async function readSnapshot() {
  const reading = Promise.resolve()
    .then(() => orca.storage.get(SNAP_KEY))
    .catch(() => null)
  const snap = await Promise.race([reading, new Promise((resolve) => setTimeout(() => resolve(null), LOAD_MS))])
  if (snap && typeof snap === 'object' && snap.auth?.connected && Date.now() - snap.savedAt < SNAP_AGE) return snap
  return null
}

function dropSnapshot() {
  clearTimeout(snapTimer)
  snapTimer = null
  snapWriting = snapWriting.then(() => (orca.storage.delete ? orca.storage.delete(SNAP_KEY) : orca.storage.set(SNAP_KEY, null))).catch(() => {})
}

// ---------- where the person was: kept across panel switches (keep.js) ----------

/** A copy of a draft or item that is safe to keep: no long text, no save flag. */
function capped(value) {
  if (typeof value === 'string') return value.length > FIELD_MAX ? value.slice(0, FIELD_MAX) : value
  if (Array.isArray(value)) return value.map(capped)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) if (k !== 'saving' && v !== undefined) out[k] = capped(v)
  return out
}

/** The draft's fields that capped() shortens: on restore they take the item's value again. */
const cutOf = (draft) => Object.keys(draft).filter((k) => typeof draft[k] === 'string' && draft[k].length > FIELD_MAX)

/** What the task page shows for a task: also its base, to see later what the person changed. */
function taskDraftOf(task) {
  return {
    title: task.title,
    day: taskDay(task) ?? '',
    time: hasTime(task) ? task.due.slice(11, 16) : '',
    priority: task.priority || 0,
    estimate: task.estimatedDuration || '',
    description: task.description || ''
  }
}

const draftFor = (kind, item) => (kind === 'event' ? draftOf(item) : taskDraftOf(item))

/** The parts last handed to keep(), as text: an unchanged part is not written again. */
const keptText = {}
/**
 * The stored parts are in and merged here: at the start when they came in time, else at the end
 * of mergeLate. Not keptLoaded(): it turns true when a late read lands, before the merge.
 */
let keptIn = false
/**
 * `stamp`: the part carries `at`, the time it last changed. Before the stored parts are in
 * (keptIn), a part first read as empty is not written: it would wipe the stored one.
 */
function keepPart(part, value, stamp = false) {
  const text = JSON.stringify(value ?? null)
  if (keptText[part] === text) return
  if (value == null && keptText[part] === undefined && !keptIn) return
  keptText[part] = text
  keep(part, value && stamp ? { ...value, at: Date.now() } : value ?? undefined)
}

/**
 * Keeps the view, the open page with its draft, the new-event card and the new task being typed.
 * Called on every render and on input. The API key is never kept.
 */
function keepWhere() {
  // Not before the kept state is read: a write now would replace it.
  if (!restored) return
  // Before the stored parts are in, the view only once the person changed it: else a late stored
  // view would lose to the default one (keep.js keeps a part written here over the stored one).
  if (keptIn || viewKey() !== startView) keepPart('view', { days: S.view.days, tab: S.view.tab, start: S.view.start, on: today(), gridTop: S.gridTop })
  const p = S.page
  let page = null
  if (p && (p.kind === 'event' || p.kind === 'task')) {
    const item = p.kind === 'event' ? p.ev : p.task
    // Not the item itself (big): the draft at open, to tell on restore what the person changed.
    const base = item ? capped(p.base ?? draftFor(p.kind, item)) : null
    page = { kind: p.kind, id: item?.id ?? null, calendarId: p.ev?.calendarId ?? null, draft: capped(p.draft), base, cut: cutOf(p.draft), zone: ZONE }
  }
  // A kept page still waiting for its item stays stored as it is until the start finds it (or
  // finds it gone): the panel closing or a load failing before then must not lose the draft.
  if (S.page) pageToFind = null
  if (!pageToFind) keepPart('page', page, true)
  keepPart('pop', S.pop?.kind === 'create' ? { mode: S.pop.mode, draft: capped(S.pop.draft), anchor: S.pop.anchor ?? null } : null)
  keepPart('newTask', S.newTask ? { text: capped(S.newTask), day: S.newTaskDay } : null)
}

/** The view as restoreWhere set it (days, tab, day shown): to tell if the person changed it. */
let startView = null
const viewKey = () => `${S.view.days}|${S.view.tab}|${S.view.start}`

/** A kept page whose item the snapshot does not hold: opened once the start has found it. */
let pageToFind = null
/** Set once restoreWhere has run: keepWhere writes only after. */
let restored = false

/**
 * Puts back what keepWhere kept. Before the first render: the item shown is the snapshot's copy,
 * and the draft is brought up to it (rebase); checkRestored does it again with the worker's copy.
 */
function restoreWhere() {
  restored = true
  S.view = loadView()
  startView = viewKey()
  const nt = kept('newTask')
  if (nt && typeof nt.text === 'string') {
    S.newTask = nt.text
    S.newTaskDay = typeof nt.day === 'string' ? nt.day : ''
  }
  const p = kept('page')
  const recent = p && typeof p.at === 'number' && Date.now() - p.at < PAGE_AGE
  // A page with an item needs its base: without it every field would look changed.
  const based = p && (!p.id || (p.base && typeof p.base === 'object'))
  if (recent && based && (p.kind === 'event' || p.kind === 'task') && p.draft && typeof p.draft === 'object') {
    const draft = { ...p.draft }
    const strings = (v) => (Array.isArray(v) ? v.filter((g) => typeof g === 'string') : [])
    if (p.kind === 'event') draft.guests = strings(draft.guests)
    if (!p.id) S.page = { kind: p.kind, ev: null, task: null, draft }
    else {
      const base = p.kind === 'event' ? { ...p.base, guests: strings(p.base.guests) } : { ...p.base }
      // Another zone: the times of day are read again from the item, not those of an all-day event
      // or of a task without a time (only a day).
      const timed = p.kind === 'event' ? !base.allDay : !!base.time
      const cut = [...strings(p.cut), ...(p.zone === ZONE || !timed ? [] : TIME_GROUP[p.kind])]
      const item = p.kind === 'event' ? allEvents().find((e) => e.id === p.id && e.calendarId === p.calendarId) : findTask(p.id)
      if (!item) pageToFind = { kind: p.kind, id: p.id, calendarId: p.calendarId, draft, base, cut }
      else {
        const next = draftFor(p.kind, item)
        rebase(draft, base, next, cut)
        S.page = p.kind === 'event' ? { kind: 'event', ev: item, draft, base: next } : { kind: 'task', task: item, draft, base: next }
      }
    }
    return
  }
  const pop = kept('pop')
  if (pop && (pop.mode === 'event' || pop.mode === 'task') && pop.draft && typeof pop.draft === 'object') {
    const draft = { ...pop.draft, guests: Array.isArray(pop.draft.guests) ? pop.draft.guests : [] }
    S.pop = { kind: 'create', mode: pop.mode, draft, anchor: typeof pop.anchor === 'number' ? pop.anchor : 80 }
  }
}

/** The check on its way: one at a time (its own loads call it again, see loadWeeks). */
let checking = null

/**
 * After the start: the item of a restored page is looked up again. Gone (deleted, its account
 * removed): the main screen, quietly. Not known (a load failed): the page stays as it is, and a
 * page still waiting for its item is looked up again after the next load that works.
 */
function checkRestored() {
  checking ??= checkRestoredNow().finally(() => (checking = null))
  return checking
}

async function checkRestoredNow() {
  const fixCal = (d) => {
    const ok = (S.cals?.calendars ?? []).some((c) => c.id === d?.calendarId && c.writable)
    if (S.cals && d && !ok) d.calendarId = defaultCalendar()?.id ?? d.calendarId
  }
  if (S.pop?.kind === 'create') fixCal(S.pop.draft)
  // The guests' busy time, as when the page or card is opened.
  const d = S.page?.draft ?? (S.pop?.kind === 'create' ? S.pop.draft : null)
  if (d?.guests?.length && d.date) void loadBusy(false, d.guests, [weekOf(d.date)])
  // pageToFind stays set until the item is found or known gone: keepWhere leaves the stored page.
  const wanted = pageToFind
  const page = S.page ?? (S.pop ? null : wanted)
  if (!page || !S.auth?.connected) return
  const shown = page === S.page
  const item = page.kind === 'event' ? page.ev : page.task
  const id = item?.id ?? page.id
  // A new event or task: only its calendar may be gone.
  if (!id) return fixCal(page.draft)
  let fresh
  if (page.kind === 'event') {
    const cal = item?.calendarId ?? page.calendarId
    const same = (e) => e.id === id && e.calendarId === cal
    fresh = allEvents().find(same)
    if (!fresh) {
      // Its week as the kept copy has it: an event moved to another week meanwhile is not found
      // there and the page closes (the fallback: what was typed is lost, nothing wrong is saved).
      // A page still waiting for its item: the week of its base (the event's day at open).
      let weeks = weeksFor(S.view.start, S.view.days)
      try {
        if (item) weeks = [weekOf(dayKey(spanOf(item).startMs))]
        else if (/^\d{4}-\d{2}-\d{2}$/.test(page.base?.date ?? '')) weeks = [weekOf(page.base.date)]
      } catch {}
      const missing = weeks.filter((w) => !S.weeks[w])
      if (missing.length) await loadWeeks(false, missing)
      if (!weeks.every((w) => S.weeks[w])) return
      fresh = allEvents().find(same)
    }
  } else {
    if (!S.tasks) return
    fresh = findTask(id)
  }
  // Something else was opened meanwhile: leave it.
  if (shown ? S.page !== page : S.page || S.pop) return
  pageToFind = null
  if (!fresh) {
    if (shown) S.page = null
    return render()
  }
  // The draft was born from an older copy: what the person did not change follows the item now.
  const next = draftFor(page.kind, fresh)
  rebase(page.draft, page.base, next, page.cut)
  if (shown) {
    page[page.kind === 'event' ? 'ev' : 'task'] = fresh
    page.base = next
  } else S.page = page.kind === 'event' ? { kind: 'event', ev: fresh, draft: page.draft, base: next } : { kind: 'task', task: fresh, draft: page.draft, base: next }
  render()
}

async function loadCals(fresh = false) {
  const answer = await run(() => request('cals.load', { fresh }), true)
  if (answer) {
    S.cals = answer
    saveSnapshot()
  }
  render()
}

/** Grows when calendars or people are changed here, so a start answer asked before does not undo it. */
let settings = 0

/** Week (Monday key) -> when the panel last asked for it, so the cap drops the one not used for longest. */
const usedAt = new Map()

const sameErrors = (a, b) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})

/**
 * Takes the worker's copy of a week, asked for `asked` (the accounts, joined). False when it is the
 * copy already shown (same age, same changes, same errors): then nothing is drawn again.
 */
function takeWeek(week, answer, asked) {
  const kept = S.weeks[week]
  if (kept && kept.asked === asked && kept.loadedAt === answer.loadedAt && kept.stamp === answer.stamp && sameErrors(kept.errors, answer.errors)) return false
  S.weeks[week] = { ...answer, asked }
  return true
}

/**
 * At most KEEP_WEEKS weeks of events and of busy time: the ones not asked for longest go first.
 * The weeks on screen, and the week of an open card or page, stay.
 */
function trimWeeks() {
  const weekOfBusy = (id) => id.slice(id.lastIndexOf('|') + 1)
  const all = new Set([...Object.keys(S.weeks), ...Object.keys(S.busy).map(weekOfBusy)])
  if (all.size <= KEEP_WEEKS) return
  const keep = new Set(weeksFor(S.view.start, S.view.days))
  const draft = S.page?.draft ?? S.pop?.draft
  if (draft?.date) keep.add(weekOf(draft.date))
  const old = new Set(
    [...all]
      .filter((w) => !keep.has(w))
      .sort((a, b) => (usedAt.get(a) ?? 0) - (usedAt.get(b) ?? 0))
      .slice(0, all.size - KEEP_WEEKS)
  )
  for (const w of old) {
    delete S.weeks[w]
    usedAt.delete(w)
  }
  for (const id of Object.keys(S.busy)) if (old.has(weekOfBusy(id))) delete S.busy[id]
}

/**
 * The weeks on screen (and `extra` ones), for every shown account. Asked every time (an edit in
 * another panel changes the worker's copy without a new age); an unchanged copy answers in a word.
 */
async function loadWeeks(fresh = false, extra = []) {
  if (!S.cals) await loadCals()
  const accounts = shownAccounts()
  if (!accounts.length) return render()
  const asked = accounts.join(',')
  const weeks = [...new Set([...weeksFor(S.view.start, S.view.days), ...extra])]
  const mark = edits
  let changed = false
  let got = false
  await Promise.all(
    weeks.map(async (week) => {
      usedAt.set(week, Date.now())
      const kept = S.weeks[week]
      const mine = kept && kept.asked === asked
      // `have`: the worker answers { same: true } when its copy is the one shown here.
      const answer = await run(() => request('events.week', { week, ...weekSpan(week), accounts, fresh, have: mine ? kept.stamp : undefined }), true)
      if (answer) got = true
      if (!answer || answer.same) return
      // An answer asked before a change made here may not have it yet: keep the copy shown
      // (the next poll brings Morgen's), unless there is none.
      // ... nor while a save is on its way (the worker's copy may not have it yet).
      if ((edits === mark && !S.syncing) || !S.weeks[week]) changed = takeWeek(week, answer, asked) || changed
      else S.want.weeks = true
    })
  )
  trimWeeks()
  if (changed) {
    render()
    saveSnapshot()
  }
  // A kept page whose item an earlier load could not find (it failed): looked up again now.
  if (got && pageToFind) void checkRestored()
  // Availability is not read again on Refresh: it is the most expensive part (10 points a person a week).
  void loadBusy(false)
}

/** Takes the worker's task list. False when it is the list already shown (same stamp and note). */
function takeTasks(answer) {
  if (S.tasks && answer.stamp && answer.stamp === S.tasksStamp && (answer.error || null) === S.tasksNote) return false
  S.tasksStamp = answer.stamp ?? null
  S.tasksNote = answer.error || null
  S.tasksCapped = !!answer.capped
  S.tasks = answer.tasks
  // A task ticked here and open again in Morgen (reopened elsewhere) leaves the Done list.
  S.done = S.done.filter((t) => !answer.tasks.some((x) => x.id === t.id))
  return true
}

async function loadTasks(fresh = false) {
  const mark = edits
  const answer = await run(() => request('tasks.load', { fresh }), true)
  // Also after a failed or dropped answer: the next try waits its turn.
  S.tasksAt = Date.now()
  if (!answer) return
  if (!((edits === mark && !S.syncing) || !S.tasks)) S.want.tasks = true
  else if (takeTasks(answer)) {
    render()
    saveSnapshot()
  }
  if (pageToFind) void checkRestored()
}

/** The busy time of every watched person (and the event page's guests) for the weeks needed. */
async function loadBusy(fresh = false, emails = S.people, weeks = weeksFor(S.view.start, S.view.days)) {
  const asks = []
  let changed = false
  for (const email of emails) for (const week of weeks) {
    const id = `${email}|${week}`
    const kept = S.busy[id]
    // An answer or a refusal to show the calendar is kept 30 min (the worker keeps both too);
    // anything else (a pause for points, the network, Morgen down) is asked again after 5.
    const wait = kept?.error && !kept.refused ? BUSY_RETRY_MS : BUSY_MS
    usedAt.set(week, Date.now())
    if (!fresh && kept && Date.now() - kept.at < wait) continue
    asks.push(
      request('busy.get', { email, ...weekSpan(week), fresh })
        .then((answer) => {
          // The worker's same copy: only the time asked moves, nothing is drawn again.
          if (kept && !kept.error && kept.loadedAt === answer.loadedAt) return void (kept.at = Date.now())
          S.busy[id] = { blocks: answer.blocks, at: Date.now(), loadedAt: answer.loadedAt }
          changed = true
        })
        // A failed read keeps the last blocks it had, with the reason.
        .catch((e) => {
          const error = (e && e.message) || String(e)
          if (kept?.error === error) return void (kept.at = Date.now())
          // Only `code` and the message cross from the worker: the refusal is known by its text.
          S.busy[id] = { blocks: kept?.blocks ?? [], at: Date.now(), refused: /^Cannot see /.test(e?.message || ''), error }
          changed = true
        })
    )
  }
  if (!asks.length) return
  await Promise.all(asks)
  trimWeeks()
  if (changed) render()
}

/** A person's busy intervals over the given days, as [start, end] instants. */
function busyOf(email, days) {
  const out = []
  const seen = new Set()
  let error = null
  for (const week of [...new Set(days.map(weekOf))]) {
    const got = S.busy[`${email}|${week}`]
    if (!got) continue
    if (got.error) error = got.error
    for (const b of got.blocks ?? []) {
      // All-day blocks that are busy (a day off) count; free ones (an office week) do not.
      if (b.free) continue
      // A block has the four fields spanOf reads, and is never changed: its span is worked out once.
      const s = spanOf(b)
      // A block across two weeks comes in both: once is enough.
      const id = `${s.startMs}|${s.endMs}|${b.title}`
      if (seen.has(id)) continue
      seen.add(id)
      out.push({ startMs: s.startMs, endMs: s.endMs, title: b.title, allDay: b.allDay || s.endMs - s.startMs >= 24 * HOUR })
    }
  }
  return { blocks: out, error, loaded: days.every((d) => S.busy[`${email}|${weekOf(d)}`]) }
}

/** Your own busy time: events of your own calendars that block time and that you did not decline. */
function myBusy(days, skipId) {
  const cals = calsById()
  const from = keyToMs(days[0])
  const to = keyToMs(addDays(days[days.length - 1], 1))
  return allEvents()
    .filter((ev) => ev.id !== skipId && !ev.free && !ev.allDay && cals.get(ev.calendarId)?.writable)
    .filter((ev) => !ev.participants.some((p) => p.self && p.status === 'declined'))
    .map((ev) => ({ ...spanOf(ev), title: ev.title }))
    .filter((s) => s.startMs < to && s.endMs > from)
}

// ---------- saving: on screen at once, to Morgen behind ----------

/**
 * A change shows at once and goes to Morgen in the background, so nothing waits on the sync.
 * `ok` takes Morgen's answer; if Morgen refuses, `undo` puts things back and the bar says why.
 */
const queues = new Map()

/**
 * `own` (optional): { key, shown, current }. Saves of the same key (an event or task id) go one
 * after the other, in the order made. `ok` and `undo` act only while the screen still shows what
 * this save put there (`current() === shown`): a newer change on the same thing wins.
 */
function saveLater(label, send, ok, undo, own = {}) {
  S.syncing += 1
  render()
  const owns = () => !own.current || own.current() === own.shown
  const before = (own.key && queues.get(own.key)) || Promise.resolve()
  const mine = before
    .catch(() => {})
    .then(async () => {
      try {
        const answer = await send()
        // `okAlways`: a delete removes the thing again even if a load brought it back meanwhile.
        if (own.okAlways || owns()) ok(answer)
      } catch (e) {
        if (owns()) undo?.()
        if (e && e.code === 'not_permitted' && /key|Connect|Not connected/i.test(e.message || '')) lostKey()
        S.error = `${label}: not saved in Morgen. ${(e && e.message) || e}`
      } finally {
        S.syncing -= 1
        render()
        flushWanted()
      }
    })
  if (own.key) {
    queues.set(own.key, mine)
    void mine.finally(() => queues.get(own.key) === mine && queues.delete(own.key))
  }
  return mine
}

const findEvent = (id) => allEvents().find((e) => e.id === id)

/** Loads put off while a card, a page or a save was open, run once all are done. */
function flushWanted() {
  if (S.page || S.pop || S.syncing || !S.auth?.connected) return
  if (S.want.weeks) {
    S.want.weeks = false
    void loadWeeks()
  }
  if (S.want.tasks) {
    S.want.tasks = false
    void loadTasks()
  }
}

let tmpSeq = 0
const isTmp = (id) => typeof id === 'string' && id.startsWith('tmp-')

/** Deletes an event (card or page): gone at once, deleted in Morgen behind. */
async function deleteEvent(ev) {
  let mode
  if (ev.masterEventId) {
    mode = await askSeries('Delete')
    if (!mode) return
  }
  dropEvent(ev.id)
  S.pop = null
  S.page = null
  S.deleteArmed = false
  render()
  void saveLater(
    `Delete "${ev.title || 'event'}"`,
    () => request('event.delete', { ref: refOf(ev), mode }),
    () => {
      // Again: a load that landed meanwhile may have brought it back.
      dropEvent(ev.id)
      if (mode && mode !== 'single') void loadWeeks(true)
    },
    () => placeEvent(ev),
    { key: ev.id, shown: undefined, current: () => findEvent(ev.id), okAlways: true }
  )
}

// ---------- changing events ----------

const refOf = (ev) => ({
  id: ev.id,
  accountId: ev.accountId,
  calendarId: ev.calendarId,
  masterEventId: ev.masterEventId,
  recurrenceId: ev.recurrenceId,
  recurrenceIdTimeZone: ev.recurrenceIdTimeZone
})

/** Puts an event in every loaded week it falls in (and takes `oldId` out of all of them). */
function placeEvent(ev, oldId = ev.id) {
  edits += 1
  const s = spanOf(ev)
  for (const [week, data] of Object.entries(S.weeks)) {
    let events = data.events.filter((e) => e.id !== oldId && e.id !== ev.id)
    if (s.startMs < keyToMs(addDays(week, 7)) && s.endMs >= keyToMs(week)) events = [...events, ev]
    S.weeks[week] = { ...data, events }
  }
}

function dropEvent(id) {
  edits += 1
  for (const [week, data] of Object.entries(S.weeks)) S.weeks[week] = { ...data, events: data.events.filter((e) => e.id !== id) }
}

/** For a repeating event: which ones? Resolves 'single', 'future', 'all' or null (cancel). */
function askSeries(verb) {
  return new Promise((resolve) => {
    S.ask = {
      text: `${verb} a repeating event`,
      choices: [
        { label: 'Only this event', value: 'single' },
        { label: 'This and following', value: 'future' },
        { label: 'All events', value: 'all' }
      ],
      resolve: (v) => {
        S.ask = null
        resolve(v)
        render()
        setTimeout(openWaitingReminder, 0)
      }
    }
    render()
  })
}

/** `shift`: { days, minutes, length } as logic.moved takes it. */
async function moveEvent(ev, shift) {
  const timing = moved(ev, shift, ZONE)
  let mode
  if (ev.masterEventId) {
    mode = await askSeries('Move')
    if (!mode) return render()
  }
  const next = { ...ev, ...timing }
  placeEvent(next)
  render()
  void saveLater(
    `Move "${ev.title || 'event'}"`,
    () => request('event.update', { ref: refOf(ev), patch: timing, mode }),
    (answer) => {
      placeEvent(answer.event, ev.id)
      if (answer.reload) void loadWeeks(true)
    },
    () => placeEvent(ev),
    { key: ev.id, shown: next, current: () => findEvent(ev.id) }
  )
}

// ---------- changing tasks ----------

function keepTask(task) {
  edits += 1
  if (!S.tasks) S.tasks = []
  S.tasks = S.tasks.filter((t) => t.id !== task.id)
  S.done = S.done.filter((t) => t.id !== task.id)
  if (isDone(task)) S.done = [task, ...S.done].slice(0, 30)
  else S.tasks.push(task)
}

function findTask(id) {
  return S.tasks?.find((t) => t.id === id) ?? S.done.find((t) => t.id === id) ?? null
}

/** Ticks or unticks a task; an event that is a scheduled task ticks its task. */
/** A task's session in the calendar shows done when it, or its task, is done. */
function sessionDone(ev) {
  const task = findTask(ev.taskId)
  return ev.progress === 'completed' || (!!task && isDone(task))
}

async function toggleTask(id, eventOf) {
  const task = findTask(id)
  const wasDone = eventOf ? sessionDone(eventOf) : !!task && isDone(task)
  if (task) keepTask({ ...task, progress: wasDone ? 'needs-action' : 'completed' })
  if (eventOf) placeEvent({ ...eventOf, progress: wasDone ? 'needs-action' : 'completed' })
  render()
  const session = eventOf ? { id: eventOf.id, accountId: eventOf.accountId, calendarId: eventOf.calendarId } : undefined
  const answer = await run(() => request(wasDone ? 'task.reopen' : 'task.close', { id, session }))
  if (!answer) {
    if (task) keepTask(task)
    if (eventOf) placeEvent(eventOf)
    return render()
  }
  keepTask(answer.task)
  render()
}

async function moveTaskTo(task, day) {
  if (taskDay(task) === day) return
  const time = hasTime(task) ? task.due.slice(11, 16) : ''
  const patch = dueOf(day, time, task.timeZone || ZONE)
  keepTask({ ...task, ...patch })
  render()
  const answer = await run(() => request('task.update', { id: task.id, patch }))
  keepTask(answer ? answer.task : task)
  render()
}

/** A new task, shown at once (marked saving) and created in Morgen behind. */
function createTask(input, onFail) {
  const tmp = { id: `tmp-${++tmpSeq}`, title: input.title, description: input.description || '', descriptionLocked: false, due: input.due ?? null, timeZone: input.timeZone ?? null, priority: input.priority || 0, progress: 'needs-action', estimatedDuration: input.estimatedDuration || null, scheduled: false, updated: new Date().toISOString() }
  keepTask(tmp)
  void saveLater(
    `New task "${input.title}"`,
    () => request('task.create', input),
    (answer) => {
      S.tasks = (S.tasks ?? []).filter((t) => t.id !== tmp.id)
      keepTask(answer.task)
    },
    () => {
      edits += 1
      S.tasks = (S.tasks ?? []).filter((t) => t.id !== tmp.id)
      onFail?.()
    },
    { key: tmp.id, shown: tmp, current: () => findTask(tmp.id) }
  )
}

async function addTask() {
  const title = S.newTask.trim()
  if (!title || S.adding) return
  S.adding = true
  try {
    // Refused: the title comes back in the field, unless something else was typed there since.
    createTask({ title, ...dueOf(S.newTaskDay, '', ZONE) }, () => !S.newTask.trim() && (S.newTask = title))
    if (S.newTask.trim() === title) S.newTask = ''
    const field = document.querySelector('[data-k="new-task"]')
    if (field) field.value = S.newTask
  } finally {
    S.adding = false
    render()
  }
}

// ---------- navigation ----------

function setView(change) {
  S.view = { ...S.view, ...change }
  S.menu = null
  saveView()
  render()
  if (S.view.tab === 'cal') void loadWeeks()
  else void loadTasks()
}

function shift(n) {
  setView({ start: addDays(S.view.start, n * S.view.days) })
}

function nextHalfHour() {
  const step = 30 * MIN
  return Math.ceil(Date.now() / step) * step
}

/** The calendar new events go to: the one picked last, else the first writable default. */
function defaultCalendar() {
  const cals = (S.cals?.calendars ?? []).filter((c) => c.writable)
  const last = kept('lastCal')
  return cals.find((c) => c.id === last) ?? cals.find((c) => c.isDefault && !hidden().has(c.id)) ?? cals.find((c) => c.isDefault) ?? cals[0] ?? null
}

function openNewEvent(startMs, endMs, allDay = false, anchor) {
  const cal = defaultCalendar()
  if (!cal) {
    S.error = 'No calendar you can write to.'
    return render()
  }
  const draft = {
    title: 'Busy',
    calendarId: cal.id,
    allDay,
    date: dayKey(startMs),
    endDate: allDay ? addDays(dayKey(endMs), -1) : dayKey(endMs),
    startTime: hhmm(startMs),
    endTime: hhmm(endMs),
    location: '',
    description: '',
    guests: [],
    videoCall: false,
    guestInput: '',
    free: false,
    repeat: ''
  }
  S.pop = { kind: 'create', mode: 'event', draft, anchor }
  S.menu = null
  render()
  // Typing replaces the title at once; Enter saves. Done now, not later: keys typed right away
  // would land before a late select() and be lost.
  const field = document.querySelector('[data-k="quick-title"]')
  field?.focus()
  field?.select()
}

/** A click on an event: the card with everything about it. Its More button opens the page. */
function openEvent(ev, anchor) {
  S.pop = { kind: 'view', ev, anchor }
  S.menu = null
  render()
}

function openEventPage(ev) {
  const base = draftOf(ev)
  S.page = { kind: 'event', ev, draft: { ...base, guestInput: '' }, base }
  S.menu = null
  S.deleteArmed = false
  render()
  void loadBusy(false, S.page.draft.guests, [weekOf(S.page.draft.date)])
}

function openTask(task) {
  const base = taskDraftOf(task)
  S.page = { kind: 'task', task, draft: { ...base }, base }
  S.menu = null
  S.deleteArmed = false
  render()
}

function openNewTask(day = '') {
  S.page = { kind: 'task', task: null, draft: { title: '', day, time: '', priority: 0, estimate: '', description: '' } }
  S.menu = null
  render()
  focusSoon('task-title')
}

function closePage() {
  S.page = null
  S.deleteArmed = false
  render()
  flushWanted()
  openWaitingReminder()
}

function focusSoon(key) {
  setTimeout(() => document.querySelector(`[data-k="${key}"]`)?.focus(), 0)
}

/** A web link (a meeting, a page): in Orca's browser or the computer's, as the person chooses (see links.js). */
function openLink(url) {
  if (!/^https?:\/\//.test(url || '')) return
  chooseLink(url, {
    inOrca: (u) => request('link.orca', { url: u }),
    outside: (u) => orca.shell?.openExternal(u),
    onError: (text) => ((S.error = text), render())
  })
}

// ---------- the connect screen ----------

function connectScreen() {
  const connect = async () => {
    const key = S.key.trim()
    if (!key) return
    const answer = await run(() => request('auth.connect', { key }))
    if (!answer) return
    S.key = ''
    S.auth = answer
    S.weeks = {}
    S.tasks = null
    await loadCals()
    void loadWeeks()
    void loadTasks()
  }
  return h(
    'div',
    { class: 'page' },
    h(
      'div',
      { class: 'body connect' },
      h('div', { class: 'connect-mark' }, icon('calendar')),
      h('h1', null, 'Connect Morgen'),
      h('p', { class: 'muted' }, 'The panel reads and writes your Morgen calendars and tasks with your Morgen API key.'),
      h(
        'ol',
        { class: 'steps' },
        h(
          'li',
          null,
          h('span', null, 'Open the Morgen developer page and sign in.'),
          h('button', { class: 'btn', onclick: () => void orca.shell?.openExternal(API_PAGE)?.catch?.(() => undefined) }, icon('external'), 'Open platform.morgen.so')
        ),
        h('li', null, 'Copy your API key there (create one if you have none).'),
        h(
          'li',
          null,
          h('span', null, 'Paste it here:'),
          h('input', {
            key: 'api-key',
            keep: true,
            class: 'field',
            type: 'password',
            placeholder: 'Morgen API key',
            autocomplete: 'off',
            spellcheck: 'false',
            'aria-label': 'Morgen API key',
            value: S.key,
            oninput: (e) => (S.key = e.target.value),
            onkeydown: (e) => e.key === 'Enter' && connect()
          }),
          h('button', { class: 'btn primary', disabled: busyNow(), onclick: connect }, busyNow() ? 'Checking…' : 'Connect')
        )
      ),
      S.error ? h('div', { class: 'error' }, icon('alert'), S.error) : null,
      h(
        'p',
        { class: 'muted small' },
        'The key stays on this computer, in the system keychain. If you use the Morgen MCP in Claude, it is the same key as MORGEN_API_KEY there.'
      )
    )
  )
}

// ---------- the main screen ----------

function header() {
  const days = shownDays()
  const isToday = days.includes(today())
  const openCount = S.tasks ? S.tasks.filter((t) => !isDone(t)).length : null
  return h(
    'div',
    { class: 'head' },
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'btn small' + (isToday && S.view.start === today() ? ' quiet' : ''), onclick: () => setView({ start: today() }) }, 'Today'),
      h('button', { class: 'icon-btn', 'aria-label': 'Previous', onclick: () => shift(-1) }, icon('left')),
      h('button', { class: 'icon-btn', 'aria-label': 'Next', onclick: () => shift(1) }, icon('right')),
      h('div', { class: 'range' }, rangeLabel(S.view.start, S.view.days)),
      h(
        'div',
        { class: 'seg', role: 'group', 'aria-label': 'Days shown' },
        h('button', { class: S.view.days === 1 ? 'on' : '', onclick: () => setView({ days: 1, tab: 'cal' }) }, '1D'),
        h('button', { class: S.view.days === 3 ? 'on' : '', onclick: () => setView({ days: 3, tab: 'cal' }) }, '3D')
      )
    ),
    h(
      'div',
      { class: 'row' },
      h(
        'div',
        { class: 'tabs' },
        h('button', { class: S.view.tab === 'cal' ? 'on' : '', onclick: () => setView({ tab: 'cal' }) }, 'Calendar'),
        h('button', { class: S.view.tab === 'tasks' ? 'on' : '', onclick: () => setView({ tab: 'tasks' }) }, 'Tasks', openCount ? h('span', { class: 'count' }, openCount) : null)
      ),
      h('div', { class: 'grow' }),
      h(
        'button',
        { class: 'icon-btn' + (S.menu === 'people' ? ' on' : ''), 'aria-label': 'Availability', title: 'Availability of people', onclick: (e) => toggleMenu(e, 'people') },
        icon('users'),
        S.people.length ? h('span', { class: 'dot-count' }, S.people.length) : null
      ),
      h('button', { class: 'icon-btn' + (S.menu === 'cals' ? ' on' : ''), 'aria-label': 'Calendars', title: 'Calendars shown', onclick: (e) => toggleMenu(e, 'cals') }, icon('layers')),
      h(
        'button',
        { class: 'icon-btn' + (busyNow() || S.syncing ? ' spin' : ''), 'aria-label': 'Refresh', title: S.syncing ? 'Saving to Morgen…' : 'Read Morgen again', onclick: () => refresh() },
        icon('refresh')
      ),
      h('button', { class: 'icon-btn accent' + (S.menu === 'add' ? ' on' : ''), 'aria-label': 'New', title: 'New event or task', onclick: (e) => toggleMenu(e, 'add') }, icon('plus'))
    )
  )
}

function refresh() {
  if (S.view.tab === 'cal') void loadWeeks(true)
  void loadTasks(true)
}

function toggleMenu(e, name) {
  e.stopPropagation()
  S.menu = S.menu === name ? null : name
  S.personError = null
  render()
  if (S.menu === 'people') focusSoon('person')
}

function menuPanel() {
  if (!S.menu) return null
  const stop = (e) => e.stopPropagation()
  if (S.menu === 'add') {
    return h(
      'div',
      { class: 'menu', onclick: stop },
      h('button', { class: 'menu-item', onclick: () => openNewEvent(nextHalfHour(), nextHalfHour() + 30 * MIN, false, 70) }, icon('calendar'), 'New event'),
      h('button', { class: 'menu-item', onclick: () => openNewTask() }, icon('check'), 'New task')
    )
  }
  if (S.menu === 'cals') {
    const off = hidden()
    const byAccount = new Map()
    for (const c of [...(S.cals?.calendars ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)) {
      const label = c.accountEmail || (c.provider === 'google' ? 'Google' : c.provider === 'o365' ? 'Outlook' : c.provider || 'Account')
      if (!byAccount.has(c.accountId)) byAccount.set(c.accountId, { label, cals: [] })
      byAccount.get(c.accountId).cals.push(c)
    }
    const toggle = async (c) => {
      const next = off.has(c.id) ? [...off].filter((x) => x !== c.id) : [...off, c.id]
      settings += 1
      S.cals = { ...S.cals, hidden: next }
      render()
      const answer = await run(() => request('cals.hide', { hidden: next }), true)
      if (answer) S.cals = { ...S.cals, hidden: answer.hidden, remind: answer.remind ?? S.cals.remind }
      render()
      void loadWeeks()
    }
    const remind = S.cals?.remind ?? {}
    // The bell turns the 5-minute reminder on or off; it leaves the checkbox (visibility) alone.
    const toggleRemind = async (e, c) => {
      e.preventDefault()
      e.stopPropagation()
      const on = !remind[c.id]
      settings += 1
      S.cals = { ...S.cals, remind: { ...remind, [c.id]: on } }
      render()
      const answer = await run(() => request('cals.remind', { calendarId: c.id, on }), true)
      // Refused: only this bell goes back (another one may have changed meanwhile).
      S.cals = { ...S.cals, remind: answer ? answer.remind : { ...(S.cals?.remind ?? {}), [c.id]: !on } }
      render()
    }
    return h(
      'div',
      { class: 'menu wide', onclick: stop },
      h('div', { class: 'menu-title' }, 'Calendars shown'),
      [...byAccount.values()].map((group) =>
        h(
          'div',
          { class: 'menu-group' },
          h('div', { class: 'menu-sub' }, group.label),
          group.cals.map((c) =>
            h(
              'label',
              { class: 'cal-row' },
              h('input', { type: 'checkbox', checked: !off.has(c.id), onchange: () => toggle(c), style: { accentColor: c.color } }),
              h('span', { class: 'swatch', style: { background: c.color } }),
              h('span', { class: 'cal-name' }, c.name),
              c.writable ? null : h('span', { class: 'tag' }, 'read-only'),
              h(
                'button',
                {
                  class: 'remind-btn' + (remind[c.id] ? ' on' : ''),
                  'aria-label': `${remind[c.id] ? 'Mute' : 'Turn on'} reminders for ${c.name}`,
                  'aria-pressed': remind[c.id] ? 'true' : 'false',
                  title: remind[c.id] ? 'Reminds 5 min before (click to mute)' : 'No reminder (click to remind 5 min before)',
                  onclick: (e) => toggleRemind(e, c)
                },
                icon(remind[c.id] ? 'bell' : 'bellOff')
              )
            )
          )
        )
      ),
      h('button', { class: 'linkish', onclick: () => loadCals(true).then(() => loadWeeks()) }, 'Read the calendar list again')
    )
  }
  if (S.menu === 'people') {
    const add = async () => {
      const email = S.personInput.trim().toLowerCase()
      if (!isEmail(email)) {
        S.personError = 'Type an email address.'
        return render()
      }
      if (S.people.includes(email)) {
        S.personInput = ''
        const field = document.querySelector('[data-k="person"]')
        if (field) field.value = ''
        return render()
      }
      settings += 1
      const answer = await run(() => request('people.save', { people: [...S.people, email] }), true)
      if (!answer) return
      S.people = answer.people
      saveSnapshot()
      S.personInput = ''
      S.personError = null
      const field = document.querySelector('[data-k="person"]')
      if (field) field.value = ''
      render()
      void loadBusy()
    }
    const remove = async (email) => {
      settings += 1
      const answer = await run(() => request('people.save', { people: S.people.filter((p) => p !== email) }), true)
      if (answer) {
        S.people = answer.people
        saveSnapshot()
      }
      render()
    }
    return h(
      'div',
      { class: 'menu wide', onclick: stop },
      h('div', { class: 'menu-title' }, 'Availability'),
      h('p', { class: 'muted small' }, 'Their events show among yours as dashed boxes in their colour, with title and time (private ones say Busy).'),
      h(
        'div',
        { class: 'inline' },
        h('input', {
          key: 'person',
          keep: true,
          class: 'field',
          type: 'email',
          list: 'known-people',
          placeholder: 'name@company.com',
          'aria-label': 'Email of a person',
          value: S.personInput,
          oninput: (e) => (S.personInput = e.target.value),
          onkeydown: (e) => e.key === 'Enter' && add()
        }),
        h('button', { class: 'btn primary', onclick: add }, 'Add')
      ),
      knownPeople(),
      S.personError ? h('div', { class: 'error small' }, S.personError) : null,
      S.people.map((email, i) => {
        const state = busyOf(email, shownDays())
        return h(
          'div',
          { class: 'person-row' },
          h('span', { class: 'avatar', style: { background: personColor(i) } }, initials(email)),
          h('div', { class: 'person-text' }, h('div', null, nameOf(email)), h('div', { class: 'muted small' }, state.error ? state.error : email)),
          h('button', { class: 'icon-btn', 'aria-label': `Remove ${email}`, onclick: () => remove(email) }, icon('x'))
        )
      }),
      S.people.length ? null : h('p', { class: 'muted small' }, 'Works for people whose calendar your Google account can see (most colleagues in the same company).')
    )
  }
  return null
}

/** Everyone seen in loaded events, for autocomplete. */
function knownPeople() {
  const seen = new Set()
  for (const ev of allEvents()) for (const p of ev.participants) if (p.email && !p.self && !p.email.includes('resource.calendar')) seen.add(p.email.toLowerCase())
  return h('datalist', { id: 'known-people' }, [...seen].sort().slice(0, 300).map((e) => h('option', { value: e })))
}

/** A message without its minutes left, so two copies of Morgen's limit read as one. */
const sameText = (msg) => msg.replace(/ New reads in \d+ min\.$/, '')

function errorBar() {
  const ends = S.error && S.errorEnds?.text === S.error ? S.errorEnds.at : 0
  if (ends && Date.now() >= ends) S.error = null
  const lines = []
  // The minutes left count down, as the worker's own lines do.
  if (S.error) lines.push(ends ? `${sameText(S.error)} New reads in ${Math.max(1, Math.ceil((ends - Date.now()) / 60_000))} min.` : S.error)
  if (S.view.tab === 'cal') {
    const names = new Map((S.cals?.calendars ?? []).map((c) => [c.accountId, c.accountEmail || c.provider]))
    // One line a message: Morgen's limit is the same for every account, so it says no names.
    const byMessage = new Map()
    for (const w of weeksFor(S.view.start, S.view.days))
      for (const [acc, msg] of Object.entries(S.weeks[w]?.errors ?? {})) {
        const key = sameText(msg)
        const seen = byMessage.get(key) ?? { msg, accs: new Set() }
        byMessage.set(key, { msg: seen.msg, accs: seen.accs.add(acc) })
      }
    for (const [key, { msg, accs }] of byMessage) {
      if (S.error && sameText(S.error) === key) continue
      lines.push(accs.size > 1 ? msg : `${names.get([...accs][0]) ?? 'An account'}: ${msg}`)
    }
  }
  if (!lines.length) return null
  return h(
    'div',
    { class: 'error bar' },
    icon('alert'),
    h('span', null, [...new Set(lines)].join(' · ')),
    h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => ((S.error = null), render()) }, icon('x'))
  )
}

// ---------- the calendar ----------

function eventColor(ev) {
  return calsById().get(ev.calendarId)?.color ?? '#8a8f98'
}

function canWrite(ev) {
  return !!calsById().get(ev.calendarId)?.writable
}

const declined = (ev) => ev.participants.some((p) => p.self && p.status === 'declined')
/** An invitation you have not answered yet: drawn dashed, as Morgen does. */
const unanswered = (ev) => ev.participants.some((p) => p.self && !p.organizer && p.status === 'needs-action')

function calendarView() {
  const days = shownDays()
  const events = visibleEvents()
  const perDay = days.map((d) => eventsOnDay(events, d))
  const tasksByDay = new Map()
  // A task planned in the calendar shows as its session only: no second copy in the all-day row.
  // Only sessions on the days shown count: one on another day of the week would hide the task here.
  const planned = new Set(perDay.flatMap((d) => [...d.timed, ...d.allDay].map((x) => x.ev.taskId)).filter(Boolean))
  for (const t of [...(S.tasks ?? []), ...S.done]) {
    const d = taskDay(t)
    if (!d || planned.has(t.id)) continue
    if (!tasksByDay.has(d)) tasksByDay.set(d, [])
    tasksByDay.get(d).push(t)
  }
  const overdue = (S.tasks ?? []).filter((t) => !isDone(t) && taskDay(t) && taskDay(t) < today()).length
  const loading = !weeksFor(S.view.start, S.view.days).every((w) => S.weeks[w])
  const people = S.people.map((email, i) => ({ email, color: personColor(i), ...busyOf(email, days) }))
  // Their events sit among yours, as Morgen draws them: dashed boxes in their colour.
  const othersOn = (d) => {
    const from = keyToMs(d)
    const to = keyToMs(addDays(d, 1))
    const timed = []
    const allDay = []
    for (const p of people)
      for (const b of p.blocks) {
        if (!(b.startMs < to && b.endMs > from)) continue
        const ev = { id: `other|${p.email}|${b.startMs}|${b.endMs}`, title: b.title, person: p }
        if (b.allDay) allDay.push({ ev, b })
        else timed.push({ ev, other: true, span: { startMs: b.startMs, endMs: b.endMs }, from: Math.max(b.startMs, from), to: Math.min(b.endMs, to) })
      }
    return { timed, allDay }
  }
  const others = days.map(othersOn)

  return h(
    'div',
    { class: 'cal days-' + S.view.days },
    h(
      'div',
      { class: 'days-head' },
      h('div', { class: 'gutter' }),
      days.map((d) =>
        h(
          'div',
          { class: 'day-head' + (d === today() ? ' today' : '') },
          h('span', { class: 'wd' }, weekdayOf(d)),
          h('span', { class: 'dn' }, String(Number(d.slice(8))))
        )
      )
    ),
    h(
      'div',
      { class: 'allday' },
      h('div', { class: 'gutter small muted' }, 'all-day'),
      days.map((d, i) =>
        h(
          'div',
          { class: 'allday-cell', 'data-day': d, ondblclick: (e) => e.target === e.currentTarget && openNewEvent(keyToMs(d), keyToMs(addDays(d, 1)), true, e.clientY - root.getBoundingClientRect().top) },
          d === today() && overdue ? h('button', { class: 'chip overdue', onclick: () => setView({ tab: 'tasks' }) }, icon('alert'), `${overdue} overdue`) : null,
          perDay[i].allDay.map(({ ev }) => allDayChip(ev)),
          others[i].allDay.map(({ ev }) => otherChip(ev)),
          (tasksByDay.get(d) ?? []).map((t) => taskChip(t))
        )
      )
    ),
    h(
      'div',
      {
        class: 'grid-scroll',
        key: 'grid',
        // A scroll that lands after the grid left the screen (a page opened at once) reads 0: not kept.
        onscroll: (e) => e.currentTarget.isConnected && (S.gridTop = e.currentTarget.scrollTop)
      },
      h(
        'div',
        { class: 'grid', style: { height: 24 * HOUR_PX + 'px' } },
        h('div', { class: 'hours' }, Array.from({ length: 24 }, (_, hr) => h('div', { class: 'hour', style: { top: hr * HOUR_PX + 'px' } }, hr ? `${String(hr).padStart(2, '0')}:00` : ''))),
        days.map((d, i) => dayColumn(d, [...perDay[i].timed, ...others[i].timed]))
      )
    ),
    loading && !busyNow() ? null : null
  )
}

function allDayChip(ev) {
  const color = eventColor(ev)
  return h(
    'div',
    {
      class: 'chip event' + (isTmp(ev.id) ? ' saving' : '') + (declined(ev) ? ' declined' : ''),
      style: { '--c': color },
      title: ev.title,
      onpointerdown: (e) => (isTmp(ev.id) ? e.stopPropagation() : startChipDrag(e, { kind: 'event', ev }))
    },
    h('span', { class: 'chip-text' }, ev.title || '(no title)')
  )
}

function taskChip(t) {
  const done = isDone(t)
  return h(
    'div',
    {
      class: 'chip task' + (done ? ' done' : '') + (isTmp(t.id) ? ' saving' : ''),
      title: t.title,
      // A task still on its way to Morgen has no id yet: no tick, no drag.
      onpointerdown: (e) => (isTmp(t.id) ? e.stopPropagation() : startChipDrag(e, { kind: 'task', task: t }))
    },
    h('button', { class: 'tick' + (done ? ' on' : ''), 'aria-label': done ? 'Mark as not done' : 'Mark as done', disabled: isTmp(t.id), onpointerdown: (e) => e.stopPropagation(), onclick: () => toggleTask(t.id) }, done ? icon('check') : null),
    h('span', { class: 'chip-text' }, (hasTime(t) ? t.due.slice(11, 16) + ' ' : '') + t.title)
  )
}

function dayColumn(day, timed) {
  const placed = layout(timed)
  const now = Date.now()
  const col = h('div', {
    class: 'col' + (day === today() ? ' today' : ''),
    'data-day': day,
    onpointerdown: (e) => e.target === e.currentTarget && startCreateDrag(e, day)
  })
  for (const item of placed) col.append(item.other ? otherBlock(item, day) : eventBlock(item, day))
  // The new event or planned task being made in the card stays drawn where it will go.
  const making = S.pop?.kind === 'create' && !S.pop.draft.allDay ? draftSpan(S.pop.draft) : null
  if (making && dayKey(making.startMs) === day) {
    const a = minutesInDay(making.startMs, day)
    const b = minutesInDay(making.endMs, day)
    col.append(
      h(
        'div',
        { class: 'ev ghost', style: { top: (a / 60) * HOUR_PX + 'px', height: Math.max(16, ((b - a) / 60) * HOUR_PX - 1) + 'px', left: '0', width: 'calc(100% - 2px)', '--c': calsById().get(S.pop.draft.calendarId)?.color ?? 'var(--primary)' } },
        h('div', { class: 'ev-title' }, h('span', null, S.pop.draft.title || (S.pop.mode === 'task' ? 'New task' : 'New event'))),
        h('div', { class: 'ev-time' }, `${hhmm(making.startMs)} – ${hhmm(making.endMs)}`)
      )
    )
  }
  if (day === today()) col.append(h('div', { class: 'now', style: { top: (minutesInDay(now, day) / 60) * HOUR_PX + 'px' } }))
  return col
}

/** Someone else's event (availability): read-only, their colour, dashed. Hover for the details. */
function otherBlock(item, day) {
  const { ev, col, cols, span } = item
  const top = (minutesInDay(item.from, day) / 60) * HOUR_PX
  const height = Math.max(16, ((minutesInDay(item.to, day) - minutesInDay(item.from, day)) / 60) * HOUR_PX - 1)
  const name = nameOf(ev.person.email)
  const time = `${hhmm(span.startMs)} – ${hhmm(span.endMs)}`
  return h(
    'div',
    {
      class: 'ev other' + (height < 30 ? ' short' : height < 46 ? ' mid' : ''),
      style: { top: top + 'px', height: height + 'px', left: `calc(100% * ${col / cols})`, width: `calc(100% / ${cols} - 2px)`, '--c': ev.person.color },
      title: `${name}: ${ev.title || 'busy'}\n${time}`,
      // Someone else's time is still yours to plan on: press and drag makes an event here.
      onpointerdown: (e) => startCreateDrag(e, day, e.currentTarget.parentElement)
    },
    h('div', { class: 'ev-title' }, h('span', { class: 'who', style: { background: ev.person.color } }, initials(ev.person.email)), h('span', null, ev.title || 'Busy'), height < 30 ? h('span', { class: 'ev-time inline-time' }, hhmm(span.startMs)) : null),
    height < 30 ? null : h('div', { class: 'ev-time' }, time)
  )
}

function otherChip(ev) {
  return h(
    'div',
    { class: 'chip other', style: { '--c': ev.person.color }, title: `${nameOf(ev.person.email)}: ${ev.title || 'busy'} (all day)` },
    h('span', { class: 'who', style: { background: ev.person.color } }, initials(ev.person.email)),
    h('span', { class: 'chip-text' }, ev.title || 'Busy')
  )
}

function eventBlock(item, day) {
  const { ev, from, to, col, cols } = item
  const top = (minutesInDay(from, day) / 60) * HOUR_PX
  const height = Math.max(16, ((minutesInDay(to, day) - minutesInDay(from, day)) / 60) * HOUR_PX - 1)
  const color = eventColor(ev)
  const writable = canWrite(ev)
  const short = height < 30
  const mid = !short && height < 46
  const taskDone = ev.taskId && sessionDone(ev)
  const el = h(
    'div',
    {
      class: 'ev' + (isTmp(ev.id) ? ' saving' : '') + (declined(ev) ? ' declined' : '') + (unanswered(ev) ? ' unanswered' : '') + (ev.free ? ' free' : '') + (short ? ' short' : '') + (mid ? ' mid' : '') + (taskDone ? ' done' : '') + (writable ? '' : ' locked'),
      style: {
        top: top + 'px',
        height: height + 'px',
        left: `calc(100% * ${col / cols})`,
        width: `calc(100% / ${cols} - 2px)`,
        '--c': color
      },
      title: `${ev.title || '(no title)'}\n${hhmm(item.span.startMs)}–${hhmm(item.span.endMs)}`,
      // An event still on its way to Morgen has no id yet: it does nothing (and makes nothing under it).
      onpointerdown: (e) => (isTmp(ev.id) ? e.stopPropagation() : startEventDrag(e, ev, item))
    },
    h(
      'div',
      { class: 'ev-title' },
      ev.taskId
        ? h('button', { class: 'tick small' + (taskDone ? ' on' : ''), 'aria-label': 'Done', disabled: isTmp(ev.id) || isTmp(ev.taskId), onpointerdown: (e) => e.stopPropagation(), onclick: () => toggleTask(ev.taskId, ev) }, taskDone ? icon('check') : null)
        : null,
      ev.masterEventId ? icon('repeat', 'mini') : null,
      h('span', null, ev.title || '(no title)'),
      short ? h('span', { class: 'ev-time inline-time' }, hhmm(item.span.startMs)) : null
    ),
    short ? null : h('div', { class: 'ev-time' }, `${hhmm(item.span.startMs)} – ${hhmm(item.span.endMs)}`),
    // Drag the bottom edge to make it longer or shorter, the top edge to move its start.
    writable ? h('div', { class: 'ev-resize top' }) : null,
    writable ? h('div', { class: 'ev-resize' }) : null
  )
  return el
}

// ---------- dragging ----------

let drag = null
let renderWanted = false

function snapMinutes(px) {
  return Math.round((px / HOUR_PX) * 60 / SNAP) * SNAP
}

/** Which shown day is under clientX (index), from the column rects. */
function dayIndexAt(x) {
  const cols = [...document.querySelectorAll('.grid .col')]
  for (let i = 0; i < cols.length; i++) {
    const r = cols[i].getBoundingClientRect()
    if (x >= r.left && x < r.right) return i
  }
  const first = cols[0]?.getBoundingClientRect()
  return first && x < first.left ? 0 : cols.length - 1
}

function startEventDrag(e, ev, item) {
  if (e.button !== 0) return
  e.preventDefault()
  const el = e.currentTarget
  const resize = e.target.classList.contains('ev-resize') ? (e.target.classList.contains('top') ? 'resize-top' : 'resize') : null
  const days = shownDays()
  const startDay = days.indexOf(dayKey(item.from))
  drag = { kind: resize || 'move', ev, el, x: e.clientX, y: e.clientY, moved: false, startDay, dayDelta: 0, minutes: 0, item }
  el.setPointerCapture(e.pointerId)
  const label = el.querySelector('.ev-time')
  const onMove = (m) => {
    const dx = m.clientX - drag.x
    const dy = m.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    if (!canWrite(ev)) return
    drag.moved = true
    el.classList.add('dragging')
    if (drag.kind === 'move') {
      drag.minutes = snapMinutes(dy)
      drag.dayDelta = S.view.days > 1 ? dayIndexAt(m.clientX) - startDay : 0
      const colWidth = el.parentElement.getBoundingClientRect().width
      el.style.transform = `translate(${drag.dayDelta * colWidth}px, ${(drag.minutes / 60) * HOUR_PX}px)`
      const s = shiftDays(item.span.startMs, drag.dayDelta) + drag.minutes * MIN
      if (label) label.textContent = `${hhmm(s)} – ${hhmm(s + item.span.endMs - item.span.startMs)}`
    } else if (drag.kind === 'resize-top') {
      // The start moves, the end stays; at least one 15-minute step remains.
      const total = Math.round((item.span.endMs - item.span.startMs) / MIN)
      // An event shorter than one step can only grow upward.
      const shift = Math.min(snapMinutes(dy), Math.max(0, total - SNAP))
      drag.minutes = shift
      el.style.transform = `translateY(${(shift / 60) * HOUR_PX}px)`
      el.style.height = Math.max(16, ((total - shift) / 60) * HOUR_PX - 1) + 'px'
      if (label) label.textContent = `${hhmm(item.span.startMs + shift * MIN)} – ${hhmm(item.span.endMs)}`
    } else {
      const length = Math.max(SNAP, Math.round((item.span.endMs - item.span.startMs) / MIN) + snapMinutes(dy))
      drag.minutes = length
      el.style.height = Math.max(16, (length / 60) * HOUR_PX - 1) + 'px'
      if (label) label.textContent = `${hhmm(item.span.startMs)} – ${hhmm(item.span.startMs + length * MIN)}`
    }
  }
  const onUp = () => {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    const d = drag
    drag = null
    setTimeout(openWaitingReminder, 0)
    if (!d.moved) {
      if (renderWanted) render()
      return openEvent(ev, d.y - root.getBoundingClientRect().top + 10)
    }
    if (d.kind === 'move') {
      if (!d.minutes && !d.dayDelta) return render()
      void moveEvent(ev, { days: d.dayDelta, minutes: d.minutes })
    } else if (d.kind === 'resize-top') {
      if (!d.minutes) return render()
      void moveEvent(ev, { minutes: d.minutes, length: item.span.endMs - item.span.startMs - d.minutes * MIN })
    } else {
      const length = d.minutes * MIN
      if (length === item.span.endMs - item.span.startMs) return render()
      void moveEvent(ev, { length })
    }
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
}

/** Press and drag on an empty part of a day: the new event's time. A plain click: 30 min. */
function startCreateDrag(e, day, col = e.currentTarget) {
  if (e.button !== 0) return
  const rect = col.getBoundingClientRect()
  const y0 = e.clientY - rect.top
  const startMin = Math.floor(((y0 / HOUR_PX) * 60) / SNAP) * SNAP
  const ghost = h('div', { class: 'ev ghost', style: { top: (startMin / 60) * HOUR_PX + 'px', height: HOUR_PX / 2 - 1 + 'px', left: '0', width: 'calc(100% - 2px)' } }, h('div', { class: 'ev-time' }, ''))
  let endMin = startMin + 30
  const show = () => {
    const a = Math.min(startMin, endMin)
    const b = Math.max(startMin + SNAP, endMin)
    ghost.style.top = (a / 60) * HOUR_PX + 'px'
    ghost.style.height = ((b - a) / 60) * HOUR_PX - 1 + 'px'
    ghost.firstChild.textContent = `${hhmm(atLocal(day, a))} – ${hhmm(atLocal(day, b))}`
  }
  drag = { kind: 'create', moved: false }
  col.setPointerCapture(e.pointerId)
  const onMove = (m) => {
    const y = m.clientY - rect.top
    if (!drag.moved && Math.abs(y - y0) < 6) return
    if (!drag.moved) col.append(ghost)
    drag.moved = true
    endMin = Math.max(0, Math.min(24 * 60, Math.round(((y / HOUR_PX) * 60) / SNAP) * SNAP))
    show()
  }
  const onUp = () => {
    col.removeEventListener('pointermove', onMove)
    col.removeEventListener('pointerup', onUp)
    col.removeEventListener('pointercancel', onUp)
    const moved = drag.moved
    drag = null
    setTimeout(openWaitingReminder, 0)
    ghost.remove()
    const a = moved ? Math.min(startMin, endMin) : startMin
    const b = moved ? Math.max(startMin + SNAP, endMin) : startMin + 30
    // The card opens under the bottom of the new time.
    openNewEvent(atLocal(day, a), atLocal(day, b), false, rect.top + (b / 60) * HOUR_PX - root.getBoundingClientRect().top)
  }
  col.addEventListener('pointermove', onMove)
  col.addEventListener('pointerup', onUp)
  col.addEventListener('pointercancel', onUp)
}

/** All-day chips (events and tasks) move between days by dragging; a click opens them. */
function startChipDrag(e, what) {
  if (e.button !== 0) return
  const chip = e.currentTarget
  const x0 = e.clientX
  const y0 = e.clientY
  let float = null
  drag = { kind: 'chip', moved: false }
  chip.setPointerCapture(e.pointerId)
  const onMove = (m) => {
    if (!drag.moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return
    if (what.kind === 'event' && !canWrite(what.ev)) return
    if (!drag.moved) {
      float = chip.cloneNode(true)
      float.classList.add('floating')
      float.style.width = chip.getBoundingClientRect().width + 'px'
      document.body.append(float)
      chip.classList.add('dragging')
    }
    drag.moved = true
    float.style.left = m.clientX - 20 + 'px'
    float.style.top = m.clientY - 10 + 'px'
  }
  const onUp = (u) => {
    chip.removeEventListener('pointermove', onMove)
    chip.removeEventListener('pointerup', onUp)
    chip.removeEventListener('pointercancel', onUp)
    const moved = drag.moved
    drag = null
    setTimeout(openWaitingReminder, 0)
    float?.remove()
    chip.classList.remove('dragging')
    if (!moved) return what.kind === 'event' ? openEvent(what.ev, y0 - root.getBoundingClientRect().top + 10) : openTask(what.task)
    const target = document.elementFromPoint(u.clientX, u.clientY)?.closest('[data-day]')
    const day = target?.dataset.day
    if (!day) return render()
    if (what.kind === 'task') return void moveTaskTo(what.task, day)
    const from = dayKey(spanOf(what.ev).startMs)
    if (day === from) return render()
    void moveEvent(what.ev, { days: daysBetween(from, day) })
  }
  chip.addEventListener('pointermove', onMove)
  chip.addEventListener('pointerup', onUp)
  chip.addEventListener('pointercancel', onUp)
}

// ---------- tasks ----------

const PRIORITIES = [
  { value: 0, label: 'No priority' },
  { value: 1, label: 'High' },
  { value: 5, label: 'Medium' },
  { value: 9, label: 'Low' }
]

function priorityClass(p) {
  if (!p) return ''
  if (p <= 3) return ' p-high'
  if (p <= 6) return ' p-med'
  return ' p-low'
}

function tasksView() {
  if (!S.tasks) return h('div', { class: 'body' }, h('p', { class: 'muted center' }, busyNow() ? 'Loading tasks…' : 'No tasks loaded.'))
  const t = today()
  const s = taskSections(S.tasks, t)
  const section = (title, list, cls = '') =>
    list.length ? h('div', { class: 'section' }, h('div', { class: 'section-title' + cls }, title, h('span', { class: 'muted' }, ` ${list.length}`)), list.map((x) => taskRow(x, t))) : null
  return h(
    'div',
    { class: 'body', key: 'body' },
    h(
      'div',
      { class: 'add-task' },
      h('input', {
        key: 'new-task',
        keep: true,
        class: 'field',
        placeholder: 'Add a task, then Enter',
        'aria-label': 'New task',
        value: S.newTask,
        oninput: (e) => (S.newTask = e.target.value),
        onkeydown: (e) => e.key === 'Enter' && !e.isComposing && addTask()
      }),
      h(
        'select',
        { class: 'field mini', 'aria-label': 'Due', onchange: (e) => ((S.newTaskDay = e.target.value), render()) },
        h('option', { value: '', selected: !S.newTaskDay }, 'No date'),
        h('option', { value: t, selected: S.newTaskDay === t }, 'Today'),
        h('option', { value: addDays(t, 1), selected: S.newTaskDay === addDays(t, 1) }, 'Tomorrow')
      )
    ),
    section('Overdue', s.overdue, ' red'),
    section('Today', s.today),
    section('Upcoming', s.upcoming),
    section('No date', s.nodate),
    S.done.length ? section('Done here', S.done) : null,
    S.tasksNote ? h('p', { class: 'muted small red' }, `Not read again from Morgen: ${S.tasksNote}`) : null,
    S.tasksCapped ? h('p', { class: 'muted small' }, 'Morgen sends at most 100 open tasks: some may be missing here.') : null,
    !s.overdue.length && !s.today.length && !s.upcoming.length && !s.nodate.length ? h('p', { class: 'muted center' }, 'No open tasks.') : null
  )
}

function taskRow(task, t) {
  const done = isDone(task)
  const overdue = !done && taskDay(task) && taskDay(task) < t
  return h(
    'div',
    { class: 'task-row' + (done ? ' done' : '') + (isTmp(task.id) ? ' saving' : '') },
    h('button', { class: 'tick' + (done ? ' on' : '') + priorityClass(task.priority), 'aria-label': done ? 'Mark as not done' : 'Mark as done', onclick: () => toggleTask(task.id) }, done ? icon('check') : null),
    h(
      'button',
      { class: 'task-main', onclick: () => openTask(task) },
      h('div', { class: 'task-title' }, task.title || '(no title)'),
      task.due || task.estimatedDuration
        ? h(
            'div',
            { class: 'task-meta' + (overdue ? ' red' : '') },
            task.due ? dueLabel(task, t) : null,
            task.estimatedDuration ? h('span', { class: 'muted' }, (task.due ? ' · ' : '') + shortDuration(task.estimatedDuration)) : null,
            task.scheduled ? h('span', { class: 'muted' }, ' · planned') : null
          )
        : null
    )
  )
}

function shortDuration(iso) {
  const ms = parseDuration(iso)
  const h_ = Math.floor(ms / HOUR)
  const m = Math.round((ms % HOUR) / MIN)
  return h_ ? `${h_}h${m ? ` ${m}m` : ''}` : `${m}m`
}

/** The field that adds guests: Enter, comma or space; a pick from the list adds at once. */
function guestField(d, key, placeholder) {
  return h('input', {
              key,
              keep: true,
              class: 'guest-input',
              type: 'email',
              list: 'known-people',
              placeholder,
              'aria-label': 'Invite by email',
              value: d.guestInput,
              oninput: (e) => {
                d.guestInput = e.target.value
                // Picking from the list fills the whole address at once.
                if ((e.inputType === undefined || e.inputType === 'insertReplacementText') && isEmail(d.guestInput) && addGuest(d)) {
                  e.target.value = d.guestInput
                  render()
                }
              },
              onkeydown: (e) => {
                if ((e.key === 'Enter' || e.key === ',' || e.key === ' ') && d.guestInput.trim()) {
                  e.preventDefault()
                  // The field has focus, so render() leaves its text: clear it here.
                  if (addGuest(d)) (e.target.value = d.guestInput), render()
                } else if (e.key === 'Backspace' && !d.guestInput && d.guests.length) {
                  d.guests = d.guests.slice(0, -1)
                  render()
                }
              },
              // A redraw now would replace the button being clicked (a free slot, Create): wait for the click.
              onblur: (e) => {
                if (!addGuest(d)) return
                e.target.value = d.guestInput
                setTimeout(render, 250)
              }
            })
}

// ---------- the cards over the calendar: an event at a glance, and a quick new event ----------

const REPEATS = [
  ['', 'No repeat'],
  ['daily', 'Every day'],
  ['weekdays', 'Every weekday'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
  ['yearly', 'Every year']
]

const STATUS_WORD = { accepted: 'Accepted', tentative: 'Maybe', declined: 'Declined', 'needs-action': 'No answer yet' }

function fullDate(ms, allDay) {
  const key = dayKey(ms)
  return allDay ? dayLabel(key) : `${dayLabel(key)}, ${hhmm(ms)}`
}

function avatar(p) {
  const email = p.email || p.name || '?'
  return h('span', { class: 'person-dot', style: { background: colorOf(email) }, title: `${p.name || email} · ${STATUS_WORD[p.status] ?? p.status}` }, initials(p.name ? p.name.replace(/\s+/g, '.') : email), h('span', { class: 'rsvp-dot ' + p.status }))
}

function closePop() {
  S.pop = null
  render()
  flushWanted()
  openWaitingReminder()
}

/** Runs `work` unless the same draft is already saving (two Enters would make two events). */
async function guarded(d, work) {
  if (d.saving) return
  d.saving = true
  try {
    return await work()
  } finally {
    d.saving = false
  }
}

/** Why a draft cannot be saved, or null. (An end before the start is no problem: it runs past midnight.) */
function draftProblem(d) {
  return calsById().get(d.calendarId) ? null : 'Pick a calendar: this one is no longer in Morgen.'
}

/** Creates the event of a draft (card or page). True when it was created. */
function createEvent(d) {
  const problem = draftProblem(d)
  if (problem) {
    S.error = problem
    render()
    return false
  }
  const cal = calsById().get(d.calendarId)
  addGuest(d)
  const timing = timingOf(draftSpan(d), ZONE)
  const title = d.title.trim() || 'Busy'
  const input = {
    accountId: cal.accountId,
    calendarId: cal.id,
    title,
    start: timing.start,
    timeZone: timing.timeZone,
    duration: timing.duration,
    allDay: timing.allDay,
    description: d.description,
    location: d.location,
    invite: d.guests,
    videoCall: d.videoCall,
    repeat: d.repeat || '',
    free: !!d.free
  }
  // Drawn at once, as "saving", and replaced by Morgen's event when it answers.
  const tmp = {
    id: `tmp-${++tmpSeq}`,
    accountId: cal.accountId,
    calendarId: cal.id,
    title,
    start: timing.start,
    timeZone: timing.timeZone,
    duration: timing.duration,
    allDay: timing.allDay,
    description: d.description || '',
    descriptionLocked: false,
    location: d.location || '',
    locationKey: null,
    participants: d.guests.map((email) => ({ key: email, email, name: '', status: 'needs-action', organizer: false, self: false })),
    moreEmails: [],
    meet: null,
    free: !!d.free,
    privacy: 'public',
    alerts: null,
    masterEventId: null,
    recurrenceId: null,
    recurrenceIdTimeZone: null,
    taskId: null,
    progress: null
  }
  placeEvent(tmp)
  keep('lastCal', cal.id)
  void saveLater(
    `New event "${title}"`,
    () => request('event.create', input),
    (answer) => {
      placeEvent(answer.event, tmp.id)
      // A repeating event comes back as its series: read the weeks for every day of it.
      if (d.repeat) void loadWeeks(true)
    },
    () => {
      dropEvent(tmp.id)
      // Nothing typed is lost: the card opens again with it.
      if (!S.pop && !S.page) S.pop = { kind: 'create', mode: 'event', draft: d, anchor: 80 }
    },
    { key: tmp.id, shown: tmp, current: () => findEvent(tmp.id) }
  )
  return true
}

async function rsvp(ev, status) {
  const self = ev.participants.find((p) => p.self)
  if (!self || self.status === status) return
  let mode
  if (ev.masterEventId) {
    mode = await askSeries('Answer')
    if (!mode) return
  }
  const next = { ...ev, participants: ev.participants.map((p) => (p.self ? { ...p, status } : p)) }
  placeEvent(next)
  render()
  void saveLater(
    'Your answer',
    () => request('event.rsvp', { ref: refOf(ev), self, status, mode }),
    (answer) => {
      // A whole series answered: Morgen may send the series back, not this day. Read the weeks again.
      if (answer.reload) {
        if (S.pop?.kind === 'view' && S.pop.ev.id === ev.id) S.pop = null
        void loadWeeks(true)
      } else placeEvent(answer.event, ev.id)
    },
    () => placeEvent(ev),
    { key: ev.id, shown: next, current: () => findEvent(ev.id) }
  )
}

function viewCard() {
  // The newest copy of the event (a poll or a change may have replaced it since the click).
  const newer = allEvents().find((e) => e.id === S.pop.ev.id && e.calendarId === S.pop.ev.calendarId)
  if (newer) S.pop.ev = newer
  const { ev } = S.pop
  const cal = calsById().get(ev.calendarId)
  const span = spanOf(ev)
  const self = ev.participants.find((p) => p.self)
  const others = ev.participants.filter((p) => p.email || p.name)
  const reminders = ev.alerts === null ? (ev.allDay ? cal?.defaultAlertsAllDay : cal?.defaultAlerts) ?? [] : ev.alerts
  const desc = ev.description
  const long = desc.length > 280 || desc.split('\n').length > 6
  return [
    h(
      'div',
      { class: 'pop-head' },
      h('span', { class: 'swatch round', style: { background: cal?.color ?? '#888' } }),
      h('span', { class: 'pop-cal' }, cal?.name ?? 'Calendar'),
      canWrite(ev) ? null : h('span', { class: 'muted', title: 'Read-only calendar' }, icon('lock')),
      canWrite(ev)
        ? h(
            'button',
            {
              class: 'icon-btn' + (S.pop.armed ? ' danger-on' : ''),
              'aria-label': 'Delete event',
              title: S.pop.armed ? 'Press again to delete' : 'Delete',
              onclick: () => (S.pop.armed ? void deleteEvent(ev) : ((S.pop.armed = true), render()))
            },
            icon('trash'),
            S.pop.armed ? h('span', { class: 'small' }, 'Delete?') : null
          )
        : null,
      h('button', { class: 'icon-btn close', 'aria-label': 'Close', onclick: closePop }, icon('x'))
    ),
    h(
      'div',
      { class: 'pop-sec' },
      h('div', { class: 'pop-title' + (declined(ev) ? ' struck' : '') }, ev.title || '(no title)'),
      desc
        ? h(
            'div',
            { class: 'pop-desc' + (long && !S.pop.descOpen ? ' clamped' : '') },
            linkified(desc)
          )
        : null,
      long ? h('button', { class: 'linkish small muted-link', onclick: () => ((S.pop.descOpen = !S.pop.descOpen), render()) }, S.pop.descOpen ? 'Show less' : 'Show more') : null
    ),
    others.length
      ? h(
          'div',
          { class: 'pop-sec' },
          h(
            'div',
            { class: 'pop-row' },
            icon('users', 'lead'),
            h('span', null, `${others.length + (ev.moreEmails?.length ?? 0)} attendee${others.length > 1 ? 's' : ''}`),
            h('button', { class: 'linkish small', onclick: () => ((S.pop.peopleOpen = !S.pop.peopleOpen), render()) }, S.pop.peopleOpen ? 'collapse' : 'expand')
          ),
          S.pop.peopleOpen
            ? h(
                'div',
                { class: 'pop-people' },
                others.map((p) =>
                  h(
                    'div',
                    { class: 'pop-person' },
                    avatar(p),
                    h('div', { class: 'person-text' }, h('div', null, (p.name || nameOf(p.email)) + (p.self ? ' (you)' : '') + (p.organizer ? ' · organizer' : '')), h('div', { class: 'muted small' }, `${p.email} · ${STATUS_WORD[p.status] ?? p.status}`))
                  )
                )
              )
            : h('div', { class: 'avatars' }, others.slice(0, 14).map(avatar), others.length > 14 ? h('span', { class: 'muted small' }, `+${others.length - 14}`) : null)
        )
      : null,
    h(
      'div',
      { class: 'pop-sec kv' },
      h('span', null, 'all-day'),
      h('span', null, h('input', { type: 'checkbox', checked: span.allDay, disabled: true })),
      h('span', null, 'starts'),
      h('span', null, fullDate(span.startMs, span.allDay)),
      h('span', null, 'ends'),
      h('span', null, span.allDay ? dayLabel(addDays(dayKey(span.endMs), -1)) : fullDate(span.endMs, false)),
      span.allDay ? null : [h('span', null, 'time zone'), h('span', null, ev.timeZone || ZONE)],
      h('span', null, 'repeat'),
      h('span', null, ev.masterEventId ? 'Repeats' : 'No repeat')
    ),
    ev.location || ev.meet
      ? h(
          'div',
          { class: 'pop-sec' },
          ev.location ? h('div', { class: 'pop-row' }, icon('pin', 'lead'), h('span', { class: 'wrap-any' }, ev.location)) : null,
          ev.meet ? h('div', { class: 'pop-row' }, icon('video', 'lead'), h('button', { class: 'linkish', onclick: () => openLink(ev.meet) }, ev.meet.replace(/^https?:\/\//, '').slice(0, 44)), h('button', { class: 'btn small primary push', onclick: () => openLink(ev.meet) }, 'Join')) : null
        )
      : null,
    h('div', { class: 'pop-sec' }, h('div', { class: 'pop-row' }, icon('bell', 'lead'), reminders.length ? reminders.map(alertLabel).join(', ') : 'No reminder')),
    h('div', { class: 'pop-sec' }, h('div', { class: 'pop-row' }, icon('eye', 'lead'), `${ev.free ? 'Free' : 'Busy'} · ${ev.privacy === 'public' ? 'Default' : ev.privacy === 'private' ? 'Private' : 'Secret'}`)),
    h(
      'div',
      { class: 'pop-foot' },
      self && !self.organizer
        ? [
            h('span', { class: 'muted small' }, 'RSVP'),
            [
              ['declined', 'Decline', 'Declined'],
              ['tentative', 'Maybe', 'Maybe'],
              ['accepted', 'Accept', 'Accepted']
            ].map(([status, label, done]) => h('button', { class: 'btn small' + (self.status === status ? ' primary' : ''), disabled: busyNow(), onclick: () => rsvp(ev, status) }, self.status === status ? done : label))
          ]
        : null,
      h('div', { class: 'grow' }),
      h('button', { class: 'btn small', 'aria-label': 'More', title: 'Open the whole event: edit, guests, find a time', onclick: () => ((S.pop = null), openEventPage(ev)) }, icon('more'), 'More')
    )
  ]
}

/** Text with its links clickable (they open in the browser). */
function linkified(text) {
  const out = []
  let last = 0
  for (const m of text.matchAll(/https?:\/\/[^\s)<>"]+/g)) {
    out.push(text.slice(last, m.index))
    const url = m[0]
    out.push(h('button', { class: 'linkish inline', onclick: () => openLink(url) }, url))
    last = m.index + url.length
  }
  out.push(text.slice(last))
  return out
}

function createCard() {
  const { draft: d } = S.pop
  const set = (change, again = true) => {
    Object.assign(d, change)
    if (again) render()
  }
  const cals = (S.cals?.calendars ?? []).filter((c) => c.writable)
  const cal = calsById().get(d.calendarId)
  const task = S.pop.mode === 'task'
  // One save at a time per draft: a second Enter while the first is on its way does nothing.
  const save = () => guarded(d, saveNow)
  const saveNow = async () => {
    if (task) {
      const reopen = () => {
        if (!S.pop && !S.page) S.pop = { kind: 'create', mode: 'task', draft: d, anchor: 80 }
      }
      // All day: a task for that day. Else, as Morgen: the task planned in the calendar at that time.
      if (d.allDay) createTask(taskInput(d), reopen)
      // A draft that cannot be planned keeps the card open, with the reason in the bar.
      else if (!planTask(d, reopen)) return
      return closePop()
    }
    if (createEvent(d)) closePop()
  }
  const more = () => {
    addGuest(d)
    S.pop = null
    S.page = { kind: 'event', ev: null, draft: d }
    render()
    loadForDraft()
  }
  const guestsBusy = !task && !d.allDay && d.guests.length ? clashFor(d) : null
  return [
    h(
      'div',
      { class: 'pop-head' },
      h('span', { class: 'swatch round', style: { background: cal?.color ?? '#888' } }),
      task && d.allDay
        ? h('span', { class: 'pop-cal' }, 'Morgen tasks')
        : h('select', { class: 'bare', 'aria-label': 'Calendar', onchange: (e) => set({ calendarId: e.target.value }) }, cals.map((c) => h('option', { value: c.id, selected: c.id === d.calendarId }, c.name))),
      h(
        'div',
        { class: 'pop-tabs' },
        h('button', { class: task ? 'on' : '', onclick: () => {
            // The event's default title is no name for a task.
            if (d.title === 'Busy') d.title = ''
            // Due that day by default, as Morgen does.
            if (d.due === undefined) d.due = d.date
            S.pop.mode = 'task'
            render()
          }
        }, 'Task'),
        h('button', { class: task ? '' : 'on', onclick: () => ((S.pop.mode = 'event'), render()) }, 'Event')
      )
    ),
    h(
      'div',
      { class: 'pop-sec' },
      h('input', {
        key: 'quick-title',
        keep: true,
        class: 'title-field',
        placeholder: task ? 'New task' : 'New event',
        'aria-label': 'Title',
        value: d.title,
        oninput: (e) => set({ title: e.target.value }, false),
        onkeydown: (e) => e.key === 'Enter' && !e.isComposing && save()
      }),
      h('textarea', { key: 'quick-notes', keep: true, class: 'bare-area', rows: '1', placeholder: 'Notes', 'aria-label': 'Notes', maxlength: '20000', value: d.description, oninput: (e) => (set({ description: e.target.value }, false), autoGrow(e.target)) })
    ),
    task
      ? null
      : h(
          'div',
          { class: 'pop-sec' },
          h(
            'div',
            { class: 'pop-row wrap' },
            icon('user', 'lead'),
            d.guests.map((email) => h('span', { class: 'guest' }, h('span', { class: 'guest-name', title: email }, email), h('button', { class: 'x', 'aria-label': `Remove ${email}`, onclick: () => set({ guests: d.guests.filter((g) => g !== email) }) }, icon('x')))),
            guestField(d, 'quick-guest', 'Add attendee'),
            knownPeople()
          ),
          guestsBusy ? h('div', { class: 'clash' }, icon('alert'), guestsBusy) : null
        ),
    h(
      'div',
      { class: 'pop-sec kv' },
      task
        ? taskFields(d, set)
        : [
            h('span', null, 'all-day'),
            h('span', null, h('input', { type: 'checkbox', 'aria-label': 'All day', checked: d.allDay, onchange: (e) => set({ allDay: e.target.checked }) })),
            h('span', null, 'starts'),
            h(
              'span',
              { class: 'kv-fields' },
              h('input', { class: 'field date', type: 'date', 'aria-label': 'Date', value: d.date, onchange: (e) => e.target.value && (set({ date: e.target.value, endDate: d.endDate < e.target.value ? e.target.value : d.endDate }), loadForDraft()) }),
              d.allDay ? null : h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'Start', value: d.startTime, onchange: (e) => e.target.value && keepLength(d, e.target.value) })
            ),
            h('span', null, 'ends'),
            h(
              'span',
              { class: 'kv-fields' },
              d.allDay
                ? h('input', { class: 'field date', type: 'date', 'aria-label': 'End date', min: d.date, value: d.endDate, onchange: (e) => e.target.value && set({ endDate: e.target.value }) })
                : h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'End', value: d.endTime, onchange: (e) => e.target.value && set({ endTime: e.target.value }) })
            ),
            d.allDay ? null : [h('span', null, 'time zone'), h('span', { class: 'muted' }, ZONE)],
            h('span', null, 'repeat'),
            h('span', null, h('select', { class: 'field', 'aria-label': 'Repeat', onchange: (e) => set({ repeat: e.target.value }) }, REPEATS.map(([v, label]) => h('option', { value: v, selected: (d.repeat || '') === v }, label))))
          ]
    ),
    task
      ? null
      : h(
          'div',
          { class: 'pop-sec' },
          h('div', { class: 'pop-row' }, icon('pin', 'lead'), h('input', { key: 'quick-loc', keep: true, class: 'bare-input', placeholder: 'Location', 'aria-label': 'Location', value: d.location, oninput: (e) => set({ location: e.target.value }, false) })),
          h('label', { class: 'pop-row check' }, icon('video', 'lead'), h('input', { type: 'checkbox', checked: d.videoCall, onchange: (e) => set({ videoCall: e.target.checked }) }), cal?.provider === 'o365' ? 'Add a Teams meeting' : 'Add a Google Meet'),
          h('label', { class: 'pop-row' }, icon('eye', 'lead'), h('select', { class: 'bare', 'aria-label': 'Busy or free', onchange: (e) => set({ free: e.target.value === 'free' }) }, h('option', { value: 'busy', selected: !d.free }, 'Busy'), h('option', { value: 'free', selected: !!d.free }, 'Free')))
        ),
    h(
      'div',
      { class: 'pop-foot' },
      task ? null : h('button', { class: 'linkish small', onclick: more }, 'Find a time and more'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn small', onclick: closePop }, 'Cancel'),
      h('button', { class: 'btn small primary', disabled: busyNow(), onclick: save }, 'Save')
    )
  ]
}

const ESTIMATES = ['PT15M', 'PT30M', 'PT45M', 'PT1H', 'PT1H30M', 'PT2H', 'PT3H', 'PT4H']

/** The Task tab of the card: when it is planned (or all day), estimate, importance, due date. */
function taskFields(d, set) {
  const span = draftSpan(d)
  const slot = formatDuration(span.endMs - span.startMs)
  // All day has no slot: no estimate unless one is picked (what taskInput sends).
  const estimate = d.estimate || (d.allDay ? '' : slot)
  // "None" only all day: a planned task's estimate is its slot unless another is picked.
  const estimates = [...(d.allDay ? [''] : []), ...(ESTIMATES.includes(estimate) || !estimate ? ESTIMATES : [...ESTIMATES, estimate])]
  return [
    h('span', null, 'all-day'),
    h('span', null, h('input', { type: 'checkbox', 'aria-label': 'All day', checked: d.allDay, onchange: (e) => set({ allDay: e.target.checked }) })),
    d.allDay
      ? null
      : [
          h('span', null, 'starts'),
          h(
            'span',
            { class: 'kv-fields' },
            h('input', { class: 'field date', type: 'date', 'aria-label': 'Date', value: d.date, onchange: (e) => e.target.value && set({ date: e.target.value }) }),
            h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'Start', value: d.startTime, onchange: (e) => e.target.value && keepLength(d, e.target.value) })
          ),
          h('span', null, 'ends'),
          h('span', { class: 'kv-fields' }, h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'End', value: d.endTime, onchange: (e) => e.target.value && set({ endTime: e.target.value }) }))
        ],
    h('span', null, 'estimate'),
    h('span', null, h('select', { class: 'field', 'aria-label': 'Estimate', onchange: (e) => set({ estimate: e.target.value }) }, estimates.map((x) => h('option', { value: x, selected: x === estimate }, x ? shortDuration(x) : 'None')))),
    h('span', null, 'importance'),
    h('span', null, h('select', { class: 'field', 'aria-label': 'Importance', onchange: (e) => set({ priority: Number(e.target.value) }) }, PRIORITIES.map((p) => h('option', { value: String(p.value), selected: Number(d.priority || 0) === p.value }, p.value ? p.label : 'Normal')))),
    h('span', null, 'due date'),
    h(
      'span',
      { class: 'kv-fields' },
      h('input', { class: 'field date', type: 'date', 'aria-label': 'Due date', value: d.due || '', onchange: (e) => set({ due: e.target.value }) }),
      d.due ? h('button', { class: 'icon-btn', 'aria-label': 'No due date', title: 'No due date', onclick: () => set({ due: '' }) }, icon('x')) : null
    )
  ]
}

/** What Morgen gets for the task of the card. */
function taskInput(d) {
  const span = draftSpan(d)
  const estimate = d.estimate || (d.allDay ? null : formatDuration(span.endMs - span.startMs))
  return {
    title: d.title.trim() || 'Task',
    ...dueOf(d.due ?? '', '', ZONE),
    priority: Number(d.priority) || 0,
    estimatedDuration: estimate,
    description: d.description
  }
}

/** A task planned in the card's calendar and time: both show at once, Morgen makes them behind. */
function planTask(d, onFail) {
  const problem = draftProblem(d)
  if (problem) {
    S.error = problem
    render()
    return false
  }
  const cal = calsById().get(d.calendarId)
  const input = taskInput(d)
  const timing = timingOf(draftSpan(d), ZONE)
  const tmpTask = { id: `tmp-${++tmpSeq}`, title: input.title, description: input.description || '', descriptionLocked: false, due: input.due ?? null, timeZone: input.timeZone ?? null, priority: input.priority, progress: 'needs-action', estimatedDuration: input.estimatedDuration, scheduled: true, updated: new Date().toISOString() }
  const tmpEvent = {
    id: `tmp-${++tmpSeq}`, accountId: cal.accountId, calendarId: cal.id, title: input.title, start: timing.start, timeZone: timing.timeZone, duration: timing.duration, allDay: false,
    description: '', descriptionLocked: false, location: '', locationKey: null, participants: [], moreEmails: [], meet: null, free: false, privacy: 'public', alerts: null,
    masterEventId: null, recurrenceId: null, recurrenceIdTimeZone: null, taskId: tmpTask.id, progress: 'needs-action'
  }
  keepTask(tmpTask)
  placeEvent(tmpEvent)
  keep('lastCal', cal.id)
  void saveLater(
    `New task "${input.title}"`,
    () => request('task.plan', { task: input, event: { accountId: cal.accountId, calendarId: cal.id, start: timing.start, timeZone: timing.timeZone, duration: timing.duration, allDay: false } }),
    (answer) => {
      S.tasks = (S.tasks ?? []).filter((t) => t.id !== tmpTask.id)
      keepTask(answer.task)
      if (answer.event) placeEvent(answer.event, tmpEvent.id)
      else dropEvent(tmpEvent.id)
      if (answer.error) S.error = answer.error
    },
    () => {
      edits += 1
      S.tasks = (S.tasks ?? []).filter((t) => t.id !== tmpTask.id)
      dropEvent(tmpEvent.id)
      onFail?.()
    },
    { key: tmpTask.id, shown: tmpTask, current: () => findTask(tmpTask.id) }
  )
  return true
}

/** Who is busy at the draft's time, in words; null when everyone is free (or not known yet). */
function clashFor(d) {
  const span = draftSpan(d)
  const busy = d.guests.filter((email) => busyOf(email, [d.date]).blocks.some((b) => b.startMs < span.endMs && b.endMs > span.startMs))
  if (!busy.length) return null
  return `${busy.map(nameOf).join(', ')} ${busy.length > 1 ? 'are' : 'is'} busy then`
}

function popLayer() {
  if (!S.pop) return null
  return h(
    'div',
    { class: 'pop-layer', onpointerdown: (e) => e.target === e.currentTarget && closePop() },
    h('div', { class: 'pop-card', onclick: (e) => e.stopPropagation() }, S.pop.kind === 'view' ? viewCard() : createCard())
  )
}

/** Puts the card under the place clicked, or above it when there is no room, inside the panel. */
function placePop() {
  const card = root.querySelector('.pop-card')
  if (!card || !S.pop) return
  const room = root.clientHeight
  card.style.maxHeight = room - 16 + 'px'
  const height = Math.min(card.scrollHeight, room - 16)
  const y = S.pop.anchor ?? 80
  let top = y + 14
  if (top + height > room - 8) top = y - height - 14
  card.style.top = Math.max(8, Math.min(top, room - height - 8)) + 'px'
}

// ---------- the event page ----------

function eventPage() {
  const { ev, draft: d, base } = S.page
  const cals = (S.cals?.calendars ?? []).filter((c) => c.writable || (ev && c.id === ev.calendarId))
  const cal = calsById().get(d.calendarId)
  const readOnly = ev ? !canWrite(ev) : false
  const set = (change, again = true) => {
    Object.assign(d, change)
    if (again) render()
  }
  const span = draftSpan(d)
  const lengthMin = Math.round((span.endMs - span.startMs) / MIN)

  // One save at a time per draft: a second Enter while the first is on its way does nothing.
  const save = () => guarded(d, saveNow)
  const saveNow = async () => {
    if (!d.title.trim()) {
      S.error = 'Give the event a title.'
      return render()
    }
    addGuest(d)
    if (!ev) {
      if (createEvent(d)) closePage()
      return
    }
    const patch = eventPatch(ev, d, ZONE)
    if (!patch) return closePage()
    let mode
    if (ev.masterEventId) {
      mode = await askSeries('Change')
      if (!mode) return
    }
    const next = applyPatch(ev, patch)
    placeEvent(next)
    closePage()
    void saveLater(
      `Change "${ev.title || 'event'}"`,
      () => request('event.update', { ref: refOf(ev), patch, mode }),
      (answer) => {
        placeEvent(answer.event, ev.id)
        if (answer.reload) void loadWeeks(true)
      },
      () => {
        placeEvent(ev)
        // What was typed comes back with the page.
        if (!S.pop && !S.page) S.page = { kind: 'event', ev, draft: d, base }
      },
      { key: ev.id, shown: next, current: () => findEvent(ev.id) }
    )
  }

  const remove = async () => {
    if (!S.deleteArmed) {
      S.deleteArmed = true
      return render()
    }
    void deleteEvent(ev)
  }

  const statusIcon = (email) => {
    const p = ev?.participants.find((x) => x.email.toLowerCase() === email)
    if (!p) return h('span', { class: 'rsvp new', title: 'Will be invited' }, 'new')
    if (p.status === 'accepted') return h('span', { class: 'rsvp yes', title: 'Accepted' }, icon('check'))
    if (p.status === 'declined') return h('span', { class: 'rsvp no', title: 'Declined' }, icon('x'))
    if (p.status === 'tentative') return h('span', { class: 'rsvp maybe', title: 'Maybe' }, '?')
    return h('span', { class: 'rsvp wait', title: 'No answer yet' }, '…')
  }

  return h(
    'div',
    { class: 'page sheet' },
    h(
      'div',
      { class: 'head' },
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: closePage }, icon('back')),
        h('div', { class: 'range' }, ev ? 'Event' : 'New event'),
        h('div', { class: 'grow' }),
        ev && ev.meet ? h('button', { class: 'btn small', onclick: () => openLink(ev.meet) }, icon('video'), 'Join') : null,
        ev && !readOnly
          ? h('button', { class: 'icon-btn' + (S.deleteArmed ? ' danger-on' : ''), 'aria-label': 'Delete event', title: S.deleteArmed ? 'Press again to delete' : 'Delete', onclick: remove }, icon('trash'), S.deleteArmed ? h('span', { class: 'small' }, 'Delete?') : null)
          : null
      )
    ),
    errorBar(),
    h(
      'div',
      { class: 'body form', key: 'body' },
      readOnly ? h('div', { class: 'note' }, icon('alert'), 'This calendar is read-only for you.') : null,
      h('input', {
        key: 'ev-title',
        keep: true,
        class: 'title-field',
        placeholder: 'Title',
        'aria-label': 'Title',
        value: d.title,
        disabled: readOnly,
        oninput: (e) => set({ title: e.target.value }, false),
        onkeydown: (e) => e.key === 'Enter' && !e.isComposing && save()
      }),
      h(
        'label',
        { class: 'line' },
        h('span', { class: 'swatch', style: { background: cal?.color ?? '#888' } }),
        h(
          'select',
          { class: 'field', 'aria-label': 'Calendar', disabled: !!ev, onchange: (e) => set({ calendarId: e.target.value }) },
          cals.map((c) => h('option', { value: c.id, selected: c.id === d.calendarId }, `${c.name}${c.accountEmail && c.accountEmail !== c.name ? ' · ' + c.accountEmail : ''}`))
        )
      ),
      h(
        'div',
        { class: 'line' },
        icon('clock', 'lead'),
        h('input', { class: 'field date', type: 'date', 'aria-label': 'Date', value: d.date, disabled: readOnly, onchange: (e) => e.target.value && (set({ date: e.target.value, endDate: d.endDate < e.target.value ? e.target.value : d.endDate }), loadForDraft()) }),
        d.allDay
          ? [h('span', { class: 'muted' }, '→'), h('input', { class: 'field date', type: 'date', 'aria-label': 'End date', value: d.endDate, min: d.date, disabled: readOnly, onchange: (e) => e.target.value && set({ endDate: e.target.value }) })]
          : [
              h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'Start', value: d.startTime, disabled: readOnly, onchange: (e) => e.target.value && keepLength(d, e.target.value) }),
              h('span', { class: 'muted' }, '–'),
              h('input', { class: 'field time', type: 'time', step: '300', 'aria-label': 'End', value: d.endTime, disabled: readOnly, onchange: (e) => e.target.value && set({ endTime: e.target.value }) })
            ]
      ),
      h(
        'div',
        { class: 'line wrap' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.allDay, disabled: readOnly, onchange: (e) => set({ allDay: e.target.checked }) }), 'All day'),
        d.allDay
          ? null
          : [15, 30, 45, 60, 90, 120].map((m) =>
              h('button', { class: 'pill' + (lengthMin === m ? ' on' : ''), disabled: readOnly, onclick: () => set({ endTime: hhmm(span.startMs + m * MIN) }) }, m < 60 ? `${m}m` : `${m / 60}h`.replace('.5h', 'h30'))
            )
      ),
      h('div', { class: 'label' }, icon('users', 'lead'), 'Guests'),
      h(
        'div',
        { class: 'guests' },
        d.guests.map((email) =>
          h(
            'span',
            { class: 'guest' },
            statusIcon(email),
            h('span', { class: 'guest-name', title: email }, email),
            readOnly ? null : h('button', { class: 'x', 'aria-label': `Remove ${email}`, onclick: () => (set({ guests: d.guests.filter((g) => g !== email) }), void 0) }, icon('x'))
          )
        ),
        readOnly
          ? null
          : guestField(d, 'guest', d.guests.length ? 'Add another' : 'Invite people by email'),
        knownPeople()
      ),
      ev?.moreEmails?.length ? h('div', { class: 'muted small' }, `and ${ev.moreEmails.length} more people (not shown, kept as they are)`) : null,
      ev?.participants.some((p) => p.organizer && !p.self) ? h('div', { class: 'muted small' }, 'Organizer: ' + ev.participants.find((p) => p.organizer && !p.self).email) : null,
      d.allDay ? null : availability(d, ev),
      h(
        'div',
        { class: 'line' },
        icon('pin', 'lead'),
        h('input', { key: 'ev-loc', keep: true, class: 'field', placeholder: 'Location', 'aria-label': 'Location', value: d.location, disabled: readOnly, oninput: (e) => set({ location: e.target.value }, false) })
      ),
      ev?.meet
        ? h('div', { class: 'line' }, icon('video', 'lead'), h('button', { class: 'linkish', onclick: () => openLink(ev.meet) }, ev.meet.replace(/^https?:\/\//, '').slice(0, 48)))
        : h(
            'label',
            { class: 'line check' },
            icon('video', 'lead'),
            h('input', { type: 'checkbox', checked: d.videoCall, disabled: readOnly, onchange: (e) => set({ videoCall: e.target.checked }) }),
            cal?.provider === 'o365' ? 'Add a Teams meeting' : 'Add a Google Meet'
          ),
      h(
        'div',
        { class: 'line' },
        icon('eye', 'lead'),
        h('select', { class: 'field', 'aria-label': 'Busy or free', disabled: readOnly, onchange: (e) => set({ free: e.target.value === 'free' }) }, h('option', { value: 'busy', selected: !d.free }, 'Busy'), h('option', { value: 'free', selected: !!d.free }, 'Free')),
        ev
          ? null
          : h('select', { class: 'field', 'aria-label': 'Repeat', onchange: (e) => set({ repeat: e.target.value }) }, REPEATS.map(([v, label]) => h('option', { value: v, selected: (d.repeat || '') === v }, label)))
      ),
      h('textarea', {
        key: 'ev-desc',
        keep: true,
        class: 'field notes',
        placeholder: 'Description',
        'aria-label': 'Description',
        rows: '4',
        maxlength: '20000',
        value: d.description,
        disabled: readOnly || !!ev?.descriptionLocked,
        oninput: (e) => {
          set({ description: e.target.value }, false)
          autoGrow(e.target)
        }
      }),
      ev?.descriptionLocked ? lockedNote() : null
    ),
    readOnly
      ? null
      : h(
          'div',
          { class: 'foot' },
          h('button', { class: 'btn', onclick: closePage }, 'Cancel'),
          h('button', { class: 'btn primary', disabled: busyNow(), onclick: save }, ev ? 'Save' : d.guests.length ? 'Create and invite' : 'Create')
        )
  )
}

/** Saving would lose part of a long or formatted description, so it is changed in Morgen only. */
function lockedNote() {
  return h('div', { class: 'muted small' }, 'This description is long or formatted: change it in Morgen, so nothing of it is lost.')
}

/** A new start keeps the event's length. */
function keepLength(d, startTime) {
  const span = draftSpan(d)
  const length = span.endMs - span.startMs
  d.startTime = startTime
  d.endTime = hhmm(atLocal(d.date, minutesOf(startTime)) + length)
  render()
}

/** Moves what is typed in the guest field into the guest list. True when it changed. */
function addGuest(d) {
  const parts = (d.guestInput || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return false
  const good = parts.filter(isEmail)
  const bad = parts.filter((p) => !isEmail(p))
  d.guests = [...d.guests, ...good.filter((g) => !d.guests.includes(g))]
  d.guestInput = bad.join(' ')
  if (good.length) void loadBusy(false, good, [weekOf(d.date)])
  return good.length > 0
}

/** The event page needs its day's own events and its guests' busy time. */
function loadForDraft() {
  const d = S.page?.draft ?? S.pop?.draft
  if (!d) return
  const week = weekOf(d.date)
  if (!S.weeks[week]) void loadWeeks(false, [week])
  void loadBusy(false, d.guests, [week])
}

/** You and each guest on the event's day, with the free slots everyone shares. A click picks a time. */
function availability(d, ev) {
  const day = d.date
  const span = draftSpan(d)
  const length = span.endMs - span.startMs
  const lineFrom = atLocal(day, LINE_FROM * 60)
  const lineLen = atLocal(day, LINE_TO * 60) - lineFrom
  const pct = (ms) => `${Math.max(0, Math.min(100, ((ms - lineFrom) / lineLen) * 100))}%`
  const rows = [{ label: 'You', email: null, color: 'var(--orca-primary)', blocks: myBusy([day], ev?.id), error: null, loaded: !!S.weeks[weekOf(day)] }]
  d.guests.forEach((email) => {
    const i = S.people.indexOf(email)
    rows.push({ label: nameOf(email), email, color: i >= 0 ? personColor(i) : '#8e4ec6', ...busyOf(email, [day]) })
  })
  const all = rows.flatMap((r) => r.blocks.map((b) => [b.startMs, b.endMs]))
  const slots = freeSlots(all, day, length, { now: Date.now() })
  const pick = (startMs) => {
    d.date = dayKey(startMs)
    d.startTime = hhmm(startMs)
    d.endTime = hhmm(startMs + length)
    render()
  }
  const onLine = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const at = lineFrom + ((e.clientX - r.left) / r.width) * lineLen
    pick(Math.round(at / (SNAP * MIN)) * SNAP * MIN)
  }
  const ticks = []
  for (let hr = LINE_FROM; hr <= LINE_TO; hr += 2) ticks.push(h('span', { class: 'tick-label', style: { left: pct(atLocal(day, hr * 60)) } }, String(hr)))
  return h(
    'div',
    { class: 'avail' },
    h('div', { class: 'label' }, icon('calendar', 'lead'), `Find a time · ${dayLabel(day)}`),
    h('div', { class: 'avail-ticks' }, ticks),
    rows.map((r) =>
      h(
        'div',
        { class: 'avail-row' },
        h('div', { class: 'avail-name', title: r.email || 'You' }, r.label),
        h(
          'div',
          { class: 'avail-line', title: 'Click to pick this time', onclick: onLine },
          r.blocks
            .filter((b) => b.endMs > lineFrom && b.startMs < lineFrom + lineLen)
            .map((b) => h('div', { class: 'avail-busy', style: { left: pct(b.startMs), width: `calc(${pct(b.endMs)} - ${pct(b.startMs)})`, background: r.color }, title: `${hhmm(b.startMs)}–${hhmm(b.endMs)}${b.title ? ' ' + b.title : ''}` })),
          h('div', { class: 'avail-pick', style: { left: pct(span.startMs), width: `calc(${pct(span.endMs)} - ${pct(span.startMs)})` } })
        ),
        r.error ? h('span', { class: 'avail-err', title: r.error }, icon('alert')) : !r.loaded ? h('span', { class: 'avail-err muted' }, '…') : null
      )
    ),
    h(
      'div',
      { class: 'slots' },
      h('span', { class: 'muted small' }, d.guests.length ? 'Free for everyone:' : 'You are free:'),
      slots.length ? slots.map((s) => h('button', { class: 'pill' + (s === span.startMs ? ' on' : ''), onclick: () => pick(s) }, hhmm(s))) : h('span', { class: 'muted small' }, 'no free slot of this length, 8–19')
    ),
    hasClash(rows, span) ? h('div', { class: 'clash' }, icon('alert'), 'Someone is busy at this time.') : null
  )
}

function hasClash(rows, span) {
  return rows.some((r) => merge(r.blocks.map((b) => [b.startMs, b.endMs])).some(([s, e]) => s < span.endMs && e > span.startMs))
}

// ---------- the task page ----------

function taskPage() {
  const { task, draft: d } = S.page
  const set = (change, again = true) => {
    Object.assign(d, change)
    if (again) render()
  }
  const done = task ? isDone(findTask(task.id) ?? task) : false
  // One save at a time per draft: a second Enter while the first is on its way does nothing.
  const save = () => guarded(d, saveNow)
  const saveNow = async () => {
    if (!d.title.trim()) {
      S.error = 'Give the task a title.'
      return render()
    }
    const due = dueOf(d.day, d.time, ZONE)
    if (!task) {
      createTask({ title: d.title.trim(), ...due, priority: Number(d.priority) || 0, estimatedDuration: d.estimate || null, description: d.description }, () => {
        if (!S.pop && !S.page) S.page = { kind: 'task', task: null, draft: d }
      })
      return closePage()
    }
    const patch = {}
    if (d.title.trim() !== task.title) patch.title = d.title
    if ((due.due || null) !== (task.due || null)) Object.assign(patch, due)
    if ((Number(d.priority) || 0) !== (task.priority || 0)) patch.priority = Number(d.priority) || 0
    if ((d.estimate || null) !== (task.estimatedDuration || null)) patch.estimatedDuration = d.estimate || null
    if (d.description !== (task.description || '')) patch.description = d.description
    if (!Object.keys(patch).length) return closePage()
    const next = { ...task, ...patch }
    keepTask(next)
    closePage()
    void saveLater(
      `Change "${task.title}"`,
      () => request('task.update', { id: task.id, patch }),
      (answer) => keepTask(answer.task),
      () => keepTask(task),
      { key: task.id, shown: next, current: () => findTask(task.id) }
    )
  }
  const remove = async () => {
    if (!S.deleteArmed) {
      S.deleteArmed = true
      return render()
    }
    edits += 1
    S.tasks = (S.tasks ?? []).filter((t) => t.id !== task.id)
    S.done = S.done.filter((t) => t.id !== task.id)
    closePage()
    const gone = () => {
      edits += 1
      S.tasks = (S.tasks ?? []).filter((t) => t.id !== task.id)
      S.done = S.done.filter((t) => t.id !== task.id)
    }
    // `ok` removes it again: a load that landed meanwhile may have brought it back.
    void saveLater(`Delete "${task.title}"`, () => request('task.delete', { id: task.id }), gone, () => keepTask(task), { key: task.id, shown: undefined, current: () => findTask(task.id) ?? undefined, okAlways: true })
  }
  const estimates = ['', 'PT15M', 'PT30M', 'PT45M', 'PT1H', 'PT1H30M', 'PT2H', 'PT3H', 'PT4H']
  if (d.estimate && !estimates.includes(d.estimate)) estimates.push(d.estimate)
  const priorities = [...PRIORITIES]
  if (d.priority && !priorities.some((p) => p.value === Number(d.priority))) priorities.push({ value: Number(d.priority), label: `Priority ${d.priority}` })
  return h(
    'div',
    { class: 'page sheet' },
    h(
      'div',
      { class: 'head' },
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: closePage }, icon('back')),
        h('div', { class: 'range' }, task ? 'Task' : 'New task'),
        h('div', { class: 'grow' }),
        task
          ? h('button', { class: 'icon-btn' + (S.deleteArmed ? ' danger-on' : ''), 'aria-label': 'Delete task', title: S.deleteArmed ? 'Press again to delete' : 'Delete', onclick: remove }, icon('trash'), S.deleteArmed ? h('span', { class: 'small' }, 'Delete?') : null)
          : null
      )
    ),
    errorBar(),
    h(
      'div',
      { class: 'body form', key: 'body' },
      h(
        'div',
        { class: 'line' },
        task ? h('button', { class: 'tick big' + (done ? ' on' : '') + priorityClass(Number(d.priority)), 'aria-label': done ? 'Mark as not done' : 'Mark as done', onclick: () => toggleTask(task.id) }, done ? icon('check') : null) : null,
        h('input', {
          key: 'task-title',
          keep: true,
          class: 'title-field',
          placeholder: 'Task',
          'aria-label': 'Title',
          value: d.title,
          oninput: (e) => set({ title: e.target.value }, false),
          onkeydown: (e) => e.key === 'Enter' && !e.isComposing && save()
        })
      ),
      h(
        'div',
        { class: 'line' },
        icon('calendar', 'lead'),
        // A date only: Morgen keeps a task's due as a day (a time sent is dropped, verified live).
        h('input', { class: 'field date', type: 'date', 'aria-label': 'Due date', value: d.day, onchange: (e) => set({ day: e.target.value }) }),
        d.day ? h('button', { class: 'icon-btn', 'aria-label': 'No date', title: 'No date', onclick: () => set({ day: '' }) }, icon('x')) : null
      ),
      h(
        'div',
        { class: 'line wrap' },
        [
          ['Today', today()],
          ['Tomorrow', addDays(today(), 1)],
          ['Next week', addDays(weekOf(today()), 7)]
        ].map(([label, day]) => h('button', { class: 'pill' + (d.day === day ? ' on' : ''), onclick: () => set({ day }) }, label))
      ),
      h(
        'label',
        { class: 'line' },
        icon('flag', 'lead'),
        h('select', { class: 'field', 'aria-label': 'Priority', onchange: (e) => set({ priority: Number(e.target.value) }) }, priorities.map((p) => h('option', { value: String(p.value), selected: Number(d.priority) === p.value }, p.label)))
      ),
      h(
        'label',
        { class: 'line' },
        icon('clock', 'lead'),
        h('select', { class: 'field', 'aria-label': 'Estimate', onchange: (e) => set({ estimate: e.target.value }) }, estimates.map((x) => h('option', { value: x, selected: d.estimate === x }, x ? shortDuration(x) : 'No estimate')))
      ),
      h('textarea', {
        key: 'task-desc',
        keep: true,
        class: 'field notes',
        placeholder: 'Notes',
        'aria-label': 'Notes',
        rows: '4',
        maxlength: '20000',
        value: d.description,
        disabled: !!task?.descriptionLocked,
        oninput: (e) => {
          set({ description: e.target.value }, false)
          autoGrow(e.target)
        }
      }),
      task?.descriptionLocked ? lockedNote() : null,
      task?.scheduled ? h('p', { class: 'muted small' }, 'Morgen has planned this task in your calendar.') : null
    ),
    h(
      'div',
      { class: 'foot' },
      h('button', { class: 'btn', onclick: closePage }, 'Cancel'),
      h('button', { class: 'btn primary', disabled: busyNow(), onclick: save }, task ? 'Save' : 'Create')
    )
  )
}

// ---------- the question box ----------

function askBox() {
  if (!S.ask) return null
  return h(
    'div',
    { class: 'overlay', onclick: () => S.ask.resolve(null) },
    h(
      'div',
      { class: 'dialog', onclick: (e) => e.stopPropagation() },
      h('div', { class: 'dialog-title' }, S.ask.text),
      S.ask.choices.map((c) => h('button', { class: 'btn block', onclick: () => S.ask.resolve(c.value) }, c.label)),
      h('button', { class: 'btn block quiet', onclick: () => S.ask.resolve(null) }, 'Cancel')
    )
  )
}

// ---------- render ----------

function autoGrow(el) {
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight + 2, 360) + 'px'
}

function mainScreen() {
  return h(
    'div',
    { class: 'page' },
    header(),
    menuPanel(),
    errorBar(),
    S.view.tab === 'cal' ? (S.cals ? calendarView() : h('div', { class: 'body' }, h('p', { class: 'muted center' }, 'Loading calendars…'))) : tasksView()
  )
}

function screen() {
  if (!S.auth) return h('div', { class: 'page' }, h('div', { class: 'body' }, h('p', { class: 'muted center' }, 'Loading…')))
  if (!S.auth.connected) return connectScreen()
  if (S.page?.kind === 'event') return eventPage()
  if (S.page?.kind === 'task') return taskPage()
  return mainScreen()
}

const root = document.getElementById('root')
let lastScreen = null
/** The last drawing was made while a call was on its way (its buttons are disabled). */
let drewBusy = false

function render() {
  // A drag moves its element by hand: a redraw would drop it. Draw when it ends.
  if (drag) {
    renderWanted = true
    return
  }
  renderWanted = false
  drewBusy = busyNow()
  const active = document.activeElement
  const key = active && active.dataset ? active.dataset.k : undefined
  const sel = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null
  const bodyScroll = root.querySelector('[data-k="body"]')?.scrollTop ?? 0
  const where = (S.pop && !S.page ? S.pop.kind + (S.pop.ev?.id ?? '') + '|' : '') + (S.page ? S.page.kind + (S.page.ev?.id ?? S.page.task?.id ?? 'new') : S.auth?.connected ? 'main-' + S.view.tab : 'connect')
  const same = where === lastScreen
  const kept = new Map()
  if (same) for (const el of root.querySelectorAll('[data-keep]')) kept.set(el.dataset.k, el)
  const next = h('div', { class: 'frame' }, screen(), S.page ? null : popLayer(), askBox())
  for (const fresh of next.querySelectorAll('[data-keep]')) {
    const old = kept.get(fresh.dataset.k)
    if (!old || old.tagName !== fresh.tagName) continue
    if (old !== active && old.value !== fresh.value) old.value = fresh.value
    old.disabled = fresh.disabled
    fresh.replaceWith(old)
  }
  root.replaceChildren(next)
  for (const el of root.querySelectorAll('textarea')) autoGrow(el)
  const body = root.querySelector('[data-k="body"]')
  if (body && same) body.scrollTop = bodyScroll
  const grid = root.querySelector('[data-k="grid"]')
  if (grid) {
    if (S.gridTop === null) {
      // First look: an hour before now on today, else 7:30.
      const days = shownDays()
      const hour = days.includes(today()) ? Math.max(0, new Date().getHours() + new Date().getMinutes() / 60 - 1.5) : 7.5
      S.gridTop = hour * HOUR_PX
    }
    grid.scrollTop = S.gridTop
  }
  placePop()
  lastScreen = where
  keepWhere()
  if (key && document.activeElement !== active) {
    const again = root.querySelector(`[data-k="${CSS.escape(key)}"]`)
    if (again && !again.disabled) {
      again.focus()
      if (sel && 'setSelectionRange' in again) {
        try {
          again.setSelectionRange(sel[0], sel[1])
        } catch {}
      }
    }
  }
}

// A click anywhere else closes a drop-down.
document.addEventListener('click', () => {
  if (S.menu) {
    S.menu = null
    render()
  }
})

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (S.ask) return S.ask.resolve(null)
  if (S.pop && !S.page) return closePop()
  if (S.menu) {
    S.menu = null
    return render()
  }
  if (S.page) closePage()
})

// ---------- start ----------

// The worker read a week or the tasks again behind its copy: take its copy (no Morgen call).
// With a card, a page or a save open, they wait (flushWanted): a redraw would take a half-typed field.
orca.plugin.on('weeks.updated', ({ week }) => {
  if (!S.auth?.connected || !S.weeks[week]) return
  if (S.page || S.pop || S.syncing) S.want.weeks = true
  else void loadWeeks(false, [week])
})
orca.plugin.on('tasks.updated', () => {
  if (!S.auth?.connected) return
  if (S.page || S.pop || S.syncing) S.want.tasks = true
  else void loadTasks()
})

orca.plugin.on('auth.changed', (payload) => {
  S.auth = payload
  if (!payload.connected) signedOut()
  render()
})

/**
 * While the panel is shown, ask every minute: the worker answers from its copy while it is
 * younger than 5 min (events) or 1 min (tasks), so Morgen is read at most that often.
 */
function poll() {
  if (document.visibilityState !== 'visible' || !S.auth?.connected || busyNow() || S.syncing || drag) return
  // A card or page being filled in is not redrawn by loads under it (focus, a half-typed time).
  if (S.page || S.pop) {
    // Only the now line moves; a redraw would take the focus from a field being typed in.
    const typing = document.activeElement?.matches?.('input, textarea, select')
    return typing ? undefined : render()
  }
  // The now line moves; the loads draw again only what changed.
  render()
  void loadWeeks()
  // Tasks cost 10 points a read: every minute on the Tasks tab, every 5 elsewhere.
  if (S.view.tab === 'tasks' || Date.now() - (S.tasksAt ?? 0) > 5 * 60_000) void loadTasks()
}
setInterval(poll, 60_000)
document.addEventListener('visibilitychange', poll)

// ---------- reminders ----------

/** A page, a new-event card, a question or a drag in progress: a reminder must not take it away. */
const editing = () => !!(S.page || S.pop?.kind === 'create' || S.ask || drag)

/** A reminder that came while something was being edited: it opens when that closes. */
let waitingReminder = null
function openWaitingReminder() {
  const waiting = waitingReminder
  waitingReminder = null
  // Long after, the meeting is no longer what you are after.
  if (waiting && Date.now() - waiting.at < 30 * MIN) void openTarget(waiting.target)
}

/** A reminder clicked (or shown while the panel was away): that event's day, and its card. */
async function openTarget(target) {
  if (!target || typeof target.eventId !== 'string' || !S.auth?.connected) return
  if (editing()) {
    waitingReminder = { target, at: Date.now() }
    return
  }
  const startMs = Number(target.start)
  const day = Number.isFinite(startMs) ? dayKey(startMs) : today()
  const same = (e) => e.id === target.eventId && e.calendarId === target.calendarId
  // Already open (a click, then the same target again on coming back).
  if (S.pop?.kind === 'view' && same(S.pop.ev)) return
  S.pop = null
  S.menu = null
  S.view = { ...S.view, tab: 'cal', start: shownDays().includes(day) && S.view.tab === 'cal' ? S.view.start : day }
  saveView()
  // The grid scrolls to an hour before the meeting.
  if (Number.isFinite(startMs)) S.gridTop = Math.max(0, (minutesInDay(startMs, day) / 60 - 1) * HOUR_PX)
  render()
  const shown = () => allEvents([weekOf(day)]).find(same) ?? allEvents().find(same)
  if (!shown()) await loadWeeks()
  else void loadWeeks()
  const ev = shown()
  // Something else opened meanwhile: leave it.
  if (ev && !editing() && !S.pop) openEvent(ev)
}

orca.plugin.on('notify.open', ({ target }) => {
  void openTarget(target)
  // The worker also keeps the target for a panel that was closed: this one took it.
  request('notify.pending').catch(() => undefined)
})

/** Back in the panel: a reminder shown without a click target (Orca's own notification) may wait. */
function takePending() {
  if (document.visibilityState !== 'visible' || !S.auth?.connected) return
  request('notify.pending')
    .then((answer) => openTarget(answer?.target))
    .catch(() => undefined)
}
document.addEventListener('visibilitychange', takePending)

/** The start: the last snapshot at once, then everything from the worker in one call (panel.boot). */
async function boot() {
  const mark = edits
  const marked = settings
  const shownWeeks = weeksFor(S.view.start, S.view.days)
  const answer = await run(() => request('panel.boot', { weeks: shownWeeks.map((week) => ({ week, ...weekSpan(week) })) }))
  if (!answer) return
  S.auth = answer.auth
  if (!answer.auth.connected) {
    signedOut()
    return render()
  }
  // Calendars or people changed on the snapshot meanwhile: those stay, and the calendars are read again.
  const changedHere = settings !== marked
  if (!changedHere) {
    S.people = answer.people
    if (answer.cals) S.cals = answer.cals
  }
  const asked = shownAccounts().join(',')
  // Changes made on the snapshot meanwhile win, as in loadWeeks and loadTasks.
  const mine = edits === mark && !S.syncing
  for (const w of answer.weeks) {
    usedAt.set(w.week, Date.now())
    if (mine || !S.weeks[w.week]) takeWeek(w.week, w, asked)
    else S.want.weeks = true
  }
  if (answer.tasks) {
    S.tasksAt = Date.now()
    if (mine || !S.tasks) takeTasks(answer.tasks)
    else S.want.tasks = true
  }
  render()
  saveSnapshot()
  // A part the worker could not give is asked alone, which shows why.
  if (!answer.cals || changedHere) await loadCals()
  if (answer.weeks.length < shownWeeks.length) void loadWeeks()
  else void loadBusy(false)
  if (!answer.tasks) void loadTasks()
  takePending()
}

// What is typed is kept as it is typed (keep.js waits a moment); the grid's scroll on hiding.
document.addEventListener('input', () => keepWhere())
document.addEventListener('change', () => keepWhere())
// keep.js's own pagehide listener ran first (imported before): what keepWhere adds now (the grid's
// scroll) is written at once too, not left in the queue of a panel that is closing.
const keepNow = () => {
  keepWhere()
  flushKeptNow()
}
addEventListener('pagehide', keepNow)
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && keepNow())

/**
 * The first screen waits for the kept state and the snapshot (read together), so it opens where
 * the person was instead of the main screen first. Then the worker (boot).
 */
async function start() {
  // Registered first: the stored parts may come in late (a slow or failed read; keep.js tries again).
  onKeptLate(mergeLate)
  const [, snap] = await Promise.all([loadKept(), readSnapshot()])
  if (snap) {
    S.auth = snap.auth
    S.cals = snap.cals ?? null
    S.people = Array.isArray(snap.people) ? snap.people : []
    S.weeks = snap.weeks && typeof snap.weeks === 'object' ? snap.weeks : {}
    S.tasks = Array.isArray(snap.tasks) ? snap.tasks : null
  }
  restoreWhere()
  // In time (or late, before this ran: then restoreWhere read them already).
  if (keptLoaded()) keptIn = true
  render()
  const view = viewKey()
  await boot()
  booted = true
  // The view changed during the start (stored parts that came in late): its weeks too.
  if (viewKey() !== view) void loadWeeks()
  await checkRestored()
}

/** The start's worker call is done: checkRestored can look the items up (start() does it once). */
let booted = false

/**
 * The stored parts came in after the start gave up waiting (keep.js calls it once, in the same task:
 * no click or key between). Nothing opened meanwhile: they are put back as at a normal start. Else
 * what is on screen now wins, and is written over them.
 */
function mergeLate() {
  // Before restoreWhere: it reads them itself.
  if (!restored || keptIn) return
  const idle = !S.page && !S.pop && !S.newTask && !pageToFind && viewKey() === startView
  if (idle) {
    const view = viewKey()
    restoreWhere()
    keptIn = true
    render()
    // Before the end of the start: start() loads the weeks of a changed view and does the check.
    if (!booted) return
    if (viewKey() !== view) void loadWeeks()
    void checkRestored()
    return
  }
  keptIn = true
  keepWhere()
}
void start()

// Hold a vowel for its Italian accent (à è ì ò ù, then é), in every text box.
installAccents()
