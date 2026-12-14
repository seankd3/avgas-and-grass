// Plays the on-foot loop with a simulated Xbox controller and saves 1920x1080 screenshots.
// Run against a dev server: BASE_URL=http://127.0.0.1:5308/ CHROME=/usr/bin/google-chrome-stable node tests/onfoot.mjs
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const root = process.env.BASE_URL ?? 'http://127.0.0.1:5308/'
const out = process.env.SHOTS ?? 'artifacts/onfoot'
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
  const device = {
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
  }
  window.pad = {
    device,
    set(id, on) {
      device.buttons[id] = { pressed: on, value: Number(on) }
    },
  }
  Object.defineProperty(navigator, 'getGamepads', { value: () => [device] })
})
const B = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7 }
const wait = (ms) => page.waitForTimeout(ms)
const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log('shot', name, '|', await tip())
}
const tip = () => page.evaluate(() => document.getElementById('tip').textContent)
const state = () => page.evaluate(() => window.__onFoot.describe())
const snap = () => page.evaluate(() => window.__onFoot.snapshot())
// A tap: held for two rendered frames, released inside the page so a busy test machine cannot
// stretch it into a hold.
const press = async (id) => {
  await page.evaluate(async (id) => {
    const frame = () => new Promise(requestAnimationFrame)
    window.pad.set(id, true)
    await frame()
    await frame()
    window.pad.set(id, false)
    await frame()
  }, id)
}
const axes = (a) => page.evaluate((a) => (window.pad.device.axes = a), a)
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

// Turns with the right stick and walks with the left until standing at `stand`, then looks at `at`.
async function goTo(stand, at, tolerance = 0.35) {
  for (let i = 0; i < 400; i++) {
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
    if (process.env.DEBUG && i % 25 === 0) console.log('goTo', i, JSON.stringify(s.position), 'yaw', s.yawDeg, 'pitch', s.pitchDeg, 'dist', dist.toFixed(2), 'err', err.toFixed(2), 'climb', JSON.stringify(s.climb), 'grounded', s.grounded)
    await wait(40)
  }
  await axes([0, 0, 0, 0])
  await wait(200)
}
async function lookLevel(target = -0.03) {
  for (let i = 0; i < 100; i++) {
    const p = ((await state()).pitchDeg * Math.PI) / 180
    const e = target - p
    if (Math.abs(e) < 0.03) break
    await axes([0, 0, 0, Math.max(-1, Math.min(1, -e * 1.6)) || 0])
    await wait(40)
  }
  await axes([0, 0, 0, 0])
}
// Waits until the on-foot state satisfies a condition (headless frame rates vary).
const until = (fn, arg) =>
  page.waitForFunction(({ fn, arg }) => new Function('s', 'a', 'return ' + fn)(window.__onFoot.describe(), arg), { fn, arg }, { timeout: 20000 })
const ready = () => until("s.gun && s.gun.drawn && s.gun.phase === 'ready'")
const pull = async () => {
  const n = (await state()).gun.rounds
  await page.evaluate(() => window.pad.set(7, true))
  await until('s.gun.rounds < a', n)
  await page.evaluate(() => window.pad.set(7, false))
}
const item = async (kind) => (await snap()).items.find((i) => i.kind === kind && i.place === 'world')
const towards = (from, to, d) => {
  const dx = to[0] - from[0],
    dz = to[2] - from[2],
    l = Math.hypot(dx, dz)
  return [to[0] - (dx / l) * d, 0, to[2] - (dz / l) * d]
}

