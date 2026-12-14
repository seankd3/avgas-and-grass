// Plays a freight job on foot with a simulated Xbox controller and saves 1600x900 screenshots:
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
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: 'dark' })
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
// The few words the player actually sees under the dot.
const hint = () => page.evaluate(() => document.getElementById('aim-hint').textContent)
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

// Walks with the sticks until standing at `stand`, then faces `at`. The final aim is set through
// a snapshot and restore of the on-foot state: on a loaded test machine the frame rate is too low
// for the look stick to settle on a point.
async function goTo(stand, at, tolerance = 0.35) {
  for (let i = 0; i < 1500; i++) {
    const s = await state()
    const [x, , z] = s.position
    const dx = stand[0] - x,
      dz = stand[2] - z
    const dist = Math.hypot(dx, dz)
    if (dist <= tolerance) break
    const yaw = (s.yawDeg * Math.PI) / 180
    const err = wrap(Math.atan2(dx, -dz) - yaw)
    const turn = Math.max(-1, Math.min(1, err * 0.8))
    const fwd = Math.abs(err) < 0.5 ? -Math.min(1, 0.35 + dist) : 0
    await axes([0, fwd, Math.abs(turn) < 0.02 ? 0 : Math.sign(turn) * Math.max(0.12, Math.abs(turn)), 0])
    await wait(40)
  }
  await axes([0, 0, 0, 0])
  await wait(200)
  await page.evaluate((at) => {
    const s = window.__onFoot.snapshot()
    const [x, y, z] = s.feet
    s.yaw = Math.atan2(at[0] - x, -(at[2] - z))
    s.pitch = Math.atan2(at[1] - (y + 1.62), Math.hypot(at[0] - x, at[2] - z))
    window.__onFoot.restore(s)
  }, at)
  await wait(400)
}
const towards = (from, to, d) => {
  const dx = to[0] - from[0],
    dz = to[2] - from[2],
    l = Math.hypot(dx, dz)
  return [to[0] - (dx / l) * d, 0, to[2] - (dz / l) * d]
}
const add = (a, b) => a.map((v, i) => v + b[i])
// Steps up to a thing on the ground until the tip offers `want`, trying round it if something
// (another load on the pad) is in the way.
async function reach(pos, want) {
  const s0 = (await state()).position
  const start = Math.atan2(s0[0] - pos[0], s0[2] - pos[2])
  for (const turn of [0, 0.8, -0.8, 1.6, -1.6, Math.PI]) {
    const a = start + turn
    await goTo([pos[0] + Math.sin(a) * 1.3, 0, pos[2] + Math.cos(a) * 1.3], pos, 0.3)
    if (want.test(await tip())) return
  }
}
// A point ahead of the propeller and off the right wing, to walk round the airplane by.
const clearOf = (planeAt) => add(planeAt, [6.5, 0, -5])

try {
  await page.goto(root, { timeout: 180000 })
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 })
  await page.click('#walk')
  await wait(2500)
  await press(B.rb) // claim the controller
  // The fuel stand with the airplane parked away from it: A says why nothing happens.
  const stand0 = await page.evaluate(() => window.__gg.scene.getObjectByName('career-fuel').children[0].position.toArray())
  const parked = await page.evaluate(() => window.__onFoot.plane())
  if (Math.hypot(stand0[0] - parked[0], stand0[2] - parked[2]) > 17) {
    await goTo(add(clearOf(parked), [0, 0, 0]), stand0, 0.8)
    const p0 = (await state()).position
    await goTo(towards(p0, stand0, 1.6), add(stand0, [0, 1, 0]))
    await press(B.a)
    await wait(300)
    console.log('at fuel stand:', await tip())
    assert.match(await hint(), /Taxi up to the drum first/)
    await shot('00-fuel-stand-says-why')
  }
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
  // Walk round ahead of the propeller first, not through the airplane.
  const planeAt = await page.evaluate(() => window.__onFoot.plane())
  const clear = clearOf(planeAt)
  let it = await where()
  await goTo(clear, it.pos, 0.8)
  await reach(it.pos, /Pick up /)
  console.log('at load:', JSON.stringify(it.pos), JSON.stringify((await state()).position), (await state()).yawDeg, (await state()).pitchDeg)
  assert.match(await hint(), new RegExp('Pick up ' + load.label + ', ' + load.kg + ' kg for '))
  await shot('01-freight-on-pad')
  await press(B.a)
  await until("s.holding === 'freight'")
  // Look up at the airplane to carry it over.
  await goTo((await state()).position, add(await page.evaluate(() => window.__onFoot.plane()), [0, 1.2, 0]))
  await shot('02-carrying-freight')

  // 2. Over to the airplane: open the door on its handle, then load through the doorway.
  await goTo(clear, planeAt, 0.8)
  const handle = add(planeAt, [0.456, 0.243, 0.18])
  const stand = add(planeAt, [1.25, 0, 0.35])
  await goTo(add(planeAt, [2.6, 0, 2.2]), handle, 0.5)
  await goTo(stand, handle, 0.25)
  assert.match(await tip(), /Open door/)
  await press(B.a)
  await wait(1300)
  assert.equal((await state()).door, 'open')
  await goTo(stand, add(planeAt, [0.12, -0.02, 1.0]), 0.25)
  assert.match(await hint(), new RegExp('Load ' + load.label))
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
  // A save and restore of both sides, as a live swap does them: still in hand, once, still aboard.
  await page.evaluate(() => {
    const career = window.__gg.career.snapshot()
    const onFoot = window.__onFoot.snapshot()
    window.__gg.career.restore(career)
    window.__onFoot.restore(onFoot)
  })
  await wait(500)
  const restored = await state()
  assert.equal(restored.holding, 'freight')
  assert.equal(restored.freight.filter((f) => f.id === load.id).length, 1)
  assert.equal(restored.freight.length, job.cargo.length)
  assert.equal((await cargo(load.id)).at, 'aboard')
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
  await goTo((await state()).position, (await where()).pos)
  await shot('06-set-down-by-plane')

  // 4. Deliver: load it again, fly to the destination (the airplane is moved there), unload.
  it = await where()
  await reach(it.pos, /Pick up /)
  await press(B.a)
  await until("s.holding === 'freight'")
  await goTo(add(planeAt, [2.6, 0, 2.2]), planeAt, 0.5)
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
  await goTo((await state()).position, (await where()).pos)
  await shot('08-delivered')
  // Merging the strip's yard props logs these on every load, before any freight exists.
  assert.deepEqual(errors.filter((e) => !e.includes('mergeGeometries')), [])
  console.log('freight playtest passed')
} catch (e) {
  await shot('fail').catch(() => {})
  console.log('state at failure', JSON.stringify(await state().catch(() => null)), errors)
  throw e
} finally {
  await browser.close()
}
