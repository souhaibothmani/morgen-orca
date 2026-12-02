// Drives the real panel (panel/app.js) against dev/mock.js in headless Chromium: screenshots of
// every screen plus the checks a unit test cannot see (drag, menus, the event page, focus).
//
//   python3 -m http.server 8781 --bind 127.0.0.1 --directory .   (from the repo root)
//   CHROME=/path/to/chrome-headless-shell node dev/check.mjs out/
// Needs playwright-core next to it (npm i --no-save playwright-core); not a repo dependency.
import { chromium } from 'playwright-core'
const out = process.argv[2] || '.'
const url = 'http://127.0.0.1:8781/dev/harness.html'
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const page = await browser.newPage({ viewport: { width: 380, height: 800 }, deviceScaleFactor: 2 })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
const fail = (m) => {
  console.log('FAIL', m)
  process.exitCode = 1
}
const ok = (cond, m) => (cond ? console.log('ok  ', m) : fail(m))
const snap = async (name) => {
  await page.waitForTimeout(150)
  await page.screenshot({ path: `${out}/${name}.png` })
}
const calls = (name) => page.evaluate((n) => window.__calls.filter((c) => c.name === n).map((c) => c.input), name)
const clearCalls = () => page.evaluate(() => (window.__calls = []))
const box = async (sel) => (await page.locator(sel).first().boundingBox())

// ---------- connect ----------
await page.goto(url + '#connect')
await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()))
await page.goto(url + '#connect')
await page.waitForSelector('text=Connect Morgen')
await page.click('text=Open platform.morgen.so')
ok((await page.evaluate(() => window.__opened)).includes('https://platform.morgen.so/developers-api'), 'opens the API page')
await page.fill('[aria-label="Morgen API key"]', 'bad')
await page.click('button:has-text("Connect")')
await page.waitForSelector('text=refused the API key')
await snap('01-connect-error')
await page.fill('[aria-label="Morgen API key"]', 'good-key')
await page.click('button:has-text("Connect")')
await page.waitForSelector('.grid .ev')
ok(true, 'connect opens the calendar')

// ---------- the calendar ----------
await page.goto(url)
await page.waitForSelector('.grid .ev')
await page.waitForTimeout(200)
ok((await page.locator('.day-head').count()) === 3, '3 days by default')
await snap('02-3d-dark')
await page.click('.seg button:has-text("1D")')
await page.waitForTimeout(150)
ok((await page.locator('.day-head').count()) === 1, '1D shows one day')
await snap('03-1d-dark')
await page.reload()
await page.waitForSelector('.grid .ev')
ok((await page.locator('.day-head').count()) === 1, '1D is kept across reloads')
await page.click('.seg button:has-text("3D")')
await page.click('[aria-label="Next"]')
await page.waitForTimeout(100)
const label = await page.textContent('.range')
await page.click('button:has-text("Today")')
ok(label !== (await page.textContent('.range')), 'next and today move the range')

// overlapping events share the width
await page.waitForTimeout(200)
const kf = await box('.ev:has-text("Design review")')
const head = await box('.ev:has-text("Headshot")')
ok(kf && head && Math.abs(kf.width - head.width) < 2 && Math.abs(kf.x - head.x) > 5, 'overlapping events side by side ' + JSON.stringify([kf, head]))

// ---------- calendars ----------
await page.click('[aria-label="Calendars"]')
await page.waitForSelector('text=Calendars shown')
await snap('04-calendars')
await page.click('.cal-row:has-text("Home") input')
await page.waitForTimeout(150)
ok((await page.locator('.ev:has-text("Headshot")').count()) === 0, 'hiding a calendar hides its events')
ok((await calls('cals.hide')).at(-1).hidden.includes('c-home'), 'hidden list goes to the worker')
await page.click('.cal-row:has-text("Home") input')
await page.keyboard.press('Escape')

// ---------- people ----------
await page.click('[aria-label="Availability"]')
await page.fill('[aria-label="Email of a person"]', 'robin.vale@acme.com')
await page.keyboard.press('Enter')
await page.waitForSelector('.person-row')
await page.fill('[aria-label="Email of a person"]', 'ghost@other.com')
await page.keyboard.press('Enter')
await page.waitForTimeout(200)
await snap('05-people')
ok((await page.locator('.person-row').count()) === 2, 'two people watched')
ok(await page.isVisible('text=Cannot see ghost@other.com'), 'a hidden calendar says why')
await page.click('[aria-label="Remove ghost@other.com"]')
await page.keyboard.press('Escape')
await page.waitForTimeout(100)
ok((await page.locator('.busy-bar').count()) >= 2, 'busy bars drawn')
await snap('06-busy-bars')

