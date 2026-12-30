// Stand-in for Orca's frame shell and the plugin worker, for dev/check.mjs only (never shipped:
// the manifest's panel entry is panel/index.html). `#connect` starts with no key.
// The data is invented (the repo is public): Acme, Robin Vale, Pat Smith.
const root = document.documentElement
const dark = !location.hash.includes('light')
root.classList.add(dark ? 'dark' : 'light')
const theme = dark
  ? { '--orca-background': '#1a1d21', '--orca-foreground': '#e8e8e8', '--orca-muted': '#222529', '--orca-muted-foreground': '#9a9b9d', '--orca-border': '#35373b', '--orca-accent': '#27292d', '--orca-primary': '#4772fa', '--orca-primary-foreground': '#ffffff', '--orca-popover': '#222529', '--orca-destructive': '#e5484d' }
  : { '--orca-background': '#ffffff', '--orca-foreground': '#1d1d1f', '--orca-muted': '#f4f4f5', '--orca-muted-foreground': '#71717a', '--orca-border': '#e4e4e7', '--orca-accent': '#f4f4f5', '--orca-primary': '#4772fa', '--orca-primary-foreground': '#ffffff', '--orca-popover': '#ffffff', '--orca-destructive': '#e5484d' }
for (const [k, v] of Object.entries({ ...theme, '--orca-radius': '8px', '--orca-font-sans': 'Inter, -apple-system, system-ui, sans-serif' })) root.style.setProperty(k, v)

