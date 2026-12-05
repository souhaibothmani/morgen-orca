// Meeting reminders (src/remind.ts, run by src/worker.ts) over a fake Orca host, a fake Morgen
// and a fake clock. Off a Mac there is no alerter: Orca's own notification shows and the target waits.
// TZ=Europe/Brussels node --experimental-strip-types --test test/
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import activate, { checkReminders, deactivate, personCalendarId, useNotifyOptions, useReminders } from '../src/worker.ts'
import { meetingHost, meetingLink, minutesLeft, reminderNote, weekAt } from '../src/remind.ts'
import { weekOf, weekSpan, dayKey } from '../panel/logic.js'

const A1 = 'acc1'
const A2 = 'acc2'
const C1 = personCalendarId(A1, 'sam@acme.com')
const C2 = personCalendarId(A2, 'sam.side@gmail.com')
const ZONE = 'Europe/Brussels'
/** Wednesday 2 December 2026, 09:55 in Brussels. */
const T0 = Date.parse('2026-12-02T09:55:00+01:00')
const MIN = 60_000

let clock
let calls
let morgen

const ev = (id, calendarId, start, x = {}) => ({
  id,
  accountId: calendarId === C2 ? A2 : A1,
  calendarId,
  title: id,
  start: `2026-12-02T${start}:00`,
  timeZone: ZONE,
  duration: 'PT30M',
  participants: { me: { email: 'sam@acme.com', accountOwner: true, participationStatus: 'accepted', roles: { attendee: true } } },
  ...x
})

const realNow = Date.now
afterEach(() => {
  Date.now = realNow
  deactivate()
})

beforeEach(() => {
  clock = T0
  // The worker's clock: event times and the age of its kept weeks.
  Date.now = () => clock
  calls = []
  morgen = { remaining: 290, reset: 600, events: [] }
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const path = u.pathname.replace('/v3', '')
    calls.push({ path, query: Object.fromEntries(u.searchParams) })
    const headers = { 'Content-Type': 'application/json', 'RateLimit-Remaining': String(morgen.remaining), 'RateLimit-Reset': String(morgen.reset) }
    const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers })
    if (path === '/calendars/list')
      return json({
        data: {
          calendars: [
            { id: C1, accountId: A1, integrationId: 'google', baseId: 'sam@acme.com', name: 'sam@acme.com', isDefault: true, myRights: { mayWriteAll: true } },
            { id: 'hol', accountId: A1, integrationId: 'google', baseId: 'en.be#holiday@group.v.calendar.google.com', name: 'Holidays', myRights: {}, 'morgen.so:metadata': { visible: false } },
            { id: 'bday', accountId: A1, integrationId: 'google', baseId: 'addressbook#contacts@group.v.calendar.google.com', name: 'Birthdays', myRights: {} },
            { id: C2, accountId: A2, integrationId: 'google', baseId: 'sam.side@gmail.com', name: 'sam.side@gmail.com', isDefault: true, myRights: { mayWriteAll: true } }
          ]
        }
      })
    if (path === '/events/list') return json({ data: { events: morgen.events.filter((e) => e.accountId === u.searchParams.get('accountId')) } })
    return json({ message: 'no route', status: 404 }, 404)
  }
})

function fakeOrca({ storage: shared, auto = false } = {}) {
  useReminders(auto)
  // Never a real notification, also on a Mac with alerter.
  useNotifyOptions({ alerter: null })
  const handlers = {}
  const storage = shared ?? new Map([['morgen.key', 'good']])
  const shown = []
  const posts = []
  const hostCalls = []
  const orca = {
    host: {
      call: async (name, params) => {
        hostCalls.push({ name, params })
        if (name === 'secrets.protection') return { status: 'unavailable' }
        if (name === 'notifications.show') shown.push(params)
        return { delivered: true }
      }
    },
    panels: { handle: (name, fn) => ((handlers[name] = fn), { dispose() {} }), post: (event, payload) => posts.push({ event, payload }) },
    storage: {
      get: async (k) => (storage.has(k) ? structuredClone(storage.get(k)) : null),
      set: async (k, v) => void storage.set(k, structuredClone(v)),
      delete: async (k) => void storage.delete(k)
    },
    secrets: { get: async () => null, set: async () => {}, delete: async () => {} },
    log: () => {}
  }
  activate(orca)
  const ask = (name, input) => handlers[name](input ?? {}, { panel: { id: 'p' }, signal: new AbortController().signal })
  const callsOf = (name) => hostCalls.filter((c) => c.name === name).map((c) => c.params)
  return { ask, storage, shown, posts, callsOf }
}

/** Orca's notification: "Calendar", then "event · when" over the place. */
const lineOf = (s) => s.body.split('\n')[0]
const titles = (o) => o.shown.map((s) => lineOf(s).split(' · ')[0])

