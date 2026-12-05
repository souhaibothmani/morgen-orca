// Pure helpers of the panel: time zones, days, event layout, free slots, what an edit sends.
// No DOM here, so Node tests them (test/logic.test.mjs).

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

const pad = (n) => String(n).padStart(2, '0')

// ---------- durations ----------

/** ISO 8601 duration to ms: PT1H30M, P1D, PT120H, P1W. Unknown shapes are 0. */
export function parseDuration(text) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text || '')
  if (!m) return 0
  return (((+(m[1] || 0) * 7 + +(m[2] || 0)) * 24 + +(m[3] || 0)) * 60 + +(m[4] || 0)) * MIN + Math.round(+(m[5] || 0) * 1000)
}

/** ms to ISO 8601: whole days as P2D for all-day events, else PT1H30M. */
export function formatDuration(ms, allDay = false) {
  if (allDay) return `P${Math.max(1, Math.round(ms / DAY))}D`
  const minutes = Math.max(0, Math.round(ms / MIN))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h && !m) return 'PT0M'
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`
}

// ---------- time zones ----------

const formatters = new Map()
function partsIn(ms, tz) {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    formatters.set(tz, f)
  }
  const out = {}
  for (const p of f.formatToParts(new Date(ms))) out[p.type] = p.value
  return out
}

/** Minutes the wall clock in `tz` is ahead of UTC at instant `ms`. */
export function zoneOffset(ms, tz) {
  const p = partsIn(ms, tz)
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / MIN)
}

function splitLocal(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(local || '')
  if (!m) return null
  return [+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)]
}

/** A LocalDateTime in `tz` (null: the viewer's own zone) to an instant. */
export function localToMs(local, tz) {
  const p = splitLocal(local)
  if (!p) return NaN
  if (!tz) return new Date(p[0], p[1], p[2], p[3], p[4], p[5]).getTime()
  const wall = Date.UTC(...p)
  try {
    let t = wall - zoneOffset(wall, tz) * MIN
    t = wall - zoneOffset(t, tz) * MIN
    return t
  } catch {
    return new Date(p[0], p[1], p[2], p[3], p[4], p[5]).getTime()
  }
}

/** An instant as LocalDateTime, in `tz` (or the viewer's zone). */
export function msToLocal(ms, tz) {
  if (tz) {
    try {
      const p = partsIn(ms, tz)
      return `${p.year}-${p.month}-${p.day}T${pad(+p.hour % 24)}:${p.minute}:${p.second}`
    } catch {}
  }
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// ---------- days (YYYY-MM-DD, in the viewer's zone) ----------

export function dayKey(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function keyToMs(key) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number)
  return dayKey(new Date(y, m - 1, d + n).getTime())
}

export function daysBetween(a, b) {
  return Math.round((keyToMs(b) - keyToMs(a)) / DAY)
}

/** The Monday of the week holding `key`. */
export function weekOf(key) {
  const day = new Date(keyToMs(key)).getDay()
  return addDays(key, -((day + 6) % 7))
}

/** The UTC window Morgen is asked for one week: Monday 00:00 to the next Monday 00:00, local. */
export function weekSpan(week) {
  return { from: new Date(keyToMs(week)).toISOString().slice(0, 19) + 'Z', to: new Date(keyToMs(addDays(week, 7))).toISOString().slice(0, 19) + 'Z' }
}

/** The weeks the days start .. start+days-1 touch. */
export function weeksFor(start, days) {
  const out = []
  for (let i = 0; i < days; i++) {
    const w = weekOf(addDays(start, i))
    if (!out.includes(w)) out.push(w)
  }
  return out
}

/**
 * An instant from a local day and minutes past its midnight. Days of the clock change last 23 or
 * 25 h, so "midnight + n * 60 000" or "+ 24 h" would be an hour off on them.
 */
export function atLocal(key, minutes) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d, 0, minutes).getTime()
}

/** The same local wall time `n` days later. */
export function shiftDays(ms, n) {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds()).getTime()
}

/** Minutes of local wall time on day `key` at instant `ms` (0 at its start, 1440 at its end). */
export function minutesInDay(ms, key) {
  if (ms <= keyToMs(key)) return 0
  if (ms >= keyToMs(addDays(key, 1))) return 24 * 60
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
}

/** Minutes since local midnight of a HH:mm string. */
export function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '')
  return m ? +m[1] * 60 + +m[2] : 0
}

export function hhmm(ms) {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ---------- labels ----------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function weekdayOf(key) {
  return WEEKDAYS[new Date(keyToMs(key)).getDay()]
}

/** "Wed 2 Dec" */
export function dayLabel(key) {
  const d = new Date(keyToMs(key))
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "2 – 4 Dec", "30 Nov – 2 Dec", or one day's label. */
export function rangeLabel(start, days) {
  if (days <= 1) return dayLabel(start)
  const a = new Date(keyToMs(start))
  const b = new Date(keyToMs(addDays(start, days - 1)))
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]}`
  return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`
}

/** A task's due as words, relative to today: "Today", "Tomorrow 14:00", "Fri 4 Dec", "3 Oct". */
export function dueLabel(task, today) {
  if (!task.due) return ''
  const key = task.due.slice(0, 10)
  const time = hasTime(task) ? ' ' + task.due.slice(11, 16) : ''
  const diff = daysBetween(today, key)
  if (diff === 0) return 'Today' + time
  if (diff === 1) return 'Tomorrow' + time
  if (diff === -1) return 'Yesterday' + time
  if (diff > 1 && diff < 7) return weekdayOf(key) + time
  const d = new Date(keyToMs(key))
  const year = d.getFullYear() !== new Date(keyToMs(today)).getFullYear() ? ` ${d.getFullYear()}` : ''
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}` + time
}

