// Meeting reminders: which events remind, and what the notification says. Pure: the worker owns
// the timer, the storage and the notifier; Node tests this file through the worker.
import type { MCal, MEvent } from './protocol'
import { clip } from './notify.ts'
import type { Note } from './notify.ts'

const MIN = 60_000
/** A reminder comes this long before the start. */
export const REMIND_MS = 5 * MIN
/** Each check looks this far ahead: the timer runs every 30 s, so nothing falls between two checks. */
export const LOOK_AHEAD_MS = REMIND_MS + 30_000
/** The kept events must reach at least this far ahead of now. */
export const COVER_MS = 10 * MIN
/** The status bar shows the next meeting from this long before its start. */
export const STATUS_AHEAD_MS = 60 * MIN
/** ... and says "now" until this long after its start. */
export const STATUS_AFTER_MS = 10 * MIN
/** A reminder given is remembered this long (the event started long before it ends). */
export const REMINDED_TTL_MS = 12 * 60 * MIN

const pad = (n: number) => String(n).padStart(2, '0')

// ---------- time (the same rules as panel/logic.js; the worker cannot load panel files) ----------

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Minutes the wall clock in `tz` is ahead of UTC at instant `ms`. */
function zoneOffset(ms: number, tz: string): number {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(tz, f)
  }
  const p: Record<string, string> = {}
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / MIN)
}

/** A LocalDateTime in `tz` (null: this machine's zone) to an instant. */
export function localToMs(local: string, tz: string | null): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(local || '')
  if (!m) return NaN
  const p = [+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)] as const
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

export function durationMs(text: string): number {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text || '')
  if (!m) return 0
  return (((+(m[1] || 0) * 7 + +(m[2] || 0)) * 24 + +(m[3] || 0)) * 60 + +(m[4] || 0)) * MIN + Math.round(+(m[5] || 0) * 1000)
}

const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * The week the panel asks for the instant `ms`: Monday (local) as key, and Monday 00:00 to the
 * next Monday 00:00 local, in UTC ISO. The same key and span as panel/logic.js weekOf/weekSpan, so
 * the worker's read and the panel's share one kept copy.
 */
export function weekAt(ms: number): { week: string; from: string; to: string } {
  const d = new Date(ms)
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
  const next = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7)
  return { week: dayKey(monday), from: monday.toISOString().slice(0, 19) + 'Z', to: next.toISOString().slice(0, 19) + 'Z' }
}

export function hhmm(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ---------- which calendars and events remind ----------

/** The switch of each calendar: the person's choice, else on for a shown calendar you can write to. */
export function remindMap(calendars: MCal[], hidden: string[], chosen: Record<string, boolean>): Record<string, boolean> {
  const off = new Set(hidden)
  const out: Record<string, boolean> = {}
  for (const c of calendars) out[c.id] = typeof chosen[c.id] === 'boolean' ? chosen[c.id] : c.writable && !off.has(c.id)
  return out
}

export const reminderKey = (ev: MEvent, startMs: number) => `${ev.calendarId}|${ev.id}|${startMs}`

export type Due = { ev: MEvent; startMs: number; endMs: number; key: string }

/**
 * The events to remind of now: timed, not cancelled, not declined by you, in a calendar whose
 * switch is on, starting after `now` and at most LOOK_AHEAD_MS from it, not reminded before.
 * An event that started already never reminds (also when the worker was off at its time).
 */
export function dueReminders(events: MEvent[], on: Record<string, boolean>, reminded: Record<string, number>, now: number): Due[] {
  const out: Due[] = []
  const seen = new Set<string>()
  for (const ev of events) {
    if (!on[ev.calendarId] || ev.allDay || ev.cancelled) continue
    if (ev.participants.some((p) => p.self && p.status === 'declined')) continue
    const startMs = localToMs(ev.start, ev.timeZone)
    if (!Number.isFinite(startMs) || startMs <= now || startMs - now > LOOK_AHEAD_MS) continue
    const key = reminderKey(ev, startMs)
    if (reminded[key] !== undefined || seen.has(key)) continue
    seen.add(key)
    out.push({ ev, startMs, endMs: startMs + Math.max(0, durationMs(ev.duration)), key })
  }
  return out.sort((a, b) => a.startMs - b.startMs)
}

/** Reminders given within the TTL; older ones are dropped. */
export function keepReminded(reminded: Record<string, number>, now: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, at] of Object.entries(reminded)) if (typeof at === 'number' && now - at < REMINDED_TTL_MS) out[key] = at
  return out
}