// ---------- create by drag ----------
await clearCalls()
const col = await box('.grid .col')
const grid = await box('[data-k="grid"]')
// 16:00 to 17:00 in the first column (the grid scrolls only so far: read back where it is).
const st = await page.evaluate((t) => {
  const g = document.querySelector('[data-k="grid"]')
  g.scrollTop = t
  return g.scrollTop
}, 14 * 48)
await page.waitForTimeout(50)
await page.mouse.move(col.x + 20, grid.y + 16 * 48 - st + 2)
await page.mouse.down()
await page.mouse.move(col.x + 20, grid.y + 17 * 48 - st + 2, { steps: 5 })
await page.mouse.up()
await page.waitForSelector('text=New event')
const se = [await page.inputValue('[aria-label="Start"]'), await page.inputValue('[aria-label="End"]')]
ok(se[0] === '16:00' && se[1] === '17:00', 'drag on empty time picks 16:00–17:00 ' + se)
ok(await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Title', null, { timeout: 2000 }).then(() => true, () => false), 'title has focus')
await page.keyboard.type('Plan with Robin')
await page.fill('[aria-label="Invite by email"]', 'robin.vale@acme.com')
await page.keyboard.press('Enter')
await page.type('[aria-label="Invite by email"]', 'pat.smith@acme.com,')
await page.waitForTimeout(250)
ok((await page.locator('.guest').count()) === 2, 'two guests as chips')
ok((await page.locator('.avail-row').count()) === 3, 'availability rows: you + 2 guests')
await snap('07-new-event')
const slot = page.locator('.slots .pill').first()
const slotText = await slot.textContent()
await slot.click()
ok((await page.inputValue('[aria-label="Start"]')) === slotText, 'a free slot sets the time')
await page.click('label:has-text("Add a Google Meet") input')
await page.click('button:has-text("Create and invite")')
await page.waitForSelector('.grid')
const created = (await calls('event.create'))[0]
ok(created?.title === 'Plan with Robin' && created.invite.length === 2 && created.videoCall && created.calendarId === 'c-work', 'create sends title, guests, meet, calendar')
ok((await page.locator('.ev:has-text("Plan with Robin")').count()) === 1, 'new event in the grid')

// ---------- move by drag ----------
await clearCalls()
await page.evaluate(() => (document.querySelector('[data-k="grid"]').scrollTop = 7 * 48))
await page.waitForTimeout(50)
const kfBox = await box('.ev:has-text("Design review")')
await page.mouse.move(kfBox.x + 10, kfBox.y + 6)
await page.mouse.down()
await page.mouse.move(kfBox.x + 10, kfBox.y + 6 + 48 * 2, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(200)
const upd = (await calls('event.update'))[0]
ok(upd && upd.patch.start.endsWith('T12:30:00') && upd.patch.duration === 'PT30M', 'drag down 2h moves 10:30 → 12:30: ' + upd?.patch.start)

// move to the next day (3D)
await clearCalls()
const kf2 = await box('.ev:has-text("Design review")')
const colW = (await box('.grid .col')).width
await page.mouse.move(kf2.x + 10, kf2.y + 6)
await page.mouse.down()
await page.mouse.move(kf2.x + 10 + colW, kf2.y + 6, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(200)
const upd2 = (await calls('event.update'))[0]
const tomorrow = await page.evaluate(() => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})
ok(upd2 && upd2.patch.start === `${tomorrow}T12:30:00`, 'drag right moves to the next day')

// resize
await clearCalls()
const sync = await box('.ev:has-text("Weekly engineering sync")')
await page.mouse.move(sync.x + 20, sync.y + sync.height - 2)
await page.mouse.down()
await page.mouse.move(sync.x + 20, sync.y + sync.height - 2 + 24, { steps: 4 })
await page.mouse.up()
await page.waitForSelector('text=Only this event')
await snap('08-repeating-ask')
await page.click('text=Only this event')
await page.waitForTimeout(200)
const upd3 = (await calls('event.update'))[0]
ok(upd3 && upd3.patch.duration === 'PT2H' && upd3.mode === 'single', 'resize a repeating event: 1h30 → 2h, only this one')

// a click (no drag) opens the event
await page.click('.ev:has-text("Weekly engineering sync") .ev-title')
await page.waitForSelector('text=Join')
ok((await page.locator('.guest').count()) === 2, 'existing guests shown')
await snap('09-event-page')
await page.fill('[aria-label="Title"]', 'Weekly engineering sync (moved)')
await page.click('.guest:has-text("pat.smith") .x')
await clearCalls()
await page.click('button:has-text("Save")')
await page.waitForSelector('text=Only this event')
await page.click('text=All events')
await page.waitForTimeout(200)
const upd4 = (await calls('event.update'))[0]
ok(upd4 && upd4.patch.title === 'Weekly engineering sync (moved)' && upd4.patch.uninvite?.length === 1 && !upd4.patch.start && upd4.mode === 'all', 'edit sends title + uninvite only, for all')

// read-only calendar
await page.click('[aria-label="Next"]')
await page.waitForTimeout(150)
const nick = page.locator('.chip.event:has-text("Saint Nicholas")')
if (await nick.count()) {
  await nick.click()
  await page.waitForSelector('text=read-only for you')
  ok(true, 'read-only event says so')
  await page.click('[aria-label="Back"]')
}
await page.click('button:has-text("Today")')

// ---------- tasks ----------
await clearCalls()
await page.click('.chip.task:has-text("Book flights") .tick')
await page.waitForTimeout(150)
ok((await calls('task.close'))[0]?.id === 'k2', 'tick a task chip closes it')
await page.click('.chip.task:has-text("Book flights") .tick')
await page.waitForTimeout(150)
ok((await calls('task.reopen'))[0]?.id === 'k2', 'tick again reopens it')
// drag a task chip to the next day
const chip = await box('.chip.task:has-text("Book flights")')
const cells = page.locator('.allday-cell')
const next = await cells.nth(1).boundingBox()
await page.mouse.move(chip.x + 40, chip.y + 8)
await page.mouse.down()
await page.mouse.move(next.x + 30, next.y + 10, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(200)
ok((await calls('task.update'))[0]?.patch.due === `${tomorrow}T23:59:59`, 'drag a task to tomorrow sets its due')
// scheduled task event tick
await clearCalls()
await page.evaluate(() => (document.querySelector('[data-k="grid"]').scrollTop = 12 * 48))
await page.click('.ev:has-text("Write the plan") .tick')
await page.waitForTimeout(150)
ok((await calls('task.close'))[0]?.id === 'k3', 'tick on a scheduled task event closes the task')

await page.click('.tabs button:has-text("Tasks")')
await page.waitForSelector('.task-row')
await snap('10-tasks')
ok(await page.isVisible('.section-title.red:has-text("Overdue")'), 'overdue section')
await page.fill('[aria-label="New task"]', 'Buy a plant')
await page.selectOption('[aria-label="Due"]', { label: 'Today' })
await page.click('[aria-label="New task"]')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
const tc = (await calls('task.create'))[0]
ok(tc?.title === 'Buy a plant' && tc.due?.endsWith('T23:59:59'), 'add a task with today')
ok((await page.inputValue('[aria-label="New task"]')) === '', 'field cleared')
await page.click('.task-main:has-text("Renew passport")')
await page.waitForSelector('text=Task')
await snap('11-task-page')
await page.click('.pill:has-text("Next week")')
await page.selectOption('[aria-label="Priority"]', { label: 'High' })
await clearCalls()
await page.click('button:has-text("Save")')
await page.waitForTimeout(150)
const tu = (await calls('task.update'))[0]
ok(tu?.patch.due?.endsWith('T23:59:59') && tu.patch.priority === 1, 'task edit sends the new day and priority')
await page.click('.task-main:has-text("Read the onboarding doc")')
await page.click('[aria-label="Delete task"]')
await page.click('[aria-label="Delete task"]')
await page.waitForTimeout(150)
ok((await calls('task.delete'))[0]?.id === 'k5', 'delete asks twice then deletes')

// ---------- light theme ----------
await page.goto(url + '?light#light-people')
await page.click('.tabs button:has-text("Calendar")')
await page.waitForSelector('.grid .ev')
await page.waitForTimeout(200)
await snap('12-3d-light')

ok(errors.length === 0, 'no page errors ' + errors.join(' | '))
await browser.close()