// ---------- events on the grid ----------

/**
 * Spans worked out once per event object: every redraw asks for each event many times. Safe because
 * an event is never changed in place (a change makes a new object: `{ ...ev, ...timing }`).
 */
const spans = new WeakMap()

/** Where an event sits in time: all-day ones on whole local days. The answer is shared: do not change it. */
export function spanOf(ev) {
  let span = spans.get(ev)
  if (!span) {
    span = spanNow(ev)
    spans.set(ev, span)
  }
  return span
}

function spanNow(ev) {
  const dur = parseDuration(ev.duration)
  if (ev.allDay) {
    const first = ev.start.slice(0, 10)
    const startMs = keyToMs(first)
    return { startMs, endMs: keyToMs(addDays(first, Math.max(1, Math.round(dur / DAY)))), allDay: true }
  }
  const startMs = localToMs(ev.start, ev.timeZone)
  return { startMs, endMs: startMs + Math.max(dur, 0), allDay: false }
}

/** The events that touch day `key`, split into all-day and timed, each timed one clipped to the day. */
export function eventsOnDay(events, key) {
  const dayStart = keyToMs(key)
  const dayEnd = keyToMs(addDays(key, 1))
  const allDay = []
  const timed = []
  for (const ev of events) {
    const s = spanOf(ev)
    if (!(s.startMs < dayEnd && s.endMs > dayStart) && !(s.startMs === s.endMs && s.startMs >= dayStart && s.startMs < dayEnd)) continue
    // A timed event of 24 h or more reads better in the all-day row.
    if (s.allDay || s.endMs - s.startMs >= DAY) allDay.push({ ev, span: s })
    else timed.push({ ev, span: s, from: Math.max(s.startMs, dayStart), to: Math.min(s.endMs, dayEnd) })
  }
  allDay.sort((a, b) => a.span.startMs - b.span.startMs || (a.ev.title || '').localeCompare(b.ev.title || ''))
  return { allDay, timed }
}

/**
 * Side-by-side columns for overlapping timed events, as calendars draw them: each cluster of
 * events that overlap shares its width, an event sits in the first free column.
 */
export function layout(timed, minLength = 15 * MIN) {
  const items = [...timed].sort((a, b) => a.from - b.from || b.to - a.to)
  const out = []
  let cluster = []
  let clusterEnd = -Infinity
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1))
    for (const c of cluster) out.push({ ...c, cols })
    cluster = []
  }
  for (const it of items) {
    const end = Math.max(it.to, it.from + minLength)
    if (it.from >= clusterEnd) {
      flush()
      clusterEnd = -Infinity
    }
    const taken = new Set(cluster.filter((c) => c.end > it.from).map((c) => c.col))
    let col = 0
    while (taken.has(col)) col++
    cluster.push({ ...it, col, end })
    clusterEnd = Math.max(clusterEnd, end)
  }
  flush()
  return out
}

