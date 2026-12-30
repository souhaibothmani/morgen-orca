// src/worker.ts's activate(orca) over a fake Orca host and a fake Morgen behind fetch.
// node --experimental-strip-types --test test/
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import activate, { cleanKey, createBody, deactivate, htmlToText, personCalendarId, repeatRule, toCals, updateBody, useNotifyOptions, useReminders } from '../src/worker.ts'

// Reminders run only where a test asks for them (test/remind.test.mjs).
useReminders(false)
useNotifyOptions({ alerter: null })

const A1 = 'acc1'
const A2 = 'acc2'
const C1 = personCalendarId(A1, 'sam@acme.com')
const C2 = personCalendarId(A2, 'sam.side@gmail.com')

let calls
let morgen

function fakeMorgen() {
  calls = []
  // `key`: the one key Morgen takes (another one gets 401).
  morgen = { key: 'good', remaining: 290, tasks: [{ id: 'k1', title: 'Write plugin', due: '2026-12-02T23:59:59', progress: 'needs-action', priority: 1 }], fail: {} }
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const path = u.pathname.replace('/v3', '')
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ method: init.method, path, query: Object.fromEntries(u.searchParams), body, auth: init.headers.Authorization })
    const headers = { 'Content-Type': 'application/json', 'RateLimit-Remaining': String(morgen.remaining), 'RateLimit-Reset': '600' }
    const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers })
    if (init.headers.Authorization !== `ApiKey ${morgen.key}`) return json({ message: 'Unauthorized', status: 401 }, 401)
    if (morgen.fail[path]) return json({ message: morgen.fail[path].message, status: morgen.fail[path].status }, morgen.fail[path].status)
    if (path === '/calendars/list')
      return json({
        data: {
          calendars: [
            { id: C1, accountId: A1, integrationId: 'google', baseId: 'sam@acme.com', name: 'sam@acme.com', color: '#9FE1E7', isDefault: true, myRights: { mayWriteAll: true }, 'morgen.so:metadata': { visible: true, overrideColor: '#3d5af5' } },
            { id: 'hol', accountId: A1, integrationId: 'google', baseId: 'en.be#holiday@group.v.calendar.google.com', name: 'Holidays', color: '#16A765', myRights: { mayReadItems: true }, 'morgen.so:metadata': { visible: false } },
            { id: C2, accountId: A2, integrationId: 'google', baseId: 'sam.side@gmail.com', name: 'sam.side@gmail.com', isDefault: true, myRights: { mayWriteAll: true } }
          ]
        }
      })
    if (path === '/events/list') {
      if (u.searchParams.get('accountId') === A2 && morgen.fail.a2) return json({ message: 'Sync service error → boom', status: 500 }, 500)
      const cal = u.searchParams.get('calendarIds')
      if (cal === personCalendarId(A1, 'robin@acme.com'))
        return json({ data: { events: [{ id: 'r1', accountId: A1, calendarId: cal, title: 'Robin busy', start: '2026-12-02T10:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', freeBusyStatus: 'busy' }] } })
      if (cal === personCalendarId(A1, 'nobody@acme.com')) return json({ message: 'Not found', status: 404 }, 404)
      return json({
        data: {
          events: [
            {
              id: 'e-' + u.searchParams.get('accountId'),
              accountId: u.searchParams.get('accountId'),
              calendarId: cal.split(',')[0],
              title: 'Standup',
              description: '<p>Hello&nbsp;<b>team</b></p><br><a href="https://x.com">x</a>',
              descriptionContentType: 'text/html',
              start: '2026-12-02T09:00:00',
              timeZone: 'Europe/Brussels',
              duration: 'PT30M',
              participants: { abc: { email: 'sam@acme.com', accountOwner: true, participationStatus: 'accepted', roles: { owner: true } }, def: { email: 'robin@acme.com', participationStatus: 'needs-action' } },
              'google.com:hangoutLink': 'https://meet.google.com/abc'
            }
          ]
        }
      })
    }
    if (path === '/events/create') return json({ data: { event: { id: 'new1', accountId: body.accountId, calendarId: body.calendarId, title: body.title, start: body.start, timeZone: body.timeZone, duration: body.duration, showWithoutTime: body.showWithoutTime } } })
    if (path === '/events/update') return json({ id: body.id, accountId: body.accountId, calendarId: body.calendarId, title: body.title ?? 'Standup', start: body.start ?? '2026-12-02T09:00:00', timeZone: body.timeZone ?? 'Europe/Brussels', duration: body.duration ?? 'PT30M' })
    if (path === '/events/delete') return new Response(null, { status: 204, headers })
    if (path === '/tasks/list') return json({ data: { tasks: morgen.tasks, labelDefs: [], spaces: [] } })
    if (path === '/tasks/create') {
      morgen.tasks.push({ id: 'k2', progress: 'needs-action', ...body })
      return json({ data: { id: 'k2' } })
    }
    if (path === '/tasks') return json({ data: { task: morgen.tasks.find((t) => t.id === u.searchParams.get('id')) ?? null } })
    if (path === '/tasks/close' || path === '/tasks/reopen' || path === '/tasks/update' || path === '/tasks/delete') {
      const t = morgen.tasks.find((x) => x.id === body.id)
      if (path === '/tasks/close') t.progress = 'completed'
      if (path === '/tasks/reopen') t.progress = 'needs-action'
      if (path === '/tasks/update') Object.assign(t, body)
      if (path === '/tasks/delete') t.deleted = true
      return new Response(null, { status: 204, headers })
    }
    return json({ message: 'no route ' + path, status: 404 }, 404)
  }
}