// ---------- what the notification says ----------

const HOSTS: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'],
  [/(^|\.)zoom\.(us|com)$/, 'Zoom'],
  [/(^|\.)teams\.(microsoft|live)\.com$/, 'Teams']
]

/** "Google Meet", "Zoom" or "Teams" for a meeting link, else null. */
export function meetingHost(url: string): string | null {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  return HOSTS.find(([re]) => re.test(host))?.[1] ?? null
}

/** The meeting link: the event's video call, else the first known meeting link in its location or text. */
export function meetingLink(ev: MEvent): string | null {
  if (ev.meet) return ev.meet
  for (const text of [ev.location, ev.description]) for (const m of (text || '').matchAll(/https?:\/\/[^\s)<>"]+/g)) if (meetingHost(m[0])) return m[0]
  return null
}

/** "in 5 min", "in 1 min", "now": the real minutes left. */
export function minutesLeft(startMs: number, now: number): string {
  const n = Math.max(0, Math.round((startMs - now) / MIN))
  return n === 0 ? 'now' : `in ${n} min`
}

export function reminderNote(due: Due, cal: MCal | undefined, now: number): Note {
  const { ev } = due
  const link = meetingLink(ev)
  const host = link ? meetingHost(link) : null
  const place = ev.location.trim()
  // A location that is only the meeting link says no more than the host.
  const placeShown = place && !/^https?:\/\/\S+$/.test(place) ? place : ''
  return {
    title: ev.title || '(no title)',
    subtitle: `${minutesLeft(due.startMs, now)} · ${hhmm(due.startMs)}–${hhmm(due.endMs)}`,
    body: [placeShown, host, cal?.name].filter(Boolean).join(' · '),
    target: { calendarId: ev.calendarId, eventId: ev.id, start: due.startMs },
    group: due.key
  }
}

// ---------- the status bar item ----------

export type StatusItem = { id: 'next'; text?: string; tooltip?: string; visible: boolean }

const isCandidate = (ev: MEvent) => !ev.allDay && !ev.cancelled && !ev.participants.some((p) => p.self && p.status === 'declined')

/**
 * The next meeting in the shown calendars: the earliest one that starts within STATUS_AHEAD_MS
 * or started less than STATUS_AFTER_MS ago and has not ended. Null when there is none.
 */
export function nextMeeting(events: MEvent[], shown: Set<string>, now: number): Due | null {
  let best: Due | null = null
  for (const ev of events) {
    if (!shown.has(ev.calendarId) || !isCandidate(ev)) continue
    const startMs = localToMs(ev.start, ev.timeZone)
    if (!Number.isFinite(startMs) || startMs - now > STATUS_AHEAD_MS || now - startMs >= STATUS_AFTER_MS) continue
    const endMs = startMs + Math.max(0, durationMs(ev.duration))
    // A short meeting already over gives way to the next one.
    if (startMs < now && endMs <= now) continue
    if (!best || startMs < best.startMs) best = { ev, startMs, endMs, key: reminderKey(ev, startMs) }
  }
  return best
}

/** `📅 Standup in 12 min`, `📅 Standup now`, or hidden. */
export function statusItem(next: Due | null, cal: MCal | undefined, now: number): StatusItem {
  if (!next) return { id: 'next', visible: false }
  const title = clip(next.ev.title || '(no title)', 30)
  const left = next.startMs - now
  const text = left <= 0 ? `📅 ${title} now` : `📅 ${title} in ${Math.max(1, Math.floor(left / MIN))} min`
  const tooltip = [clip(next.ev.title || '(no title)', 80), `${hhmm(next.startMs)}–${hhmm(next.endMs)}`, cal?.name].filter(Boolean).join(' · ')
  return { id: 'next', text, tooltip, visible: true }
}