/** Merges intervals [start, end] that touch or overlap. */
export function merge(intervals) {
  const sorted = intervals.filter((i) => i[1] > i[0]).sort((a, b) => a[0] - b[0])
  const out = []
  for (const [s, e] of sorted) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

/**
 * Start times on day `key`, between `fromHour` and `toHour`, where `length` ms fits with nobody
 * busy. Steps of 30 min; never in the past.
 */
export function freeSlots(busy, key, length, { fromHour = 8, toHour = 19, step = 30 * MIN, now = Date.now(), max = 12 } = {}) {
  const open = atLocal(key, fromHour * 60)
  const close = atLocal(key, toHour * 60)
  const blocks = merge(busy)
  const out = []
  let t = Math.max(open, Math.ceil(now / step) * step)
  for (; t + length <= close && out.length < max; t += step) {
    if (!blocks.some(([s, e]) => s < t + length && e > t)) out.push(t)
  }
  return out
}

// ---------- tasks ----------

/** A due with a time of day; 23:59:59 is Morgen's "that day, no time". */
export function hasTime(task) {
  return !!task.due && !task.due.endsWith('23:59:59')
}

export function taskDay(task) {
  if (!task.due) return null
  if (hasTime(task) && task.timeZone) return dayKey(localToMs(task.due, task.timeZone))
  return task.due.slice(0, 10)
}

export const isDone = (task) => task.progress === 'completed' || task.progress === 'cancelled'

/** Open tasks by section, each sorted by due then priority (1 first, 0 last). */
export function taskSections(tasks, today) {
  const rank = (t) => (t.priority ? t.priority : 10)
  const byDue = (a, b) => (a.due || '').localeCompare(b.due || '') || rank(a) - rank(b) || a.title.localeCompare(b.title)
  const s = { overdue: [], today: [], upcoming: [], nodate: [] }
  for (const t of tasks) {
    if (isDone(t)) continue
    const day = taskDay(t)
    if (!day) s.nodate.push(t)
    else if (day < today) s.overdue.push(t)
    else if (day === today) s.today.push(t)
    else s.upcoming.push(t)
  }
  s.overdue.sort(byDue)
  s.today.sort(byDue)
  s.upcoming.sort(byDue)
  s.nodate.sort((a, b) => rank(a) - rank(b) || (b.updated || '').localeCompare(a.updated || ''))
  return s
}

/** The due Morgen expects: a day alone is that day at 23:59:59 (no time zone). */
export function dueOf(day, time, zone) {
  if (!day) return { due: null, timeZone: null }
  if (!time) return { due: `${day}T23:59:59`, timeZone: null }
  return { due: `${day}T${time}:00`, timeZone: zone }
}

// ---------- the event editor ----------

/** What the editor shows for an event (or a new one), in the viewer's zone. */
export function draftOf(ev) {
  const s = spanOf(ev)
  const endKey = s.allDay ? addDays(dayKey(s.endMs), -1) : dayKey(s.endMs)
  return {
    title: ev.title || '',
    calendarId: ev.calendarId,
    allDay: s.allDay,
    date: dayKey(s.startMs),
    endDate: endKey,
    startTime: hhmm(s.startMs),
    endTime: hhmm(s.endMs),
    location: ev.location || '',
    description: ev.description || '',
    guests: (ev.participants || []).filter((p) => !p.self && p.email).map((p) => p.email.toLowerCase()),
    videoCall: false,
    free: !!ev.free,
    repeat: ''
  }
}

/** The editor's start and end as instants. A timed end before its start runs past midnight. */
export function draftSpan(d) {
  if (d.allDay) {
    const end = d.endDate && d.endDate >= d.date ? d.endDate : d.date
    return { startMs: keyToMs(d.date), endMs: keyToMs(addDays(end, 1)), allDay: true }
  }
  const startMs = atLocal(d.date, minutesOf(d.startTime))
  let endMs = atLocal(d.date, minutesOf(d.endTime))
  if (endMs <= startMs) endMs = atLocal(addDays(d.date, 1), minutesOf(d.endTime))
  return { startMs, endMs, allDay: false }
}

/** Start, duration, zone and all-day as Morgen wants them; a moved event keeps its own zone. */
export function timingOf(span, zone) {
  if (span.allDay)
    return { start: dayKey(span.startMs) + 'T00:00:00', duration: formatDuration(span.endMs - span.startMs, true), timeZone: null, allDay: true }
  return { start: msToLocal(span.startMs, zone), duration: formatDuration(span.endMs - span.startMs), timeZone: zone, allDay: false }
}

/** The patch for an edited event: only what differs from the original. Null when nothing does. */
export function eventPatch(ev, d, viewerZone) {
  const patch = {}
  if (d.title.trim() !== (ev.title || '').trim()) patch.title = d.title
  if (d.description !== (ev.description || '')) patch.description = d.description
  if (d.location.trim() !== (ev.location || '').trim()) {
    patch.location = d.location
    patch.locationKey = ev.locationKey ?? null
  }
  const before = spanOf(ev)
  const after = draftSpan(d)
  if (before.startMs !== after.startMs || before.endMs !== after.endMs || before.allDay !== after.allDay)
    Object.assign(patch, timingOf(after, ev.timeZone || viewerZone))
  const had = (ev.participants || []).filter((p) => !p.self && p.email)
  const known = new Set([...had.map((p) => p.email.toLowerCase()), ...(ev.moreEmails || [])])
  const wanted = new Set(d.guests)
  const invite = d.guests.filter((e) => !known.has(e))
  const uninvite = had.filter((p) => !wanted.has(p.email.toLowerCase())).map((p) => p.key)
  if (invite.length) patch.invite = invite
  if (uninvite.length) patch.uninvite = uninvite
  if (d.videoCall && !ev.meet) patch.videoCall = true
  if (d.free !== undefined && d.free !== !!ev.free) patch.free = d.free
  return Object.keys(patch).length ? patch : null
}

/**
 * An event moved by whole `days` (same local time) and `minutes`, and/or resized to `length` ms,
 * in Morgen's timing fields.
 */
export function moved(ev, { days = 0, minutes = 0, length } = {}, viewerZone) {
  const s = spanOf(ev)
  const startMs = shiftDays(s.startMs, days) + minutes * MIN
  const endMs = length !== undefined ? startMs + length : s.allDay ? shiftDays(s.endMs, days) : startMs + (s.endMs - s.startMs)
  return timingOf({ startMs, endMs, allDay: s.allDay }, ev.timeZone || viewerZone)
}

// ---------- people ----------

const PEOPLE_COLORS = ['#e5484d', '#f5a524', '#30a46c', '#8e4ec6', '#0091ff', '#d6409f', '#12a594', '#ad7f58']
export const personColor = (i) => PEOPLE_COLORS[i % PEOPLE_COLORS.length]

export function initials(email) {
  const name = (email || '').split('@')[0]
  const parts = name.split(/[._-]+/).filter(Boolean)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || '?'
}

/** "robin.vale@acme.com" -> "Robin Vale" */
export function nameOf(email) {
  return (email || '')
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join(' ')
}

export function isEmail(text) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((text || '').trim())
}