function fakeOrca({ keychain = true, storage: shared, secrets: sharedSecrets } = {}) {
  const handlers = {}
  const storage = shared ?? new Map()
  const secrets = sharedSecrets ?? new Map()
  const posts = []
  /** How often the key was read from the keychain or storage. */
  const reads = { count: 0 }
  const orca = {
    host: { call: async (name) => (name === 'secrets.protection' ? { status: keychain ? 'os-keyring' : 'unavailable' } : null) },
    panels: { handle: (name, fn) => ((handlers[name] = fn), { dispose() {} }), post: (event, payload) => posts.push({ event, payload }) },
    storage: {
      get: async (k) => (k === 'morgen.key' && reads.count++, storage.has(k) ? structuredClone(storage.get(k)) : null),
      set: async (k, v) => void storage.set(k, structuredClone(v)),
      delete: async (k) => void storage.delete(k)
    },
    secrets: { get: async (k) => (reads.count++, secrets.get(k) ?? null), set: async (k, v) => void secrets.set(k, v), delete: async (k) => void secrets.delete(k) },
    log: () => {}
  }
  activate(orca)
  const ask = (name, input) => handlers[name](input ?? {}, { panel: { id: 'p' }, signal: new AbortController().signal })
  return { ask, storage, secrets, posts, reads }
}

const week = { week: '2026-11-30', from: '2026-11-29T23:00:00Z', to: '2026-12-06T23:00:00Z' }

async function connected(options) {
  const o = fakeOrca(options)
  await o.ask('auth.connect', { key: 'good' })
  calls.length = 0
  return o
}

beforeEach(fakeMorgen)

test('connect checks the key, keeps it in the keychain, and a bad key is refused', async () => {
  const o = fakeOrca()
  await assert.rejects(o.ask('auth.connect', { key: 'bad' }), (e) => e.code === 'not_permitted')
  assert.equal(o.secrets.size, 0)
  const status = await o.ask('auth.connect', { key: '  "ApiKey good" ' })
  assert.deepEqual(status, { connected: true, storedIn: 'keychain' })
  assert.equal(o.secrets.get('morgen.key'), 'good')
  assert.equal(calls[1].auth, 'ApiKey good')
  assert.deepEqual(o.posts.at(-1), { event: 'auth.changed', payload: status })
})

test('without a keychain the key goes to storage; disconnect forgets everything', async () => {
  const o = await connected({ keychain: false })
  assert.equal(o.storage.get('morgen.key'), 'good')
  await o.ask('events.week', { ...week, accounts: [A1] })
  // Weeks are written a moment after a change, and at once when the worker stops.
  await deactivate()
  assert.ok(o.storage.get('morgen.weeks')?.length)
  const status = await o.ask('auth.disconnect')
  assert.deepEqual(status, { connected: false, storedIn: null })
  assert.equal(o.storage.has('morgen.key'), false)
  assert.equal(o.storage.get('morgen.weeks')?.length ?? 0, 0)
})

test('calendars: names and colours from Morgen overrides, hidden = Morgen hidden ones at first', async () => {
  const o = await connected()
  const data = await o.ask('cals.load')
  assert.equal(calls.length, 0, 'the copy from connect answers')
  const main = data.calendars.find((c) => c.id === C1)
  assert.equal(main.color, '#3d5af5')
  assert.equal(main.accountEmail, 'sam@acme.com')
  assert.equal(main.writable, true)
  assert.deepEqual(data.hidden, ['hol'])
  assert.equal(data.calendars.find((c) => c.id === 'hol').writable, false)
  await o.ask('cals.hide', { hidden: [C2] })
  const again = await o.ask('cals.load', { fresh: true })
  assert.deepEqual(again.hidden, [C2])
})

test('a week costs one list per account, then answers from the copy for 5 min', async () => {
  const o = await connected()
  const first = await o.ask('events.week', { ...week, accounts: [A1, A2] })
  assert.equal(calls.filter((c) => c.path === '/events/list').length, 2)
  const a1 = calls.find((c) => c.query.accountId === A1)
  assert.deepEqual(a1.query.calendarIds.split(','), [C1, 'hol'], 'all calendars of the account, hidden ones too')
  assert.equal(a1.query.start, week.from)
  assert.equal(first.events.length, 2)
  const ev = first.events[0]
  assert.equal(ev.description, 'Hello team\n\nx (https://x.com)')
  assert.equal(ev.meet, 'https://meet.google.com/abc')
  assert.deepEqual(ev.participants.map((p) => [p.key, p.self, p.organizer]), [['abc', true, true], ['def', false, false]])
  assert.equal(first.remaining, 290)
  calls.length = 0
  await o.ask('events.week', { ...week, accounts: [A1, A2] })
  assert.equal(calls.length, 0)
  await o.ask('events.week', { ...week, accounts: [A1], fresh: true })
  assert.equal(calls.length, 1)
})

test('one account failing keeps the others and says why', async () => {
  const o = await connected()
  morgen.fail.a2 = true
  const data = await o.ask('events.week', { ...week, accounts: [A1, A2] })
  assert.equal(data.events.length, 1)
  assert.match(data.errors[A2], /500: boom/)
})

