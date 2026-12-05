// panel/logic.js: time zones, days, layout, free slots and what an edit sends.
// TZ is pinned so day keys do not depend on the machine: TZ=Europe/Brussels node --test test/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DAY,
  HOUR,
  MIN,
  TIME_GROUP,
  addDays,
  alertLabel,
  applyPatch,
  atLocal,
  draftOf,
  minutesInDay,
  dueLabel,
  dueOf,
  eventPatch,
  eventsOnDay,
  formatDuration,
  freeSlots,
  keyToMs,
  layout,
  localToMs,
  merge,
  moved,
  msToLocal,
  parseDuration,
  rangeLabel,
  rebase,
  spanOf,
  taskDay,
  taskSections,
  weekOf,
  weekSpan,
  weeksFor
} from '../panel/logic.js'

assert.equal(process.env.TZ, 'Europe/Brussels', 'run with TZ=Europe/Brussels')

const ev = (x) => ({ id: 'e', calendarId: 'c', title: 'T', start: '2026-12-02T10:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', allDay: false, participants: [], description: '', location: '', meet: null, ...x })

test('durations both ways', () => {
  assert.equal(parseDuration('PT1H30M'), 90 * MIN)
  assert.equal(parseDuration('P1D'), DAY)
  assert.equal(parseDuration('PT120H'), 5 * DAY)
  assert.equal(parseDuration('P1W'), 7 * DAY)
  assert.equal(parseDuration('PT45S'), 45_000)
  assert.equal(parseDuration('junk'), 0)
  assert.equal(formatDuration(90 * MIN), 'PT1H30M')
  assert.equal(formatDuration(45 * MIN), 'PT45M')
  assert.equal(formatDuration(2 * HOUR), 'PT2H')
  assert.equal(formatDuration(2 * DAY, true), 'P2D')
})

test('zones: an event in Lisbon shows an hour later in Brussels, and back', () => {
  const ms = localToMs('2026-12-03T13:30:00', 'Europe/Lisbon')
  assert.equal(new Date(ms).toISOString(), '2026-12-03T13:30:00.000Z')
  assert.equal(msToLocal(ms), '2026-12-03T14:30:00')
  assert.equal(msToLocal(ms, 'Europe/Lisbon'), '2026-12-03T13:30:00')
  // Summer time: Brussels is UTC+2 in July.
  assert.equal(new Date(localToMs('2026-07-01T10:00:00', 'Europe/Brussels')).toISOString(), '2026-07-01T08:00:00.000Z')
  // A floating time is read in the viewer's zone.
  assert.equal(new Date(localToMs('2026-12-03T10:00:00', null)).toISOString(), '2026-12-03T09:00:00.000Z')
  // The spring-forward gap does not crash.
  assert.ok(Number.isFinite(localToMs('2026-03-29T02:30:00', 'Europe/Brussels')))
})

test('weeks: Monday start, local midnight window in UTC', () => {
  assert.equal(weekOf('2026-12-02'), '2026-11-30')
  assert.equal(weekOf('2026-11-30'), '2026-11-30')
  assert.equal(weekOf('2026-12-06'), '2026-11-30')
  assert.deepEqual(weekSpan('2026-11-30'), { from: '2026-11-29T23:00:00Z', to: '2026-12-06T23:00:00Z' })
  assert.deepEqual(weeksFor('2026-12-05', 3), ['2026-11-30', '2026-12-07'])
  assert.equal(addDays('2026-03-28', 1), '2026-03-29')
  assert.equal(addDays('2026-03-29', 1), '2026-03-30', 'DST day is still one day')
  assert.equal(rangeLabel('2026-11-30', 3), '30 Nov – 2 Dec')
  assert.equal(rangeLabel('2026-12-02', 3), '2 – 4 Dec')
})

test('all-day and multi-day events sit in the all-day row; timed ones are clipped to the day', () => {
  const events = [
    ev({ id: 'week', start: '2026-11-30T00:00:00', timeZone: null, duration: 'PT120H', allDay: true }),
    ev({ id: 'late', start: '2026-12-02T23:00:00', duration: 'PT2H' }),
    ev({ id: 'morning' })
  ]
  const d2 = eventsOnDay(events, '2026-12-02')
  assert.deepEqual(d2.allDay.map((x) => x.ev.id), ['week'])
  assert.deepEqual(d2.timed.map((x) => x.ev.id).sort(), ['late', 'morning'])
  const late = d2.timed.find((x) => x.ev.id === 'late')
  assert.equal(late.to, keyToMs('2026-12-03'))
  const d3 = eventsOnDay(events, '2026-12-03')
  assert.deepEqual(d3.timed.map((x) => x.ev.id), ['late'])
  assert.equal(eventsOnDay(events, '2026-12-05').allDay.length, 0, 'P5D from Monday ends Saturday 00:00')
  assert.equal(eventsOnDay(events, '2026-12-04').allDay.length, 1)
})