/** A reminder offset as words: -PT10M -> "10m before", -P1D -> "1 day before", PT0M -> "At start". */
export function alertLabel(offset) {
  const ms = parseDuration((offset || '').replace(/^-/, ''))
  if (!ms) return 'At start'
  if (ms % DAY === 0) return `${ms / DAY} day${ms / DAY > 1 ? 's' : ''} before`
  if (ms % HOUR === 0) return `${ms / HOUR}h before`
  return `${Math.round(ms / MIN)}m before`
}

/** A stable colour for a person, from their address. */
export function colorOf(email) {
  let n = 0
  for (const c of email || '') n = (n * 31 + c.charCodeAt(0)) >>> 0
  return personColor(n)
}

/**
 * What an event looks like once `patch` (the shape eventPatch makes) lands, so the panel can show
 * it before Morgen answers. Morgen's answer then replaces it.
 */
export function applyPatch(ev, patch) {
  const next = { ...ev }
  for (const k of ['title', 'description', 'location', 'start', 'duration', 'allDay', 'free']) if (patch[k] !== undefined) next[k] = patch[k]
  if (patch.timeZone !== undefined) next.timeZone = patch.timeZone
  let people = [...(ev.participants || [])]
  if (patch.uninvite) people = people.filter((p) => !patch.uninvite.includes(p.key))
  for (const email of patch.invite || []) people.push({ key: email, email, name: '', status: 'needs-action', organizer: false, self: false })
  next.participants = people
  return next
}

// ---------- drafts kept across restarts ----------

/**
 * The draft's fields that together say when: an event's day, times and all-day, a task's due.
 * They hold times of day in the viewer's zone, and they move as one: half of a group from the
 * draft and half from the item would make a span nobody asked for.
 */
export const TIME_GROUP = { event: ['allDay', 'date', 'endDate', 'startTime', 'endTime'], task: ['day', 'time'] }

/**
 * Brings a draft born from an older copy of its item up to the item now (`next`, its draft): a
 * field the person did not change (still as in `base`, the draft at open) or that was cut takes
 * the item's value, so the save does not send old values back (a guest added elsewhere uninvited,
 * a moved event moved back). Guests merge: the ones the person added or removed stay so. The time
 * fields go as one group (TIME_GROUP): any of them changed keeps the draft's whole group, else the
 * whole group comes from the item. Changes `draft` in place.
 */
export function rebase(draft, base, next, cut = []) {
  if (!base) return draft
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const group = [TIME_GROUP.event, TIME_GROUP.task].find((g) => g.some((k) => k in next)) ?? []
  const fromItem = (k) => cut.includes(k) || same(draft[k], base[k])
  const groupFromItem = group.every((k) => !(k in next) || fromItem(k)) || group.some((k) => cut.includes(k))
  for (const k of Object.keys(next)) {
    if (group.includes(k)) {
      if (groupFromItem) draft[k] = next[k]
    } else if (fromItem(k)) draft[k] = next[k]
    else if (k === 'guests' && Array.isArray(draft.guests) && Array.isArray(base.guests) && Array.isArray(next.guests)) {
      const had = new Set(base.guests)
      const wanted = new Set(draft.guests)
      const kept = next.guests.filter((g) => !had.has(g) || wanted.has(g))
      draft.guests = [...kept, ...draft.guests.filter((g) => !had.has(g) && !kept.includes(g))]
    }
  }
  return draft
}