test('a refused key mid-way tells the panels to show Connect', async () => {
  const o = await connected()
  morgen.key = 'revoked'
  await assert.rejects(o.ask('events.week', { ...week, accounts: [A1] }), (e) => e.code === 'not_permitted')
  assert.deepEqual(o.posts.at(-1), { event: 'auth.changed', payload: { connected: false, storedIn: null } })
})

test('low budget: an old week keeps its copy instead of spending 10 points', async () => {
  const o = await connected()
  morgen.remaining = 20
  await o.ask('events.week', { ...week, accounts: [A1] })
  const realNow = Date.now
  Date.now = () => realNow() + 6 * 60_000
  try {
    calls.length = 0
    await o.ask('events.week', { ...week, accounts: [A1] })
    assert.equal(calls.length, 0)
    await o.ask('events.week', { ...week, accounts: [A1], fresh: true })
    assert.equal(calls.length, 1, 'fresh still asks')
  } finally {
    Date.now = realNow
  }
})

test('create sends participants by email and a video room; the copy gets the event', async () => {
  const o = await connected()
  await o.ask('events.week', { ...week, accounts: [A1] })
  const { event } = await o.ask('event.create', {
    accountId: A1,
    calendarId: C1,
    title: ' Plan ',
    start: '2026-12-03T14:00:00',
    timeZone: 'Europe/Brussels',
    duration: 'PT1H',
    allDay: false,
    invite: ['Robin@Acme.com', 'nope', 'robin@acme.com'],
    videoCall: true,
    location: 'Room 1'
  })
  const sent = calls.find((c) => c.path === '/events/create').body
  assert.equal(sent.title, 'Plan')
  assert.deepEqual(Object.keys(sent.participants), ['robin@acme.com'])
  assert.equal(sent['morgen.so:requestVirtualRoom'], 'default')
  assert.deepEqual(sent.locations, { 1: { '@type': 'Location', name: 'Room 1' } })
  assert.equal(event.id, 'new1')
  calls.length = 0
  const data = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(calls.length, 0)
  assert.ok(data.events.some((e) => e.id === 'new1'))
})

test('update sends the four timing fields together, and a series mode only for an occurrence', async () => {
  const o = await connected()
  const ref = { id: 'e-acc1', accountId: A1, calendarId: C1 }
  await o.ask('event.update', { ref, patch: { start: '2026-12-02T10:00:00', duration: 'PT45M', timeZone: 'Europe/Brussels', allDay: false }, mode: 'all' })
  const up = calls.find((c) => c.path === '/events/update')
  assert.deepEqual(up.query, {}, 'not recurring: no seriesUpdateMode')
  assert.deepEqual(
    [up.body.start, up.body.duration, up.body.timeZone, up.body.showWithoutTime],
    ['2026-12-02T10:00:00', 'PT45M', 'Europe/Brussels', false]
  )
  calls.length = 0
  const answer = await o.ask('event.update', { ref: { ...ref, masterEventId: 'm1' }, patch: { title: 'X' }, mode: 'all' })
  assert.equal(calls[0].query.seriesUpdateMode, 'all')
  assert.equal(answer.reload, true)
  await assert.rejects(o.ask('event.update', { ref, patch: { start: '2026-12-02T10:00:00' } }), (e) => e.code === 'invalid_params')
})

test('updateBody: invite by email, remove by key, all-day drops the zone', () => {
  const body = updateBody(
    { id: 'e', accountId: 'a', calendarId: 'c' },
    { invite: ['x@y.com'], uninvite: ['b64key'], start: '2026-12-02T00:00:00', duration: 'P1D', allDay: true, timeZone: 'Europe/Brussels', location: '', locationKey: 'loc9' }
  )
  assert.deepEqual(Object.keys(body.participants), ['x@y.com', 'b64key'])
  assert.equal(body.participants.b64key, null)
  assert.equal(body.timeZone, null)
  assert.equal(body.showWithoutTime, true)
  assert.equal(body.locations, null)
  const moved = updateBody({ id: 'e', accountId: 'a', calendarId: 'c' }, { location: 'Room 2', locationKey: 'loc9' })
  assert.deepEqual(moved.locations, { loc9: { '@type': 'Location', name: 'Room 2' } })
})

test('createBody refuses an empty title; all-day has no zone', () => {
  assert.throws(() => createBody({ accountId: 'a', calendarId: 'c', title: '  ', start: 'x', duration: 'P1D', allDay: true, timeZone: null }))
  const b = createBody({ accountId: 'a', calendarId: 'c', title: 'Off', start: '2026-12-24T00:00:00', duration: 'P2D', allDay: true, timeZone: 'Europe/Brussels' })
  assert.equal(b.timeZone, null)
  assert.equal(b.showWithoutTime, true)
})

test('delete leaves the copy', async () => {
  const o = await connected()
  await o.ask('events.week', { ...week, accounts: [A1] })
  await o.ask('event.delete', { ref: { id: 'e-acc1', accountId: A1, calendarId: C1 } })
  calls.length = 0
  const data = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(data.events.length, 0)
  assert.equal(calls.length, 0)
})