test('layout: overlapping events share the width, the rest keep it all', () => {
  const t = (id, h1, h2) => ({ ev: { id }, from: keyToMs('2026-12-02') + h1 * HOUR, to: keyToMs('2026-12-02') + h2 * HOUR })
  const out = layout([t('a', 9, 10), t('b', 9.5, 11), t('c', 10, 10.5), t('d', 12, 13)])
  const by = Object.fromEntries(out.map((o) => [o.ev.id, [o.col, o.cols]]))
  assert.deepEqual(by, { a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] })
})

test('free slots skip busy time, the past, and stay within hours', () => {
  const day = '2026-12-02'
  const at = (h) => keyToMs(day) + h * HOUR
  const busy = [
    [at(9), at(10)],
    [at(9.5), at(11)],
    [at(14), at(15)]
  ]
  const slots = freeSlots(busy, day, HOUR, { now: at(8), max: 20 })
  const hours = slots.map((s) => (s - keyToMs(day)) / HOUR)
  assert.deepEqual(hours, [8, 11, 11.5, 12, 12.5, 13, 15, 15.5, 16, 16.5, 17, 17.5, 18])
  assert.deepEqual(freeSlots(busy, day, HOUR, { now: at(17.2) }).map((s) => (s - keyToMs(day)) / HOUR), [17.5, 18])
  assert.deepEqual(merge([[3, 5], [1, 2], [2, 3], [7, 7]]), [[1, 5]])
})

test('editing: only what changed is sent; a moved event keeps its own zone', () => {
  const original = ev({
    timeZone: 'Europe/Lisbon',
    start: '2026-12-02T09:00:00',
    participants: [
      { key: 'me', email: 'sam@acme.com', self: true, status: 'accepted' },
      { key: 'k1', email: 'Robin@acme.com', self: false, status: 'accepted' }
    ]
  })
  const d = draftOf(original)
  assert.equal(d.startTime, '10:00', 'shown in Brussels')
  assert.deepEqual(d.guests, ['robin@acme.com'])
  assert.equal(eventPatch(original, d, 'Europe/Brussels'), null)
  d.startTime = '11:00'
  d.endTime = '12:00'
  d.guests = ['pat@acme.com']
  const patch = eventPatch(original, d, 'Europe/Brussels')
  assert.deepEqual(patch, { start: '2026-12-02T10:00:00', duration: 'PT1H', timeZone: 'Europe/Lisbon', allDay: false, invite: ['pat@acme.com'], uninvite: ['k1'] })
})

test('editing: to all-day and an end past midnight', () => {
  const original = ev()
  const d = draftOf(original)
  d.endTime = '01:00'
  assert.equal(eventPatch(original, d, 'Europe/Brussels').duration, 'PT15H')
  const d2 = draftOf(original)
  d2.allDay = true
  d2.endDate = '2026-12-03'
  assert.deepEqual(eventPatch(original, d2, 'Europe/Brussels'), { start: '2026-12-02T00:00:00', duration: 'P2D', timeZone: null, allDay: true })
})

test('drag: move and resize', () => {
  const e = ev()
  assert.deepEqual(moved(e, { minutes: 90 }, 'Europe/Brussels'), { start: '2026-12-02T11:30:00', duration: 'PT1H', timeZone: 'Europe/Brussels', allDay: false })
  assert.deepEqual(moved(e, { length: 30 * MIN }, 'Europe/Brussels').duration, 'PT30M')
  const all = ev({ start: '2026-12-02T00:00:00', timeZone: null, duration: 'P1D', allDay: true })
  assert.deepEqual(moved(all, { days: 2 }, 'Europe/Brussels'), { start: '2026-12-04T00:00:00', duration: 'P1D', timeZone: null, allDay: true })
  assert.equal(spanOf(all).endMs - spanOf(all).startMs, DAY)
})