test('which events remind: timed, starting within 5 min, calendars on, not declined, cancelled or all-day', async () => {
  morgen.events = [
    ev('Standup', C1, '10:00', { 'google.com:hangoutLink': 'https://meet.google.com/abc-defg-hij' }),
    ev('Side call', C2, '09:58', { duration: 'PT45M', locations: { 1: { name: 'Room 4' } } }),
    ev('Holiday', C1, '00:00', { showWithoutTime: true, duration: 'P1D', start: '2026-12-02T00:00:00', timeZone: null }),
    ev('Declined', C1, '10:00', { participants: { me: { email: 'sam@acme.com', accountOwner: true, participationStatus: 'declined' } } }),
    ev('Cancelled', C1, '10:00', { status: 'cancelled' }),
    ev('On holidays', 'hol', '10:00'),
    ev('Birthday party', 'bday', '10:00'),
    ev('Later', C1, '10:20'),
    ev('Started', C1, '09:50')
  ]
  const o = fakeOrca()
  await checkReminders()
  assert.deepEqual(titles(o), ['Side call', 'Standup'], 'soonest first')
  assert.deepEqual(o.shown[0], { title: 'Calendar', body: 'Side call · in 3 min · 09:58–10:43\nRoom 4 · sam.side@gmail.com' })
  assert.deepEqual(o.shown[1], { title: 'Calendar', body: 'Standup · in 5 min · 10:00–10:30\nGoogle Meet · sam@acme.com' })
  // Nothing more in the next check; 'Later' comes when its time is near.
  await checkReminders()
  assert.equal(o.shown.length, 2)
  clock = Date.parse('2026-12-02T10:15:00+01:00')
  await checkReminders()
  assert.deepEqual(titles(o).slice(2), ['Later'])
  assert.match(lineOf(o.shown[2]), / · in 5 min · 10:20–10:50$/)
})

test('the per-calendar switch: defaults, kept by calendar id, and a hidden calendar is off unless chosen', async () => {
  morgen.events = [ev('Work', C1, '10:00'), ev('On holidays', 'hol', '10:00'), ev('Side', C2, '10:00')]
  const o = fakeOrca()
  const data = await o.ask('cals.load')
  assert.deepEqual(data.remind, { [C1]: true, hol: false, bday: false, [C2]: true })
  const off = await o.ask('cals.remind', { calendarId: C1, on: false })
  assert.equal(off.remind[C1], false)
  const on = await o.ask('cals.remind', { calendarId: 'hol', on: true })
  assert.equal(on.remind.hol, true)
  assert.deepEqual(o.storage.get('morgen.remind'), { [C1]: false, hol: true })
  // Hiding a calendar turns its default off; a choice stays.
  const hid = await o.ask('cals.hide', { hidden: [C2, 'hol'] })
  assert.deepEqual(hid.remind, { [C1]: false, hol: true, bday: false, [C2]: false })
  await checkReminders()
  assert.deepEqual(titles(o), ['On holidays'])
  await assert.rejects(o.ask('cals.remind', { calendarId: '', on: true }), (e) => e.code === 'invalid_params')
})

test('once per occurrence, also across a worker restart; a moved event reminds again', async () => {
  morgen.events = [ev('Standup', C1, '10:00')]
  const first = fakeOrca()
  await checkReminders()
  assert.equal(first.shown.length, 1)
  const key = Object.keys(first.storage.get('morgen.reminded'))[0]
  assert.equal(key, `${C1}|Standup|${Date.parse('2026-12-02T10:00:00+01:00')}`)
  deactivate()
  // A new worker on the same storage: nothing again.
  clock += 30_000
  const second = fakeOrca({ storage: first.storage })
  await checkReminders()
  assert.equal(second.shown.length, 0)
  // Moved to 10:02: a new occurrence time, a new reminder.
  morgen.events = [ev('Standup', C1, '10:02')]
  clock += 6 * MIN
  await second.ask('events.week', { ...weekSpan('2026-11-30'), week: '2026-11-30', accounts: [A1], fresh: true })
  clock = Date.parse('2026-12-02T09:58:00+01:00')
  await checkReminders()
  assert.equal(second.shown.length, 1)
  assert.match(lineOf(second.shown[0]), /in 4 min · 10:02–10:32/)
})

test('worker off at reminder time: late reminder says the real minutes, "now" at 0, nothing once started', async () => {
  morgen.events = [ev('A', C1, '10:00'), ev('B', C1, '09:58'), ev('C', C1, '09:57')]
  clock = Date.parse('2026-12-02T09:57:50+01:00')
  const o = fakeOrca()
  await checkReminders()
  assert.deepEqual(o.shown.map(lineOf), ['B · in 0 min · 09:58–10:28'.replace('in 0 min', 'now'), 'A · in 2 min · 10:00–10:30'])
  // The kept list is cut after its TTL.
  clock += 13 * 60 * MIN
  await checkReminders()
  assert.deepEqual(o.storage.get('morgen.reminded'), {})
})