test('tasks: list, create (read back), close, reopen, update, delete', async () => {
  const o = await connected()
  const list = await o.ask('tasks.load')
  assert.equal(list.tasks.length, 1)
  assert.equal(calls[0].query.limit, '100', 'Morgen defaults to 1 task')
  const { task } = await o.ask('task.create', { title: 'Call Robin', due: '2026-12-03T23:59:59' })
  assert.equal(task.id, 'k2')
  assert.equal(task.due, '2026-12-03T23:59:59')
  const closed = await o.ask('task.close', { id: 'k2' })
  assert.equal(closed.task.progress, 'completed')
  const open = await o.ask('task.reopen', { id: 'k2' })
  assert.equal(open.task.progress, 'needs-action')
  const changed = await o.ask('task.update', { id: 'k2', patch: { title: 'Call Robin back', priority: 1, due: '2026-12-04T09:00:00', timeZone: 'Europe/Brussels' } })
  assert.equal(changed.task.title, 'Call Robin back')
  assert.equal(calls.find((c) => c.path === '/tasks/update').body.timeZone, 'Europe/Brussels')
  await o.ask('task.update', { id: 'k2', patch: { description: 'x' } })
  assert.equal('descriptionContentType' in calls.filter((c) => c.path === '/tasks/update').at(-1).body, false, 'Morgen refuses it on tasks')
  await o.ask('task.delete', { id: 'k2' })
  await assert.rejects(o.ask('task.reopen', { id: 'k2' }), (e) => e.code === 'conflict')
})

test('busy: reads a colleague through the account of the same domain; a hidden calendar is explained', async () => {
  const o = await connected()
  const data = await o.ask('busy.get', { email: 'Robin@acme.com', from: week.from, to: week.to })
  assert.equal(calls[0].query.accountId, A1)
  assert.equal(calls[0].query.calendarIds, personCalendarId(A1, 'robin@acme.com'))
  assert.equal(data.blocks[0].title, 'Robin busy')
  calls.length = 0
  await o.ask('busy.get', { email: 'robin@acme.com', from: week.from, to: week.to })
  assert.equal(calls.length, 0, 'kept 5 min')
  await assert.rejects(o.ask('busy.get', { email: 'nobody@acme.com', from: week.from, to: week.to }), /Cannot see nobody@acme.com's calendar from sam@acme.com/)
  await assert.rejects(o.ask('busy.get', { email: 'not an email', from: week.from, to: week.to }), (e) => e.code === 'invalid_params')
})

test('people are kept, cleaned, at most 8', async () => {
  const o = await connected()
  const saved = await o.ask('people.save', { people: ['A@b.com', 'a@b.com', 'junk', ...Array.from({ length: 10 }, (_, i) => `p${i}@x.com`)] })
  assert.equal(saved.people.length, 8)
  assert.equal(saved.people[0], 'a@b.com')
  assert.deepEqual((await o.ask('people.load')).people, saved.people)
})

test('rate limit and plan errors read well', async () => {
  const o = await connected()
  morgen.fail['/tasks/list'] = { status: 403, message: 'Missing entitlements' }
  await assert.rejects(o.ask('tasks.load', { fresh: true }), /plan does not include API access/)
  morgen.fail['/tasks/list'] = { status: 429, message: 'Too many' }
  await assert.rejects(o.ask('tasks.load', { fresh: true }), (e) => e.code === 'rate_limited')
})

test('after a 429 nothing goes to Morgen until the window ends', async () => {
  const o = await connected()
  morgen.fail['/tasks/list'] = { status: 429, message: 'Too many' }
  await assert.rejects(o.ask('tasks.load', { fresh: true }), /New reads in 10 min/)
  delete morgen.fail['/tasks/list']
  calls.length = 0
  await assert.rejects(o.ask('tasks.load', { fresh: true }), (e) => e.code === 'rate_limited')
  assert.match((await o.ask('events.week', { ...week, accounts: [A1], fresh: true })).errors[A1], /New reads in 10 min/)
  assert.equal(calls.length, 0, 'refused here, not by Morgen')
  const realNow = Date.now
  Date.now = () => realNow() + 10 * 60_000 + 1000
  try {
    assert.equal((await o.ask('tasks.load', { fresh: true })).tasks.length, 1)
    assert.equal(calls.length, 1, 'the window has ended')
  } finally {
    Date.now = realNow
  }
})

test('an odd Retry-After pauses one window at most; a new key is tried with its own budget', async () => {
  const o = await connected()
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 429, headers: { 'Retry-After': String(Date.now()) } })
  try {
    await assert.rejects(o.ask('tasks.load', { fresh: true }), /New reads in 15 min/)
  } finally {
    globalThis.fetch = realFetch
  }
  calls.length = 0
  await o.ask('auth.connect', { key: 'good' })
  assert.equal(calls[0]?.path, '/calendars/list', 'the key is asked to Morgen, not refused here')
  assert.equal((await o.ask('tasks.load', { fresh: true })).tasks.length, 1, 'and the pause is over')
})

test('weeks read side by side share one calendar read', async () => {
  const o = await connected()
  const realNow = Date.now
  Date.now = () => realNow() + 7 * 60 * 60_000
  try {
    calls.length = 0
    await o.ask('events.week', { ...week, accounts: [A1, A2], fresh: true })
    assert.equal(calls.filter((c) => c.path === '/calendars/list').length, 1)
  } finally {
    Date.now = realNow
  }
})