test('tasks: sections, due shapes and labels', () => {
  const tasks = [
    { id: '1', title: 'old', due: '2026-11-30T23:59:59', progress: 'needs-action', priority: 0 },
    { id: '2', title: 'today low', due: '2026-12-02T23:59:59', progress: 'needs-action', priority: 9 },
    { id: '3', title: 'today high', due: '2026-12-02T23:59:59', progress: 'needs-action', priority: 1 },
    { id: '4', title: 'later', due: '2026-12-10T09:00:00', timeZone: 'Europe/Brussels', progress: 'needs-action', priority: 0 },
    { id: '5', title: 'none', due: null, progress: 'needs-action', priority: 0 },
    { id: '6', title: 'done', due: '2026-12-02T23:59:59', progress: 'completed', priority: 0 }
  ]
  const s = taskSections(tasks, '2026-12-02')
  assert.deepEqual(s.overdue.map((t) => t.id), ['1'])
  assert.deepEqual(s.today.map((t) => t.id), ['3', '2'])
  assert.deepEqual(s.upcoming.map((t) => t.id), ['4'])
  assert.deepEqual(s.nodate.map((t) => t.id), ['5'])
  assert.equal(taskDay(tasks[3]), '2026-12-10')
  assert.deepEqual(dueOf('2026-12-03', '', 'Europe/Brussels'), { due: '2026-12-03T23:59:59', timeZone: null })
  assert.deepEqual(dueOf('2026-12-03', '14:00', 'Europe/Brussels'), { due: '2026-12-03T14:00:00', timeZone: 'Europe/Brussels' })
  assert.deepEqual(dueOf('', '', 'Europe/Brussels'), { due: null, timeZone: null })
  assert.equal(dueLabel(tasks[1], '2026-12-02'), 'Today')
  assert.equal(dueLabel(tasks[3], '2026-12-08'), 'Thu 09:00')
  assert.equal(dueLabel(tasks[0], '2026-12-01'), 'Yesterday')
  assert.equal(dueLabel({ due: '2027-03-15T23:59:59' }, '2026-12-02'), '15 Mar 2027')
})

test('clock-change days: no hour is lost or gained', () => {
  for (const day of ['2026-03-29', '2026-10-25']) {
    const e = ev({ start: `${day}T10:00:00` })
    // Only the title changes: no timing is sent.
    const d = draftOf(e)
    d.title = 'Renamed'
    assert.deepEqual(eventPatch(e, d, 'Europe/Brussels'), { title: 'Renamed' }, day)
    assert.equal(minutesInDay(spanOf(e).startMs, day), 600, 'drawn at the 10:00 line on ' + day)
    assert.equal(new Date(atLocal(day, 600)).getHours(), 10)
  }
  // Dragged one day forward from Saturday 28/3: still 10:00 on Sunday 29/3.
  assert.equal(moved(ev({ start: '2026-03-28T10:00:00' }), { days: 1 }, 'Europe/Brussels').start, '2026-03-29T10:00:00')
  assert.equal(moved(ev({ start: '2026-10-24T10:00:00' }), { days: 1 }, 'Europe/Brussels').start, '2026-10-25T10:00:00')
  // A free slot at 8:00 on the short day is 8:00 local.
  const slots = freeSlots([], '2026-03-29', HOUR, { now: 0 })
  assert.equal(new Date(slots[0]).getHours(), 8)
  assert.equal(minutesInDay(keyToMs('2026-03-30'), '2026-03-29'), 1440)
})

test('re-inviting someone hidden by the 60-people cut is not a new invite', () => {
  const big = ev({ participants: [{ key: 'me', email: 'sam@acme.com', self: true }], moreEmails: ['hidden@acme.com'] })
  const d = draftOf(big)
  d.guests = ['hidden@acme.com']
  assert.equal(eventPatch(big, d, 'Europe/Brussels'), null)
})

test('reminders in words; busy or free is part of an edit', () => {
  assert.equal(alertLabel('-PT10M'), '10m before')
  assert.equal(alertLabel('-PT1H'), '1h before')
  assert.equal(alertLabel('-P1D'), '1 day before')
  assert.equal(alertLabel('PT0M'), 'At start')
  const e = ev({ free: false })
  const d = draftOf(e)
  d.free = true
  assert.deepEqual(eventPatch(e, d, 'Europe/Brussels'), { free: true })
})

test('applyPatch shows an edit before Morgen answers', () => {
  const e = ev({ participants: [{ key: 'k1', email: 'robin@acme.com', status: 'accepted' }] })
  const next = applyPatch(e, { title: 'New', start: '2026-12-02T11:00:00', duration: 'PT30M', timeZone: 'Europe/Brussels', allDay: false, invite: ['pat@acme.com'], uninvite: ['k1'], free: true })
  assert.equal(next.title, 'New')
  assert.equal(next.start, '2026-12-02T11:00:00')
  assert.equal(next.free, true)
  assert.deepEqual(next.participants.map((p) => [p.email, p.status]), [['pat@acme.com', 'needs-action']])
  assert.equal(e.title, 'T', 'the original is left as it was')
})