const pad = (n) => String(n).padStart(2, '0')
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const day = (n) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return key(d)
}
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const cals = [
  { id: 'c-work', accountId: 'a1', provider: 'google', name: 'sam@acme.com', color: '#3d5af5', accountEmail: 'sam@acme.com', writable: true, isDefault: true, visibleInMorgen: true, sortOrder: 0, defaultAlerts: ['-PT10M'], defaultAlertsAllDay: ['-P1D'] },
  { id: 'c-hol', accountId: 'a1', provider: 'google', name: 'Holidays', color: '#16a765', accountEmail: 'sam@acme.com', writable: false, isDefault: false, visibleInMorgen: true, sortOrder: 1, defaultAlerts: [], defaultAlertsAllDay: [] },
  { id: 'c-home', accountId: 'a2', provider: 'icloud', name: 'Home', color: '#f5833d', accountEmail: null, writable: true, isDefault: true, visibleInMorgen: true, sortOrder: 0, defaultAlerts: ['-PT10M'], defaultAlertsAllDay: ['-P1D'] },
  { id: 'c-side', accountId: 'a3', provider: 'google', name: 'side@gmail.com', color: '#d6409f', accountEmail: 'side@gmail.com', writable: true, isDefault: true, visibleInMorgen: true, sortOrder: 0, defaultAlerts: ['-PT10M'], defaultAlertsAllDay: ['-P1D'] }
]
let hidden = []
/** Reminder switches chosen in the panel; the rest follow shown + writable, as the worker does. */
const chosen = {}
const remindMap = () => Object.fromEntries(cals.map((c) => [c.id, c.id in chosen ? chosen[c.id] : c.writable && !hidden.includes(c.id)]))
let people = location.hash.includes('people') ? ['robin.vale@acme.com'] : []
let n = 0
const me = { key: 'me', email: 'sam@acme.com', name: 'Sam', status: 'accepted', organizer: true, self: true }
const p = (email, status = 'accepted') => ({ key: btoa(email), email, name: '', status, organizer: false, self: false })
const ev = (cal, title, d, start, duration, x = {}) => ({
  id: 'e' + ++n,
  accountId: cals.find((c) => c.id === cal).accountId,
  calendarId: cal,
  title,
  start: `${day(d)}T${start}:00`,
  timeZone: ZONE,
  duration,
  allDay: false,
  description: '',
  uid: null,
  location: '',
  locationKey: null,
  descriptionLocked: false,
  moreEmails: [],
  participants: [],
  meet: null,
  free: false,
  privacy: 'public',
  alerts: ['-PT10M'],
  masterEventId: null,
  recurrenceId: null,
  recurrenceIdTimeZone: null,
  taskId: null,
  progress: null,
  ...x
})
let events = [
  ev('c-work', 'Winter office week', -1, '00', 'P5D', { start: `${day(-1)}T00:00:00`, timeZone: null, allDay: true, free: true }),
  ev('c-hol', 'Saint Nicholas', 4, '00', 'P1D', { start: `${day(4)}T00:00:00`, timeZone: null, allDay: true }),
  ev('c-work', 'Breakfast', 0, '08:00', 'PT1H30M'),
  ev('c-work', 'Weekly engineering sync', 0, '11:00', 'PT1H30M', { participants: [me, p('robin.vale@acme.com'), p('pat.smith@acme.com', 'needs-action')], meet: 'https://meet.google.com/abc-defg-hij', masterEventId: 'm1', recurrenceId: `${day(0)}T11:00:00` }),
  ev('c-work', 'Design review', 0, '10:30', 'PT30M', { participants: [me, p('robin.vale@acme.com')] }),
  ev('c-home', 'Headshot', 0, '10:30', 'PT1H'),
  ev('c-side', 'Call with the accountant', 0, '16:30', 'PT45M'),
  ev('c-work', 'Write the plan', 0, '14:00', 'PT1H', { taskId: 'k3', progress: 'needs-action' }),
  // The same meeting in two of your calendars (same UID): shown once.
  ev('c-home', 'Team sync', 1, '16:00', 'PT1H', { uid: 'same-meeting@example.com' }),
  ev('c-side', 'Team sync', 1, '16:00', 'PT1H', { uid: 'same-meeting@example.com' }),
  ev('c-work', 'Quick check', 2, '09:00', 'PT10M'),
  // An invitation not answered yet: dashed.
  ev('c-work', 'Partner call', 1, '18:00', 'PT1H', { participants: [{ ...p('robin.vale@acme.com'), organizer: true }, { ...me, organizer: false, status: 'needs-action' }] }),
  ev('c-work', 'Coffee walk', 1, '08:00', 'PT1H', { participants: [me, p('robin.vale@acme.com', 'declined')] }),
  ev('c-work', '2027 strategy', 1, '09:15', 'PT1H45M'),
  ev('c-work', 'Lunch', 1, '12:30', 'PT30M', { free: true }),
  ev('c-side', 'Dentist', 2, '15:30', 'PT1H', { participants: [{ ...me, status: 'declined' }] }),
  ev('c-work', 'Content review', 2, '13:00', 'PT1H', {
    description: 'We look at the drafts together and pick the three we publish first.\n\nAgenda: https://docs.example.com/agenda\n1. Drafts\n2. Calendar\n3. Owners\n\nBring your notes and the numbers from last month.\nJoin: https://meet.google.com/xyz-abcd-efg',
    participants: [{ ...p('robin.vale@acme.com'), organizer: true }, { ...me, organizer: false, status: 'needs-action' }, p('pat.smith@acme.com', 'tentative')],
    meet: 'https://meet.google.com/xyz-abcd-efg',
    alerts: null
  })
]
let tasks = [
  { id: 'k1', title: 'Send the invoice to Acme', description: '', due: `${day(-2)}T23:59:59`, timeZone: null, priority: 1, progress: 'needs-action', estimatedDuration: 'PT30M', scheduled: false, updated: null, descriptionLocked: false },
  { id: 'k2', title: 'Book flights', description: '', due: `${day(0)}T23:59:59`, timeZone: null, priority: 0, progress: 'needs-action', estimatedDuration: null, scheduled: false, updated: null },
  { id: 'k3', title: 'Write the plan', description: 'For Robin', due: `${day(0)}T23:59:59`, timeZone: null, priority: 5, progress: 'needs-action', estimatedDuration: 'PT1H', scheduled: true, updated: null },
  { id: 'k4', title: 'Renew passport', description: '', due: `${day(1)}T23:59:59`, timeZone: null, priority: 9, progress: 'needs-action', estimatedDuration: null, scheduled: false, updated: null },
  { id: 'k5', title: 'Read the onboarding doc', description: '', due: null, timeZone: null, priority: 0, progress: 'needs-action', estimatedDuration: null, scheduled: false, updated: null }
]
// dev/check.mjs: a change made elsewhere (another device) before this start, used once.
// `guests` stands for the participants: you plus these, invited.
const elsewhere = JSON.parse(sessionStorage.getItem('dev.elsewhere') ?? 'null')
if (elsewhere) {
  sessionStorage.removeItem('dev.elsewhere')
  for (const [title, { guests, ...x }] of Object.entries(elsewhere.events ?? {})) Object.assign(events.find((e) => e.title === title), x, guests ? { participants: [me, ...guests.map((g) => p(g, 'needs-action'))] } : {})
  for (const [id, x] of Object.entries(elsewhere.tasks ?? {})) Object.assign(tasks.find((t) => t.id === id), x)
}
let connected = !location.hash.includes('connect')
const robinBusy = [
  { start: `${day(0)}T09:00:00`, timeZone: ZONE, duration: 'PT1H', allDay: false, free: false, title: 'Client call' },
  { start: `${day(0)}T13:00:00`, timeZone: ZONE, duration: 'PT2H', allDay: false, free: false, title: '' },
  { start: `${day(1)}T10:00:00`, timeZone: ZONE, duration: 'PT1H30M', allDay: false, free: false, title: 'Workshop' },
  { start: `${day(2)}T00:00:00`, timeZone: null, duration: 'P1D', allDay: true, free: false, title: 'Out of office' },
  { start: `${day(-1)}T00:00:00`, timeZone: null, duration: 'P5D', allDay: true, free: true, title: 'Office week' }
]
window.__calls = []
const answers = {
  'link.orca': ({ url }) => ((window.__inOrca = (window.__inOrca || []).concat([url])), { ok: true }),
  'auth.status': () => ({ connected, storedIn: connected ? 'keychain' : null }),
  'auth.connect': ({ key }) => {
    if (key !== 'good-key') throw Object.assign(new Error('Morgen refused the API key (401). Connect again.'), { code: 'not_permitted' })
    connected = true
    return { connected, storedIn: 'keychain' }
  },
  'auth.disconnect': () => ((connected = false), { connected, storedIn: null }),
  'cals.load': () => ({ calendars: cals, hidden, loadedAt: Date.now(), remind: remindMap() }),
  'cals.hide': (x) => ((hidden = x.hidden), { hidden, remind: remindMap() }),
  'cals.remind': (x) => ((chosen[x.calendarId] = x.on), { remind: remindMap() }),
  'notify.pending': () => ({ target: null }),
  'events.week': ({ week, accounts }) => ({ week, events: events.filter((e) => accounts.includes(e.accountId)), loadedAt: Date.now(), errors: {}, remaining: 250 }),
  'event.create': (d) => {
    const e = ev(d.calendarId, d.title, 0, '00:00', d.duration, { start: d.start, timeZone: d.timeZone, allDay: d.allDay, location: d.location || '', description: d.description || '', participants: d.invite?.length ? [me, ...d.invite.map((x) => p(x, 'needs-action'))] : [] })
    events.push(e)
    return { event: e }
  },
  'event.update': ({ ref, patch, mode }) => {
    const e = events.find((x) => x.id === ref.id)
    if (patch.start) Object.assign(e, { start: patch.start, duration: patch.duration, timeZone: patch.timeZone, allDay: patch.allDay })
    if (patch.title !== undefined) e.title = patch.title
    if (patch.location !== undefined) e.location = patch.location
    if (patch.description !== undefined) e.description = patch.description
    if (patch.invite) e.participants = [...e.participants, ...patch.invite.map((x) => p(x, 'needs-action'))]
    if (patch.uninvite) e.participants = e.participants.filter((x) => !patch.uninvite.includes(x.key))
    return { event: { ...e }, reload: !!(ref.masterEventId && mode && mode !== 'single') }
  },
  'event.rsvp': ({ ref, self, status }) => {
    const e = events.find((x) => x.id === ref.id)
    e.participants = e.participants.map((x) => (x.key === self.key ? { ...x, status } : x))
    return { event: { ...e }, reload: false }
  },
  'event.delete': ({ ref }) => ((events = events.filter((x) => x.id !== ref.id)), { ok: true }),
  'tasks.load': () => ({ tasks: tasks.filter((t) => t.progress !== 'completed'), loadedAt: Date.now() }),
  'task.create': (d) => {
    const t = { id: 'k' + ++n, description: '', timeZone: null, priority: 0, progress: 'needs-action', estimatedDuration: null, scheduled: false, updated: null, due: null, ...d }
    tasks.push(t)
    return { task: t }
  },
  'task.plan': ({ task: d, event: x }) => {
    const t = { id: 'k' + ++n, description: '', timeZone: null, priority: 0, progress: 'needs-action', estimatedDuration: null, scheduled: true, updated: null, due: null, descriptionLocked: false, ...d }
    tasks.push(t)
    const e = ev(x.calendarId, t.title, 0, '00:00', x.duration, { start: x.start, timeZone: x.timeZone, taskId: t.id, progress: 'needs-action' })
    events.push(e)
    return { task: t, event: e }
  },
  'task.update': ({ id, patch }) => ({ task: Object.assign(tasks.find((t) => t.id === id), patch) }),
  'task.close': ({ id }) => ({ task: Object.assign(tasks.find((t) => t.id === id), { progress: 'completed' }) }),
  'task.reopen': ({ id }) => ({ task: Object.assign(tasks.find((t) => t.id === id), { progress: 'needs-action' }) }),
  'task.delete': ({ id }) => ((tasks = tasks.filter((t) => t.id !== id)), { ok: true }),
  'busy.get': ({ email }) => {
    if (email.startsWith('robin')) return { email, blocks: robinBusy, loadedAt: Date.now() }
    if (email.startsWith('pat')) return { email, blocks: [{ start: `${day(0)}T15:00:00`, timeZone: ZONE, duration: 'PT1H', allDay: false, free: false, title: '' }], loadedAt: Date.now() }
    throw Object.assign(new Error(`Cannot see ${email}'s calendar from sam@acme.com. They must share it (at least free/busy) with that account.`), { code: 'action_failed' })
  },
  'people.load': () => ({ people }),
  // As the worker: the weeks asked for the accounts with a calendar shown.
  'panel.boot': ({ weeks }) => {
    if (!connected) return { auth: { connected, storedIn: null }, people: [], cals: null, weeks: [], tasks: null }
    const accounts = [...new Set(cals.filter((c) => !hidden.includes(c.id)).map((c) => c.accountId))]
    return {
      auth: answers['auth.status'](),
      people,
      cals: answers['cals.load'](),
      weeks: accounts.length ? weeks.map((w) => answers['events.week']({ week: w.week, accounts })) : [],
      tasks: answers['tasks.load']()
    }
  },
  'people.save': (x) => ((people = x.people), { people })
}
const handlers = {}
window.orca = {
  plugin: {
    // Orca's real caps (read from its bundle): 66,560 bytes per panel request, 1 MiB per answer.
    request: async (name, input) => {
      // As Orca (zod json()): an `undefined` anywhere in the input is "input: Invalid input".
      const strict = (v) => v === undefined ? false : Array.isArray(v) ? v.every(strict) : v && typeof v === 'object' ? Object.values(v).every(strict) : true
      if (input !== undefined && !strict(input)) throw Object.assign(new Error('input: Invalid input'), { code: 'invalid_params' })
      window.__calls.push({ name, input: structuredClone(input ?? null) })
      const asked = new TextEncoder().encode(JSON.stringify({ name, input })).length
      if (asked > 66_560) throw Object.assign(new Error('message too large'), { code: 'too_large' })
      await new Promise((r) => setTimeout(r, window.__slow === name ? 800 : 20))
      // dev/check.mjs sets this to see a refused save put things back.
      // Morgen's window used up, as the worker says it (dev/check.mjs).
      if (window.__limitNext === name) {
        window.__limitNext = null
        throw Object.assign(new Error("Morgen's limit is used up (300 points every 15 minutes). New reads in 1 min."), { code: 'rate_limited' })
      }
      if (window.__failNext === name) {
        window.__failNext = null
        throw Object.assign(new Error('Morgen answered 500: down'), { code: 'action_failed' })
      }
      const answer = structuredClone(await answers[name](input ?? {}))
      if (answer !== undefined && !strict(answer)) throw Object.assign(new Error('output: Invalid input'), { code: 'action_failed' })
      if (new TextEncoder().encode(JSON.stringify(answer ?? null)).length > 1_048_576) throw Object.assign(new Error('answer too large'), { code: 'too_large' })
      return answer
    },
    on: (e, fn) => ((handlers[e] ||= []).push(fn), { dispose() {} })
  },
  storage: {
    // dev/check.mjs sets __keptDelay to see a storage that answers after keep.js gave up waiting.
    get: async (k) => {
      if (k === 'panel.kept' && window.__keptDelay) await new Promise((r) => setTimeout(r, window.__keptDelay))
      return JSON.parse(sessionStorage.getItem('orca.' + k) ?? 'null')
    },
    set: async (k, v) => sessionStorage.setItem('orca.' + k, JSON.stringify(v)),
    delete: async (k) => sessionStorage.removeItem('orca.' + k)
  },
  shell: { openExternal: async (url) => ((window.__opened = (window.__opened || []).concat([url])), { opened: true }) }
}
/** dev/check.mjs: a worker event (e.g. a reminder clicked), and the invented events. */
window.__emit = (e, payload) => (handlers[e] || []).forEach((fn) => fn(payload))
window.__events = () => events