test('a used-up window shows once with the minutes left, and goes when it ends', async () => {
  const o = await connected()
  await o.ask('events.week', { ...week, accounts: [A1, A2] })
  const realNow = Date.now
  let ahead = 6 * 60_000
  Date.now = () => realNow() + ahead
  try {
    morgen.fail['/events/list'] = { status: 429, message: 'Too many' }
    await o.ask('events.week', { ...week, accounts: [A1, A2] })
    await new Promise((r) => setTimeout(r, 20))
    let data = await o.ask('events.week', { ...week, accounts: [A1, A2] })
    assert.equal(data.events.length, 2, 'the copies still show')
    assert.match(data.errors[A1], /New reads in 10 min/)
    assert.equal(data.errors[A1], data.errors[A2], 'the same words for every account (the panel shows one line)')
    ahead += 4 * 60_000
    data = await o.ask('events.week', { ...week, accounts: [A1, A2] })
    assert.match(data.errors[A1], /New reads in 6 min/)
    delete morgen.fail['/events/list']
    ahead += 7 * 60_000
    calls.length = 0
    data = await o.ask('events.week', { ...week, accounts: [A1, A2] })
    assert.deepEqual(data.errors, {}, 'the window has ended')
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.filter((c) => c.path === '/events/list').length, 2, 'read behind again')
  } finally {
    Date.now = realNow
    delete morgen.fail['/events/list']
  }
})

test('under 150 points the copies get older before a read behind them', async () => {
  const o = await connected()
  morgen.remaining = 120
  await o.ask('events.week', { ...week, accounts: [A1] })
  await o.ask('tasks.load')
  const realNow = Date.now
  let ahead = 6 * 60_000
  Date.now = () => realNow() + ahead
  try {
    calls.length = 0
    await o.ask('events.week', { ...week, accounts: [A1] })
    await o.ask('tasks.load')
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.length, 1, 'only the tasks (6 min is over 3 x 1 min)')
    assert.equal(calls[0].path, '/tasks/list')
    ahead = 16 * 60_000
    // A new window: Morgen's answer brought the reset 10 min after it.
    morgen.remaining = 120
    calls.length = 0
    await o.ask('events.week', { ...week, accounts: [A1] })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.filter((c) => c.path === '/events/list').length, 1, '16 min is over 3 x 5 min')
  } finally {
    Date.now = realNow
  }
})

test('helpers: personCalendarId matches Morgen ids, htmlToText, cleanKey, toCals', () => {
  // Morgen's id shape: base64url of ["accountId","address"], no padding.
  assert.equal(personCalendarId('0123456789abcdef01234567', 'x@y.com'), Buffer.from('["0123456789abcdef01234567","x@y.com"]').toString('base64url'))
  assert.equal(htmlToText('a<br>b &amp; c<ul><li>one</li></ul>'), 'a\nb & c• one')
  assert.equal(cleanKey('MORGEN_API_KEY=abc='), 'abc=')
  assert.equal(cleanKey('"abc=",'), 'abc=')
  const cals = toCals([{ id: 'x', accountId: 'a', baseId: 'opaque', name: 'Calendario', myRights: { mayWriteAll: true } }])
  assert.equal(cals[0].accountEmail, null)
  assert.equal(cals[0].visibleInMorgen, true)
})

test('a week read before a change and answered after it keeps the change', async () => {
  const o = await connected()
  let release
  const gate = new Promise((r) => (release = r))
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/events/list')) await gate
    return real(url, init)
  }
  const reading = o.ask('events.week', { ...week, accounts: [A1], fresh: true })
  await new Promise((r) => setTimeout(r, 5))
  await o.ask('event.create', { accountId: A1, calendarId: C1, title: 'Made meanwhile', start: '2026-12-03T14:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', allDay: false })
  release()
  const data = await reading
  assert.ok(data.events.some((e) => e.title === 'Made meanwhile'), 'the answer has it')
  globalThis.fetch = real
  calls.length = 0
  const again = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.ok(again.events.some((e) => e.title === 'Made meanwhile'), 'and so does the kept week')
  assert.equal(calls.length, 0)
})

test('a task list read before a tick keeps the tick', async () => {
  const o = await connected()
  await o.ask('tasks.load')
  let release
  const gate = new Promise((r) => (release = r))
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/tasks/list')) await gate
    return real(url, init)
  }
  const reading = o.ask('tasks.load', { fresh: true })
  await new Promise((r) => setTimeout(r, 5))
  const snapshot = structuredClone(morgen.tasks)
  await o.ask('task.close', { id: 'k1' })
  // Morgen answers the list as it was before the close.
  morgen.tasks = snapshot
  release()
  const data = await reading
  globalThis.fetch = real
  assert.equal(data.tasks.some((t) => t.id === 'k1'), false)
})

test('ticking a task ticks its planned sessions in the kept weeks', async () => {
  const o = await connected()
  const raw = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/events/list'))
      return new Response(JSON.stringify({ data: { events: [{ id: 's1', accountId: A1, calendarId: C1, title: 'Write plugin', start: '2026-12-02T14:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', 'morgen.so:metadata': { taskId: 'k1', progress: 'needs-action' } }] } }), { status: 200, headers: { 'RateLimit-Remaining': '250' } })
    return raw(url, init)
  }
  await o.ask('events.week', { ...week, accounts: [A1] })
  globalThis.fetch = raw
  await o.ask('task.close', { id: 'k1' })
  let data = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(data.events[0].progress, 'completed')
  await o.ask('task.reopen', { id: 'k1' })
  data = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(data.events[0].progress, 'needs-action')
})