test('spanOf is worked out once per event object; a changed event is a new object', () => {
  const e = ev()
  assert.equal(spanOf(e), spanOf(e), 'the same answer')
  const later = { ...e, start: '2026-12-02T12:00:00' }
  assert.equal(spanOf(later).startMs - spanOf(e).startMs, 2 * HOUR)
})

// A kept draft brought up to the item as it is now (rebase): Mon 9-10 was the event at open.
const monday = () => ev({ start: '2026-11-30T09:00:00', participants: [{ key: 'k1', email: 'robin@acme.com' }, { key: 'k2', email: 'kim@acme.com' }] })

test('rebase: guests the person removed stay removed, guests added elsewhere stay', () => {
  const base = draftOf(monday())
  const draft = { ...base, guests: ['kim@acme.com', 'pat@acme.com'] }
  const now = ev({ ...monday(), participants: [{ key: 'k1', email: 'robin@acme.com' }, { key: 'k2', email: 'kim@acme.com' }, { key: 'k3', email: 'lee@acme.com' }] })
  rebase(draft, base, draftOf(now))
  assert.deepEqual(draft.guests, ['kim@acme.com', 'lee@acme.com', 'pat@acme.com'])
  const patch = eventPatch(now, draft, 'Europe/Brussels')
  assert.deepEqual([patch.invite, patch.uninvite], [['pat@acme.com'], ['k1']])
})

test('rebase: the time fields go as one group, so a changed end and a move elsewhere do not mix', () => {
  const base = draftOf(monday())
  const draft = { ...base, endTime: '11:00' }
  const now = ev({ ...monday(), start: '2026-12-02T14:00:00' })
  rebase(draft, base, draftOf(now))
  assert.deepEqual([draft.date, draft.startTime, draft.endTime], ['2026-11-30', '09:00', '11:00'], "the draft's own times")
  const patch = eventPatch(now, draft, 'Europe/Brussels')
  assert.deepEqual([patch.start, patch.duration], ['2026-11-30T09:00:00', 'PT2H'], 'a sane span, not Wed 14:00-11:00')
})

test('rebase: untouched times and fields follow the item, changed fields stay', () => {
  const base = draftOf(monday())
  const draft = { ...base, title: 'Mine', guestInput: 'pa' }
  const now = ev({ ...monday(), start: '2026-12-02T14:00:00', title: 'Theirs', location: 'Room 4' })
  rebase(draft, base, draftOf(now))
  assert.deepEqual([draft.date, draft.startTime, draft.endTime], ['2026-12-02', '14:00', '15:00'])
  assert.deepEqual([draft.title, draft.location, draft.guestInput], ['Mine', 'Room 4', 'pa'])
  assert.deepEqual(eventPatch(now, draft, 'Europe/Brussels'), { title: 'Mine' })
})

test('rebase: a cut field takes the item value, a changed zone resets the whole time group', () => {
  const base = draftOf(monday())
  const draft = { ...base, description: 'x'.repeat(10), startTime: '08:00' }
  const now = ev({ ...monday(), start: '2026-12-02T14:00:00', description: 'the long one' })
  rebase(draft, base, draftOf(now), ['description', ...TIME_GROUP.event])
  assert.equal(draft.description, 'the long one')
  assert.deepEqual([draft.date, draft.startTime, draft.endTime], ['2026-12-02', '14:00', '15:00'])
  assert.equal(eventPatch(now, draft, 'Europe/Brussels'), null)
})

test('rebase: a task day and time move together', () => {
  const base = { title: 'T', day: '2026-11-30', time: '09:00', priority: 0, estimate: '', description: '' }
  const draft = { ...base, time: '10:00' }
  rebase(draft, base, { ...base, day: '2026-12-02', time: '', priority: 2 })
  assert.deepEqual([draft.day, draft.time, draft.priority], ['2026-11-30', '10:00', 2])
  const untouched = { ...base }
  rebase(untouched, base, { ...base, day: '2026-12-02', time: '' })
  assert.deepEqual([untouched.day, untouched.time], ['2026-12-02', ''])
  assert.equal(rebase(untouched, null, base), untouched, 'no base: left as it is')
})
