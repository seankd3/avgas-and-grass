// Plays a freight job on foot with a simulated Xbox controller and saves 1920x1080 screenshots:
// pick a load up off the pad, carry it to the airplane, load it through the open door, take it
// out again, set it down, and deliver it at the destination.
// Run against a dev server (VITE_LIVE=1 and HOT=1 also swap the code mid-carry):
//   BASE_URL=http://127.0.0.1:5341/ CHROME=/usr/bin/google-chrome-stable node tests/freight.mjs
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const root = process.env.BASE_URL ?? 'http://127.0.0.1:5341/'
const out = process.env.SHOTS ?? 'artifacts/freight'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
await page.addInitScript(() => {
  const device = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) }
  window.pad = {
    device,
    set(id, on) {
      device.buttons[id] = { pressed: on, value: Number(on) }
    },
  }
  Object.defineProperty(navigator, 'getGamepads', { value: () => [device] })
  document.hasFocus = () => true
})
const B = { a: 0, rb: 5, down: 13 }
const wait = (ms) => page.waitForTimeout(ms)
const tip = () => page.evaluate(() => document.getElementById('tip').textContent)
const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log('shot', name, '|', await tip())
}
const state = () => page.evaluate(() => window.__onFoot.describe())
const snap = () => page.evaluate(() => window.__onFoot.snapshot())
const cargo = (id) => page.evaluate((id) => window.__gg.career.model().state.cargo[id] ?? null, id)
const press = (id) =>
  page.evaluate(async (id) => {
    const frame = () => new Promise(requestAnimationFrame)
    window.pad.set(id, true)
    await frame()
    await frame()
    window.pad.set(id, false)
    await frame()
  }, id)
const axes = (a) => page.evaluate((a) => (window.pad.device.axes = a), a)
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
const until = (fn, arg) =>
  page.waitForFunction(({ fn, arg }) => new Function('s', 'a', 'return ' + fn)(window.__onFoot.describe(), arg), { fn, arg }, { timeout: 20000 })

// Turns with the right stick and walks with the left until standing at `stand`, then looks at `at`.
async function goTo(stand, at, tolerance = 0.35) {
  for (let i = 0; i < 500; i++) {
    const s = await state()
    const [x, y, z] = s.position
    const dx = stand[0] - x,
      dz = stand[2] - z
    const dist = Math.hypot(dx, dz)
    const yaw = (s.yawDeg * Math.PI) / 180
    const want = dist > tolerance ? Math.atan2(dx, -dz) : Math.atan2(at[0] - x, -(at[2] - z))
    const err = wrap(want - yaw)
    const turn = Math.max(-1, Math.min(1, err * 1.6))
    const fwd = dist > tolerance && Math.abs(err) < 0.5 ? -Math.min(1, 0.35 + dist) : 0
    const eye = y + 1.62
    const pitchWant = Math.atan2(at[1] - eye, Math.hypot(at[0] - x, at[2] - z))
    const perr = dist > tolerance ? 0 : pitchWant - (s.pitchDeg * Math.PI) / 180
    const lookY = Math.max(-1, Math.min(1, -perr * 1.6))
    const stick = (v) => (Math.abs(v) < 0.02 ? 0 : Math.sign(v) * Math.max(0.16, Math.abs(v)))
    await axes([0, fwd, stick(turn), stick(lookY)])
    if (dist <= tolerance && Math.abs(err) < 0.03 && Math.abs(perr) < 0.03) break
    await wait(40)
  }
  await axes([0, 0, 0, 0])
  await wait(200)
}
const towards = (from, to, d) => {
  const dx = to[0] - from[0],
    dz = to[2] - from[2],
    l = Math.hypot(dx, dz)
  return [to[0] - (dx / l) * d, 0, to[2] - (dz / l) * d]
}
const add = (a, b) => a.map((v, i) => v + b[i])