test('low budget: availability pauses even when asked fresh', async () => {
  const o = await connected()
  await o.ask('busy.get', { email: 'robin@acme.com', from: week.from, to: week.to })
  morgen.remaining = 20
  await o.ask('tasks.load')
  calls.length = 0
  const kept = await o.ask('busy.get', { email: 'robin@acme.com', from: week.from, to: week.to, fresh: true })
  assert.equal(kept.blocks.length, 1)
  await assert.rejects(o.ask('busy.get', { email: 'pat@acme.com', from: week.from, to: week.to }), (e) => e.code === 'rate_limited')
  assert.equal(calls.length, 0)
})

test('deleting an event already gone counts as done', async () => {
  const o = await connected()
  morgen.fail['/events/delete'] = { status: 404, message: 'Cancelled events cannot be retrieved' }
  assert.deepEqual(await o.ask('event.delete', { ref: { id: 'x', accountId: A1, calendarId: C1 } }), { ok: true })
  morgen.fail['/events/delete'] = { status: 500, message: 'down' }
  await assert.rejects(o.ask('event.delete', { ref: { id: 'x', accountId: A1, calendarId: C1 } }))
})

test('a cut or HTML description is locked; big events list the first 60 people, you first', async () => {
  const o = await connected()
  const data = await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(data.events[0].descriptionLocked, true, 'HTML')
  const { toEvent } = await import('../src/worker.ts')
  const people = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, { email: `p${i}@x.com` }]))
  people.me = { email: 'sam@acme.com', accountOwner: true, participationStatus: 'declined' }
  const big = toEvent({ id: 'b', accountId: A1, calendarId: C1, start: '2026-12-02T10:00:00', description: 'x'.repeat(5000), participants: people })
  assert.equal(big.descriptionLocked, true)
  assert.equal(big.description.length, 4000)
  assert.equal(big.participants.length, 60)
  assert.equal(big.moreEmails.length, 21)
  assert.equal(big.moreEmails.includes('p79@x.com'), true)
  assert.equal(big.participants[0].self, true)
  assert.equal(toEvent({ id: 'p', accountId: A1, calendarId: C1, start: '2026-12-02T10:00:00', description: 'plain' }).descriptionLocked, false)
  assert.equal(htmlToText('a&#x27;b &#39;c &#x1F600;'), "a'b 'c 😀")
})

test('availability: a refused calendar is not asked again for 30 min; under 150 points it pauses but weeks still load', async () => {
  const o = await connected()
  await assert.rejects(o.ask('busy.get', { email: 'nobody@acme.com', from: week.from, to: week.to }), /Cannot see/)
  calls.length = 0
  await assert.rejects(o.ask('busy.get', { email: 'nobody@acme.com', from: week.from, to: week.to, fresh: true }), /Cannot see/)
  assert.equal(calls.length, 0)
  morgen.remaining = 120
  await o.ask('tasks.load')
  calls.length = 0
  await assert.rejects(o.ask('busy.get', { email: 'pat@acme.com', from: week.from, to: week.to }), (e) => e.code === 'rate_limited')
  assert.equal(calls.length, 0)
  await o.ask('events.week', { ...week, accounts: [A1] })
  assert.equal(calls.length, 1, 'the calendar itself still reads')
})

test('RSVP sends the whole participant with its roles; a repeat becomes a recurrence rule', async () => {
  const o = await connected()
  const ref = { id: 'e-acc1', accountId: A1, calendarId: C1 }
  await o.ask('event.rsvp', { ref, self: { key: 'abc', email: 'sam@acme.com', organizer: false, self: true, status: 'needs-action', name: '' }, status: 'tentative' })
  const up = calls.find((c) => c.path === '/events/update')
  assert.deepEqual(up.body.participants, { abc: { '@type': 'Participant', email: 'sam@acme.com', roles: { attendee: true }, participationStatus: 'tentative' } })
  assert.deepEqual(up.query, {})
  calls.length = 0
  await o.ask('event.rsvp', { ref, self: { key: 'abc', email: 'sam@acme.com', organizer: false, roles: { attendee: true, optional: true } }, status: 'accepted' })
  assert.deepEqual(calls.find((c) => c.path === '/events/update').body.participants.abc.roles, { attendee: true, optional: true }, 'an optional guest stays optional')
  await assert.rejects(o.ask('event.rsvp', { ref, self: { key: 'abc', email: 'x' }, status: 'maybe' }), (e) => e.code === 'invalid_params')
  const b = createBody({ accountId: 'a', calendarId: 'c', title: 'Gym', start: '2026-12-02T07:00:00', duration: 'PT1H', allDay: false, timeZone: 'Europe/Brussels', repeat: 'weekly', free: true })
  assert.deepEqual(b.recurrenceRules, [{ '@type': 'RecurrenceRule', frequency: 'weekly', interval: 1, byDay: [{ '@type': 'NDay', day: 'we' }] }])
  assert.equal(b.freeBusyStatus, 'free')
  assert.deepEqual(repeatRule('weekdays', '2026-12-02T07:00:00').byDay.map((d) => d.day), ['mo', 'tu', 'we', 'th', 'fr'])
  assert.equal(repeatRule('', 'x'), null)
  assert.equal(updateBody({ id: 'e', accountId: 'a', calendarId: 'c' }, { free: false }).freeBusyStatus, 'busy')
})