test("off a Mac: Orca's notification, and the panel gets the event once through notify.pending", async () => {
  morgen.events = [ev('Standup', C1, '10:00')]
  const o = fakeOrca()
  await checkReminders()
  assert.equal(o.shown.length, 1)
  const start = Date.parse('2026-12-02T10:00:00+01:00')
  assert.deepEqual(await o.ask('notify.pending'), { target: { calendarId: C1, eventId: 'Standup', start } })
  assert.deepEqual(await o.ask('notify.pending'), { target: null })
})

test('coverage: the current week is read when missing or older than 10 min, not more; low points keep the copy', async () => {
  morgen.events = [ev('Standup', C1, '10:20')]
  const o = fakeOrca()
  await checkReminders()
  const lists = () => calls.filter((c) => c.path === '/events/list')
  // One list per account with reminders on, for this week only.
  assert.deepEqual(lists().map((c) => [c.query.accountId, c.query.start]), [[A1, '2026-11-29T23:00:00Z'], [A2, '2026-11-29T23:00:00Z']])
  // The panel's own read of this week is the same copy.
  clock += 4 * MIN
  await o.ask('events.week', { ...weekSpan('2026-11-30'), week: '2026-11-30', accounts: [A1, A2] })
  assert.equal(lists().length, 2, 'the panel shares the copy')
  clock += 5 * MIN
  await checkReminders()
  assert.equal(lists().length, 2, 'a copy younger than 10 min answers')
  clock += 2 * MIN
  await checkReminders()
  assert.equal(lists().length, 4, 'older than 10 min: read again')
  morgen.remaining = 20
  morgen.reset = 900
  clock += 11 * MIN
  await o.ask('events.week', { ...weekSpan('2026-11-30'), week: '2026-11-30', accounts: [A1], fresh: true })
  const before = lists().length
  clock += 11 * MIN
  await checkReminders()
  assert.equal(lists().length, before, 'low points: the old copy answers')
})

test('coverage: late on Sunday the next week is read too', async () => {
  clock = Date.parse('2026-12-06T23:55:00+01:00')
  morgen.events = [ev('Monday early', C1, '00:00', { start: '2026-12-07T00:00:00' })]
  const o = fakeOrca()
  await checkReminders()
  const starts = [...new Set(calls.filter((c) => c.path === '/events/list').map((c) => c.query.start))]
  assert.deepEqual(starts, ['2026-11-29T23:00:00Z', '2026-12-06T23:00:00Z'])
  assert.deepEqual(titles(o), ['Monday early'])
})

test('a week read for the panel checks reminders at once', async () => {
  morgen.events = [ev('Standup', C1, '10:00')]
  const o = fakeOrca({ auto: true })
  await o.ask('events.week', { ...weekSpan('2026-11-30'), week: '2026-11-30', accounts: [A1] })
  for (let i = 0; i < 20 && !o.shown.length; i++) await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(titles(o), ['Standup'])
})

test('not connected: no reminder, no call', async () => {
  morgen.events = [ev('Standup', C1, '10:00')]
  const o = fakeOrca({ storage: new Map() })
  await checkReminders()
  assert.equal(o.shown.length, 0)
  assert.equal(calls.length, 0)
})

test('helpers: week span matches the panel, meeting hosts, minutes left, the note', () => {
  for (const at of ['2026-12-02T09:55:00+01:00', '2026-12-06T23:59:00+01:00', '2026-03-29T03:30:00+02:00', '2026-10-25T02:30:00+01:00']) {
    const ms = Date.parse(at)
    const week = weekOf(dayKey(ms))
    assert.deepEqual(weekAt(ms), { week, ...weekSpan(week) }, at)
  }
  assert.equal(meetingHost('https://meet.google.com/abc'), 'Google Meet')
  assert.equal(meetingHost('https://acme.zoom.us/j/123'), 'Zoom')
  assert.equal(meetingHost('https://teams.microsoft.com/l/meetup-join/x'), 'Teams')
  assert.equal(meetingHost('https://example.com'), null)
  assert.equal(meetingHost('not a url'), null)
  assert.equal(minutesLeft(T0 + 5 * MIN, T0), 'in 5 min')
  assert.equal(minutesLeft(T0 + 3 * MIN + 10_000, T0), 'in 3 min')
  assert.equal(minutesLeft(T0 + 20_000, T0), 'now')
  const base = { id: 'x', accountId: A1, calendarId: C1, title: '', start: '2026-12-02T10:00:00', timeZone: ZONE, duration: 'PT1H', allDay: false, description: '', location: 'https://acme.zoom.us/j/123', participants: [], meet: null }
  assert.equal(meetingLink(base), 'https://acme.zoom.us/j/123')
  const note = reminderNote({ ev: base, startMs: T0 + 5 * MIN, endMs: T0 + 65 * MIN, key: 'k' }, { name: 'sam@acme.com' }, T0)
  assert.deepEqual(note, {
    title: '(no title)',
    subtitle: 'in 5 min · 10:00–11:00',
    body: 'Zoom · sam@acme.com',
    target: { calendarId: C1, eventId: 'x', start: T0 + 5 * MIN },
    group: 'k'
  })
  const teams = { ...base, location: 'HQ, floor 2', description: 'Join: https://teams.microsoft.com/l/meetup-join/abc' }
  assert.equal(reminderNote({ ev: teams, startMs: T0 + 5 * MIN, endMs: T0 + 65 * MIN, key: 'k' }, undefined, T0).body, 'HQ, floor 2 · Teams')
})