try {
  await page.goto(root)
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 })
  await page.click('#walk')
  await wait(2500)
  // Claim the controller with a tap (RB reloads, and nothing is held yet).
  await press(B.rb)
  await shot('01-walk-start')

  // Jump (LB): leaves the ground, then lands.
  await page.evaluate(() => window.pad.set(4, true))
  await until('!s.grounded')
  await page.evaluate(() => window.pad.set(4, false))
  await shot('02-jump')
  await until('s.grounded')

  // Shotgun from the tarp.
  let it = await item('shotgun')
  let s0 = await state()
  await goTo(towards(s0.position, it.pos, 1.0), it.pos)
  assert.match(await tip(), /Pick up pump shotgun/)
  await press(B.a)
  await wait(500)
  await shot('03-shotgun')
  assert.equal((await state()).holding, 'shotgun')

  // Revolver on the crate.
  it = await item('revolver')
  s0 = await state()
  await goTo(towards(s0.position, it.pos, 0.9), it.pos)
  await press(B.a)
  await wait(500)
  await shot('04-revolver')
  assert.equal((await state()).holding, 'revolver')

  // Turn to open ground, draw the shotgun, aim and fire.
  await axes([0, 0, 0.8, 0])
  await wait(700)
  await axes([0, 0, 0, 0])
  await lookLevel()
  await press(B.y)
  await until("s.holding === 'shotgun'")
  await ready()
  await page.evaluate(() => window.pad.set(6, true))
  await until('s.aim > 0.95')
  await shot('05-shotgun-ads')
  const before = (await state()).gun.rounds
  await page.evaluate(() => window.pad.set(7, true))
  await until("s.gun.phase !== 'ready'")
  await shot('06-shotgun-fire')
  await page.evaluate(() => window.pad.set(7, false))
  await ready()
  await shot('07-shotgun-pumped')
  assert.equal((await state()).gun.rounds, before - 1)
  await page.evaluate(() => window.pad.set(6, false))
  await press(B.x)
  await until("s.gun.phase === 'insert'")
  await wait(150)
  await shot('08-shotgun-reload')
  await ready()
  assert.equal((await state()).gun.rounds, before)

  // Revolver: fire twice from the hip, then reload.
  await press(B.y)
  await until("s.holding === 'revolver'")
  await ready()
  await pull()
  await ready()
  await pull()
  await shot('09-revolver-fire')
  await ready()
  assert.equal((await state()).gun.rounds, 4)
  await press(B.x)
  await until("s.gun.phase === 'load'")
  await shot('10-revolver-reload')
  await ready()
  assert.equal((await state()).gun.rounds, 6)

  // Jerry can into the right wing tank.
  s0 = await state()
  // Pick the can on the tarp (the nearer one).
  const cans = (await snap()).items.filter((i) => i.kind === 'jerrycan' && i.place === 'world')
  it = cans.sort((a, b) => Math.hypot(a.pos[0] - s0.position[0], a.pos[2] - s0.position[2]) - Math.hypot(b.pos[0] - s0.position[0], b.pos[2] - s0.position[2]))[0]
  await goTo(towards(s0.position, it.pos, 0.9), it.pos)
  await press(B.a)
  await wait(400)
  await shot('11-jerrycan')
  assert.equal((await state()).holding, 'jerrycan')
  // The aircraft sits at home facing north (heading 0) after "Walk around".
  const planeAt = await page.evaluate(() => window.__onFoot.plane())
  const { cap, doorway } = await page.evaluate(async () => {
    const { anchors } = await import('/src/player/anchors.ts')
    const { threePoint } = await import('/src/sim/gear.ts')
    const [x, y, z] = window.__onFoot.plane()
    const c = Math.cos(threePoint), s = Math.sin(threePoint)
    const world = ([a, b, d]) => [x + a, y + b * c - d * s, z + b * s + d * c]
    return { cap: world(anchors.tanks[1].cap), doorway: world(anchors.doorway[0]) }
  })
  await goTo([planeAt[0] + 1.3, 0, planeAt[2] + 0.15], cap, 0.25)
  console.log('at cap:', await tip())
  const fuelBefore = (await state()).fuelGal.right
  await page.evaluate(() => window.pad.set(2, true))
  await wait(1500)
  await shot('12-pouring')
  await wait(2500)
  await page.evaluate(() => window.pad.set(2, false))
  const fuelAfter = (await state()).fuelGal.right
  console.log('right tank', fuelBefore, '→', fuelAfter)
  assert.ok(fuelAfter > fuelBefore + 0.5, 'fuel went in')

  // Pick up the crate (sets the can down), open the door, stow it.
  // Step back behind the lift struts first (they are at head height beside the cabin).
  await goTo([planeAt[0] + 1.6, 0, planeAt[2] + 1.6], [planeAt[0] + 3, planeAt[1], planeAt[2] + 3], 0.3)
  it = await item('crate')
  s0 = await state()
  await goTo(towards(s0.position, it.pos, 1.0), it.pos)
  console.log('at crate:', await tip(), JSON.stringify(await state()))
  await press(B.a)
  await until("s.holding === 'crate'")
  await shot('13-crate')
  const handle = [planeAt[0] + 0.456, planeAt[1] + 0.243, planeAt[2] + 0.18]
  await goTo([planeAt[0] + 1.25, 0, planeAt[2] + 0.35], handle, 0.25)
  console.log('at door:', await tip(), JSON.stringify((await state()).position), (await state()).yawDeg, (await state()).pitchDeg, JSON.stringify(planeAt))
  await press(B.a)
  await wait(1200)
  await shot('14-door-open')
  assert.equal((await state()).door, 'open')
  const reach = [planeAt[0] + 0.12, planeAt[1] - 0.02, planeAt[2] + 1.0]
  await goTo([planeAt[0] + 1.25, 0, planeAt[2] + 0.35], reach, 0.25)
  console.log('at cargo:', await tip())
  await press(B.a)
  await wait(500)
  await shot('15-crate-stowed')
  assert.deepEqual((await state()).cargo, ['crate'])

  // Climb in with A at the door, then out with A on the door from the seat. Every frame of both
  // moves is recorded so a cut or snap in the view fails the test.
  await goTo([planeAt[0] + 1.3, 0, planeAt[2] + 0.2], doorway, 0.25)
  console.log('at doorway:', await tip())
  const trace = () =>
    page.evaluate(() => {
      window.__trace = []
      window.__tracing = true
      const loop = (now) => {
        window.__trace.push({ now, ...window.__onFoot.describe() })
        if (window.__tracing) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
  const fastest = async () => {
    const samples = await page.evaluate(() => {
      window.__tracing = false
      return window.__trace.map((s) => ({ now: s.now, c: s.camera, climb: s.climb }))
    })
    let turn = 0,
      move = 0
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1],
        b = samples[i]
      const dt = (b.now - a.now) / 1000
      if (dt <= 0) continue
      const dot = a.c.d[0] * b.c.d[0] + a.c.d[1] * b.c.d[1] + a.c.d[2] * b.c.d[2]
      turn = Math.max(turn, (Math.acos(Math.min(1, dot)) * 180) / Math.PI / dt)
      move = Math.max(move, Math.hypot(b.c.p[0] - a.c.p[0], b.c.p[1] - a.c.p[1], b.c.p[2] - a.c.p[2]) / dt)
    }
    return { frames: samples.length, turnDegS: Math.round(turn), moveMS: Math.round(move * 10) / 10 }
  }
  const film = async (prefix) => {
    for (let i = 0; i < 6; i++) {
      const s = await state()
      if (!s.climb) break
      await page.screenshot({ path: `${out}/${prefix}-${i}-t${s.climb.t}.jpg`, type: 'jpeg', quality: 80 })
    }
  }
  await trace()
  await press(B.a)
  await film('16-climbing-in')
  await page.waitForFunction(() => !document.getElementById('instruments').hidden, null, { timeout: 20000 })
  await wait(400)
  const inMove = await fastest()
  console.log('climbing in:', JSON.stringify(inMove))
  await shot('17-cockpit')
  assert.equal((await state()).door, 'closed', 'the door is pulled shut once seated')
  // Look right at the door from the seat until it is under the dot.
  for (let i = 0; i < 200 && !(await page.evaluate(() => window.__onFoot.doorUnderDot())); i++) {
    await axes([0, 0, 0.5, 0])
    await wait(30)
  }
  await axes([0, 0, 0, 0])
  assert.ok(await page.evaluate(() => window.__onFoot.doorUnderDot()), 'door under the dot')
  await shot('17b-looking-at-door')
  await trace()
  await press(B.a)
  await film('18-climbing-out')
  await until('!s.climb && s.grounded')
  await wait(300)
  const outMove = await fastest()
  console.log('climbing out:', JSON.stringify(outMove))
  await shot('19-outside')
  assert.equal((await state()).door, 'open', 'the door stays open after climbing out')
  assert.ok(inMove.turnDegS < 400 && outMove.turnDegS < 400, 'no snap in the view')
  assert.ok(inMove.moveMS < 4 && outMove.moveMS < 4, 'no jump in position')
  assert.equal((await state()).grounded, true)
  // With a live server (VITE_LIVE=1), swap the on-foot code mid-walk: everything carried, stowed,
  // poured and where the player stands must survive the swap.
  if (process.env.HOT) {
    const before = await state()
    await page.evaluate(() => (window.__before = window.__onFoot))
    const file = 'src/player/catalog.ts'
    const original = await readFile(file, 'utf8')
    await writeFile(file, original + '\n// hot swap probe\n')
    try {
      await page.waitForFunction(() => window.__onFoot && window.__onFoot !== window.__before, null, { timeout: 30000 })
    } finally {
      // Putting the file back is a second swap; wait for that instance too.
      await page.evaluate(() => (window.__before = window.__onFoot))
      await writeFile(file, original)
    }
    await page.waitForFunction(() => window.__onFoot && window.__onFoot !== window.__before, null, { timeout: 30000 })
    await wait(1000)
    const after = await state()
    await shot('20-after-hot-swap')
    console.log('hot swap:', JSON.stringify(before), '→', JSON.stringify(after))
    assert.deepEqual(after.carried, before.carried)
    assert.deepEqual(after.cargo, before.cargo)
    assert.deepEqual(after.fuelGal, before.fuelGal)
    assert.equal(after.door, before.door)
    assert.ok(Math.hypot(after.position[0] - before.position[0], after.position[2] - before.position[2]) < 0.5)
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas').length), 1)
  }
  assert.deepEqual(errors, [])
  console.log('On-foot run passed')
} catch (e) {
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {})
  console.log('errors:', errors)
  throw e
} finally {
  await browser.close()
}