test('an old week answers from the copy at once and is read again behind it', async () => {
  const o = await connected()
  await o.ask('events.week', { ...week, accounts: [A1] })
  const realNow = Date.now
  Date.now = () => realNow() + 6 * 60_000
  try {
    calls.length = 0
    const posts = o.posts.length
    const data = await o.ask('events.week', { ...week, accounts: [A1] })
    assert.equal(data.events.length, 1, 'the copy')
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.filter((c) => c.path === '/events/list').length, 1, 'read behind')
    assert.deepEqual(o.posts.slice(posts).map((p) => p.event), ['weeks.updated'])
  } finally {
    Date.now = realNow
  }
})

test('tasks are kept across starts and answer at once', async () => {
  const first = await connected()
  await first.ask('tasks.load')
  const again = fakeOrca({ storage: first.storage, secrets: first.secrets })
  calls.length = 0
  const data = await again.ask('tasks.load')
  assert.equal(data.tasks.length, 1)
  assert.equal(calls.filter((c) => c.path === '/tasks/list').length, 0, 'no wait on Morgen')
})

test('a failed background read shows with the copy; a new series is read again', async () => {
  const o = await connected()
  await o.ask('events.week', { ...week, accounts: [A1] })
  const realNow = Date.now
  Date.now = () => realNow() + 6 * 60_000
  try {
    morgen.fail['/events/list'] = { status: 500, message: 'down' }
    await o.ask('events.week', { ...week, accounts: [A1] })
    await new Promise((r) => setTimeout(r, 20))
    const data = await o.ask('events.week', { ...week, accounts: [A1] })
    assert.equal(data.events.length, 1, 'the copy still shows')
    assert.match(data.errors[A1], /500: down/)
    delete morgen.fail['/events/list']
    await o.ask('events.week', { ...week, accounts: [A1], fresh: true })
    const after = await o.ask('events.week', { ...week, accounts: [A1] })
    assert.deepEqual(after.errors, {}, 'a successful read clears it')
  } finally {
    Date.now = realNow
    delete morgen.fail['/events/list']
  }
  await o.ask('events.week', { ...week, accounts: [A1], fresh: true })
  await o.ask('event.create', { accountId: A1, calendarId: C1, title: 'Gym', start: '2026-12-02T07:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', allDay: false, repeat: 'weekly' })
  calls.length = 0
  await o.ask('events.week', { ...week, accounts: [A1] })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(calls.filter((c) => c.path === '/events/list').length, 1, 'the series week is read again')
})

test('task.plan makes the task, then an event in the chosen calendar that carries its id', async () => {
  const o = await connected()
  await o.ask('tasks.load')
  const answer = await o.ask('task.plan', {
    task: { title: 'Invoice', due: '2026-12-04T23:59:59', estimatedDuration: 'PT1H', priority: 1 },
    event: { accountId: A2, calendarId: C2, start: '2026-12-04T19:15:00', timeZone: 'Europe/Brussels', duration: 'PT1H', allDay: false }
  })
  const made = calls.find((c) => c.path === '/tasks/create').body
  assert.deepEqual([made.title, made.estimatedDuration, made.priority], ['Invoice', 'PT1H', 1])
  const ev = calls.find((c) => c.path === '/events/create').body
  assert.equal(ev.calendarId, C2)
  assert.equal(ev.title, 'Invoice')
  assert.deepEqual(ev['morgen.so:metadata'], { taskId: 'k2' })
  assert.equal(answer.task.scheduled, true)
  assert.equal(answer.event.calendarId, C2)
  morgen.fail['/events/create'] = { status: 500, message: 'down' }
  const half = await o.ask('task.plan', { task: { title: 'Half' }, event: { accountId: A1, calendarId: C1, start: '2026-12-04T10:00:00', timeZone: 'Europe/Brussels', duration: 'PT30M', allDay: false } })
  assert.equal(half.event, null)
  assert.match(half.error, /task is made, but not put in the calendar/)
})

test('ticking a planned task ticks its session too (Morgen leaves it open)', async () => {
  const o = await connected()
  const session = { id: 's1', accountId: A1, calendarId: C1 }
  await o.ask('task.close', { id: 'k1', session })
  const up = calls.find((c) => c.path === '/events/update')
  assert.deepEqual(up.body, { accountId: A1, calendarId: C1, id: 's1', 'morgen.so:metadata': { progress: 'completed' } })
  calls.length = 0
  await o.ask('task.reopen', { id: 'k1', session })
  assert.deepEqual(calls.find((c) => c.path === '/events/update').body['morgen.so:metadata'], { progress: 'needs-action' })
  calls.length = 0
  morgen.fail['/events/update'] = { status: 500, message: 'down' }
  const closed = await o.ask('task.close', { id: 'k1', session })
  assert.equal(closed.task.progress, 'completed', 'a session that fails does not undo the task')
})