try {
  await page.goto(root)
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 })
  await page.click('#walk')
  await wait(2500)
  await press(B.rb) // claim the controller
  // Take a store or mail job from the board, as if its slip came off the corkboard.
  const job = await page.evaluate(() => {
    const m = window.__gg.career.model()
    const j = m.state.board.find((j) => !j.cargo.some((c) => c.passenger) && m.place(j.from)?.home)
    m.accept(j.id)
    return { id: j.id, to: j.to, cargo: j.cargo.map((c) => ({ id: c.id, label: c.label, kg: c.kg })) }
  })
  console.log('job', JSON.stringify(job))
  await until('s.freight.length === a', job.cargo.length)
  const load = job.cargo[0]
  const where = async () => (await snap()).items.find((i) => i.id === load.id)

  // 1. On the pad: the dot finds it and the tip names it, its weight and where it is going.
  let it = await where()
  let s0 = await state()
  await goTo(towards(s0.position, it.pos, 1.1), it.pos)
  console.log('at load:', JSON.stringify(it.pos), JSON.stringify((await state()).position), (await state()).yawDeg, (await state()).pitchDeg)
  assert.match(await tip(), new RegExp('Pick up ' + load.label + ', ' + load.kg + ' kg for '))
  await shot('01-freight-on-pad')
  await press(B.a)
  await until("s.holding === 'freight'")
  await wait(400)
  await shot('02-carrying-freight')

  // 2. Over to the airplane: open the door on its handle, then load through the doorway.
  const planeAt = await page.evaluate(() => window.__onFoot.plane())
  const handle = add(planeAt, [0.456, 0.243, 0.18])
  const stand = add(planeAt, [1.25, 0, 0.35])
  await goTo(add(planeAt, [2.6, 0, 2.2]), handle, 0.5)
  await goTo(stand, handle, 0.25)
  assert.match(await tip(), /Open door/)
  await press(B.a)
  await wait(1300)
  assert.equal((await state()).door, 'open')
  await goTo(stand, add(planeAt, [0.12, -0.02, 1.0]), 0.25)
  assert.match(await tip(), new RegExp('Load ' + load.label))
  await shot('03-at-doorway-to-load')
  await press(B.a)
  await until("s.holding === null && s.freight.some((f) => f.place === 'cargo')")
  assert.equal((await cargo(load.id)).at, 'aboard')
  await wait(300)
  await shot('04-freight-stowed')
  const weighed = await page.evaluate(() => window.__gg.career.payload().payloadKg)
  assert.equal(weighed, load.kg, 'the load sheet has it once')
  assert.deepEqual(await page.evaluate(() => window.__onFoot.stowed()), [], 'not again as kit')

  // 3. Take it back out: the career still has it aboard until it is set down.
  const seat = add(planeAt, [0, 0.25, 0.53])
  await goTo(stand, seat, 0.25)
  assert.match(await tip(), new RegExp('Take out ' + load.label))
  await press(B.a)
  await until("s.holding === 'freight'")
  assert.equal((await cargo(load.id)).at, 'aboard')
  await shot('05-taken-out')
  // With a live server, swap the code with the load in hand: it must still be in hand, once.
  if (process.env.HOT) {
    await page.evaluate(() => (window.__before = window.__onFoot))
    const file = 'src/player/catalog.ts'
    const original = await readFile(file, 'utf8')
    await writeFile(file, original + '\n// hot swap probe\n')
    try {
      await page.waitForFunction(() => window.__onFoot && window.__onFoot !== window.__before, null, { timeout: 30000 })
    } finally {
      await page.evaluate(() => (window.__before = window.__onFoot))
      await writeFile(file, original)
      await page.waitForFunction(() => window.__onFoot && window.__onFoot !== window.__before, null, { timeout: 30000 })
    }
    await wait(1500)
    const after = await state()
    console.log('after swap', JSON.stringify(after.freight))
    assert.equal(after.holding, 'freight')
    assert.equal(after.freight.filter((f) => f.id === load.id).length, 1)
    assert.equal(after.freight.length, job.cargo.length)
    assert.equal((await cargo(load.id)).at, 'aboard')
  }
  // Step back from the strut and set it down: off the airplane at the origin, it is on the ground.
  await goTo(add(planeAt, [2.4, 0, 1.6]), add(planeAt, [3.4, 0, 2.4]), 0.3)
  await press(B.down)
  await until("s.holding === null")
  await wait(600)
  const down = await cargo(load.id)
  assert.equal(down.at, 'ground')
  await shot('06-set-down-by-plane')

  // 4. Deliver: load it again, fly to the destination (the airplane is moved there), unload.
  it = await where()
  s0 = await state()
  await goTo(towards(s0.position, it.pos, 1.0), it.pos)
  await press(B.a)
  await until("s.holding === 'freight'")
  await goTo(stand, add(planeAt, [0.12, -0.02, 1.0]), 0.25)
  await press(B.a)
  await until("s.holding === null")
  assert.equal((await cargo(load.id)).at, 'aboard')
  const money = await page.evaluate(() => window.__gg.career.money())
  await page.evaluate((to) => {
    const m = window.__gg.career.model()
    const p = m.place(to)
    const plane = window.__gg.plane
    plane.place(p.x, p.z, plane.heading)
  }, job.to)
  await wait(500)
  await page.evaluate(() => window.__onFoot.spawn())
  await wait(800)
  const there = await page.evaluate(() => window.__onFoot.plane())
  const standThere = add(there, [1.25, 0, 0.35])
  await goTo(standThere, add(there, [0, 0.25, 0.53]), 0.25)
  console.log('at destination:', await tip())
  assert.match(await tip(), new RegExp('Take out ' + load.label))
  await shot('07-arrived-take-out')
  await press(B.a)
  await until("s.holding === 'freight'")
  await goTo(add(there, [2.6, 0, 1.6]), add(there, [3.6, 0, 2.4]), 0.3)
  await press(B.down)
  await until('s.holding === null')
  await wait(800)
  const delivered = await cargo(load.id)
  console.log('delivered', JSON.stringify(delivered), 'money', money, '→', await page.evaluate(() => window.__gg.career.money()))
  assert.ok(!delivered || delivered.at === 'delivered')
  await shot('08-delivered')
  assert.deepEqual(errors, [])
  console.log('freight playtest passed')
} catch (e) {
  await shot('fail').catch(() => {})
  console.log('state at failure', JSON.stringify(await state().catch(() => null)), errors)
  throw e
} finally {
  await browser.close()
}