test('status bar: the next meeting of the shown calendars, in N min, now, then hidden; only changes are sent', async () => {
  morgen.events = [
    ev('Holiday', C1, '00:00', { showWithoutTime: true, duration: 'P1D', start: '2026-12-02T00:00:00', timeZone: null }),
    ev('Declined call', C1, '10:10', { participants: { me: { email: 'sam@acme.com', accountOwner: true, participationStatus: 'declined' } } }),
    ev('Cancelled', C1, '10:15', { status: 'cancelled' }),
    ev('On holidays', 'hol', '10:20'),
    ev('A very long weekly engineering sync meeting', C1, '10:30')
  ]
  clock = Date.parse('2026-12-02T09:20:00+01:00')
  const o = fakeOrca()
  await checkReminders()
  assert.deepEqual(o.callsOf('statusBar.update').at(-1), { id: 'next', visible: false }, 'more than 60 min ahead: hidden')
  clock = Date.parse('2026-12-02T09:47:30+01:00')
  await checkReminders()
  assert.deepEqual(o.callsOf('statusBar.update').at(-1), {
    id: 'next',
    text: '📅 A very long weekly engineerin… in 42 min',
    tooltip: 'A very long weekly engineering sync meeting · 10:30–11:00 · sam@acme.com',
    visible: true
  })
  const sent = o.callsOf('statusBar.update').length
  clock += 10_000
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').length, sent, 'same text: nothing sent')
  clock = Date.parse('2026-12-02T10:28:30+01:00')
  await checkReminders()
  assert.match(o.callsOf('statusBar.update').at(-1).text, / in 1 min$/)
  clock = Date.parse('2026-12-02T10:29:30+01:00')
  await checkReminders()
  assert.match(o.callsOf('statusBar.update').at(-1).text, / in 1 min$/, 'under 1 min still says 1 min')
  clock = Date.parse('2026-12-02T10:30:00+01:00')
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').at(-1).text, '📅 A very long weekly engineerin… now')
  clock = Date.parse('2026-12-02T10:39:59+01:00')
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').at(-1).text, '📅 A very long weekly engineerin… now')
  clock = Date.parse('2026-12-02T10:40:00+01:00')
  await checkReminders()
  assert.deepEqual(o.callsOf('statusBar.update').at(-1), { id: 'next', visible: false }, '10 min after the start: hidden')
})

test('status bar: a started meeting shows "now" before the next one; not connected hides it', async () => {
  morgen.events = [ev('First', C2, '10:00'), ev('Second', C1, '10:05')]
  clock = Date.parse('2026-12-02T10:03:00+01:00')
  const o = fakeOrca()
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').at(-1).text, '📅 First now')
  assert.match(o.callsOf('statusBar.update').at(-1).tooltip, /sam\.side@gmail\.com$/)
  const off = fakeOrca({ storage: new Map() })
  await checkReminders()
  assert.deepEqual(off.callsOf('statusBar.update'), [{ id: 'next', visible: false }])
})

test('two quick bells: both choices are kept', async () => {
  const o = fakeOrca()
  await o.ask('cals.load')
  await Promise.all([o.ask('cals.remind', { calendarId: C1, on: false }), o.ask('cals.remind', { calendarId: 'hol', on: true })])
  assert.deepEqual(o.storage.get('morgen.remind'), { [C1]: false, hol: true })
})

test('status bar: a short meeting already over gives way to the next one', async () => {
  morgen.events = [ev('Short', C1, '10:00', { duration: 'PT5M' }), ev('Next', C1, '10:06')]
  clock = Date.parse('2026-12-02T10:03:00+01:00')
  const o = fakeOrca()
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').at(-1).text, '📅 Short now')
  clock = Date.parse('2026-12-02T10:05:30+01:00')
  await checkReminders()
  assert.equal(o.callsOf('statusBar.update').at(-1).text, '📅 Next in 1 min')
})