test('the key is read once and kept in memory; a 401 forgets it, disconnect clears it', async () => {
  const o = await connected()
  o.reads.count = 0
  await o.ask('events.week', { ...week, accounts: [A1] })
  await o.ask('tasks.load')
  await o.ask('events.week', { ...week, accounts: [A2], fresh: true })
  assert.equal(o.reads.count, 0, 'no keychain read per Morgen call')
  // Morgen stops taking the key: the panels show Connect and the kept key is dropped.
  morgen.key = 'other'
  await assert.rejects(o.ask('events.week', { ...week, accounts: [A1], fresh: true }), (e) => e.code === 'not_permitted')
  assert.deepEqual(o.posts.at(-1), { event: 'auth.changed', payload: { connected: false, storedIn: null } })
  // The next call reads the store again (here another key was put there).
  o.secrets.set('morgen.key', 'other')
  calls.length = 0
  await o.ask('events.week', { ...week, accounts: [A1], fresh: true })
  assert.equal(calls[0].auth, 'ApiKey other')
  assert.equal(o.reads.count, 1)
  await o.ask('auth.disconnect')
  await assert.rejects(o.ask('tasks.load', { fresh: true }), (e) => e.code === 'not_permitted' && /Not connected/.test(e.message))
})

test('events.week: the copy the panel shows answers {same: true}; a change sends it again', async () => {
  const o = await connected()
  const first = await o.ask('events.week', { ...week, accounts: [A1, A2] })
  assert.equal(typeof first.stamp, 'string')
  calls.length = 0
  const same = await o.ask('events.week', { ...week, accounts: [A1, A2], have: first.stamp })
  assert.deepEqual(same, { week: week.week, same: true, remaining: 290 })
  assert.equal(calls.length, 0)
  // Other accounts: another copy.
  const one = await o.ask('events.week', { ...week, accounts: [A1], have: first.stamp })
  assert.equal(one.same, undefined)
  assert.equal(one.events.length, 1)
  await o.ask('event.create', { accountId: A1, calendarId: C1, title: 'New one', start: '2026-12-03T14:00:00', timeZone: 'Europe/Brussels', duration: 'PT1H', allDay: false })
  const changed = await o.ask('events.week', { ...week, accounts: [A1, A2], have: first.stamp })
  assert.equal(changed.same, undefined)
  assert.ok(changed.events.some((e) => e.title === 'New one'))
  assert.notEqual(changed.stamp, first.stamp)
  // An account that failed is never "the same": the panel must see why.
  morgen.fail.a2 = true
  const failed = await o.ask('events.week', { ...week, accounts: [A1, A2], fresh: true })
  const again = await o.ask('events.week', { ...week, accounts: [A1, A2], fresh: true, have: failed.stamp })
  assert.equal(again.same, undefined)
  assert.match(again.errors[A2], /500: boom/)
})

test('panel.boot: auth, people, calendars, the weeks asked and tasks in one call', async () => {
  const off = fakeOrca()
  assert.deepEqual(await off.ask('panel.boot', { weeks: [week] }), { auth: { connected: false, storedIn: null }, people: [], cals: null, weeks: [], tasks: null })
  const o = await connected()
  await o.ask('people.save', { people: ['robin@acme.com'] })
  const boot = await o.ask('panel.boot', { weeks: [{ week: week.week, from: week.from, to: week.to }] })
  assert.deepEqual(boot.auth, { connected: true, storedIn: 'keychain' })
  assert.deepEqual(boot.people, ['robin@acme.com'])
  assert.deepEqual(boot.cals.hidden, ['hol'])
  assert.equal(boot.cals.remind[C1], true)
  assert.equal(boot.weeks.length, 1)
  assert.equal(boot.weeks[0].week, week.week)
  assert.equal(boot.weeks[0].events.length, 2, 'both shown accounts')
  assert.equal(boot.tasks.tasks[0].id, 'k1')
  // Calendars came with connect: one list per account and one for the tasks.
  assert.deepEqual(calls.map((c) => c.path).sort(), ['/events/list', '/events/list', '/tasks/list'])
  // The same as asking one by one.
  const alone = await o.ask('events.week', { ...week, accounts: [A1, A2] })
  assert.equal(alone.stamp, boot.weeks[0].stamp)
})

test('at most 12 weeks are kept in memory: the one not asked for longest goes first', async () => {
  const o = await connected()
  const far = (i) => {
    const monday = new Date(Date.UTC(2027, 2, 1 + 7 * i))
    const next = new Date(monday.getTime() + 7 * 86_400_000)
    return { week: monday.toISOString().slice(0, 10), from: monday.toISOString().slice(0, 19) + 'Z', to: next.toISOString().slice(0, 19) + 'Z', accounts: [A1] }
  }
  for (let i = 0; i < 12; i++) await o.ask('events.week', far(i))
  // Week 0 is asked again: now week 1 is the oldest used.
  await o.ask('events.week', far(0))
  await o.ask('events.week', far(12))
  calls.length = 0
  await o.ask('events.week', far(0))
  await o.ask('events.week', far(12))
  assert.equal(calls.length, 0, 'still kept')
  await o.ask('events.week', far(1))
  assert.equal(calls.length, 1, 'dropped, read again')
})

test('no key found is not kept: a key put in the store later is used', async () => {
  const o = fakeOrca()
  await assert.rejects(o.ask('tasks.load'), (e) => e.code === 'not_permitted')
  // The keychain was not ready at the first read; now it has the key.
  o.secrets.set('morgen.key', 'good')
  const data = await o.ask('tasks.load')
  assert.equal(data.tasks[0].id, 'k1')
})
