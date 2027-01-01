// Measures how quickly the on-foot guns answer the controller, frame by frame, at a fixed frame
// rate. Run against a dev server:
//   BASE_URL=http://127.0.0.1:5401/ FPS=15 CHROME=/usr/bin/google-chrome-stable node tests/gunfeel.mjs
// Each frame records what the trigger was doing when the frame started and what was drawn: the
// muzzle flash quads, the flash light, the gun's phase, the aim and the camera's pitch.
import { chromium } from 'playwright'

const root = process.env.BASE_URL ?? 'http://127.0.0.1:5401/'
const fps = Number(process.env.FPS ?? 15)
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.addInitScript((fps) => {
  const device = {
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
  }
  Object.defineProperty(navigator, 'getGamepads', { value: () => [device] })
  // A script of button changes keyed by frame, applied before the game's frame runs.
  const log = []
  let frame = 0
  let plan = new Map()
  window.probe = {
    device,
    log,
    set(id, value) {
      device.buttons[id] = { pressed: value > 0.12, value }
    },
    // Schedules {at: frames from now, id, value} changes.
    plan(steps) {
      plan = new Map()
      for (const s of steps) {
        const at = frame + s.at
        if (!plan.has(at)) plan.set(at, [])
        plan.get(at).push(s)
      }
      log.length = 0
      return frame
    },
    get frame() {
      return frame
    },
  }
  // Every scheduled sound: the frame it was started in, how far ahead it was scheduled, and its
  // context's output buffering. Trigger-to-ear latency is the sum, plus the frame itself.
  const starts = []
  window.probe.starts = starts
  const start = AudioScheduledSourceNode.prototype.start
  AudioScheduledSourceNode.prototype.start = function (when = 0, ...rest) {
    const c = this.context
    starts.push({ frame, ahead: Math.max(0, when - c.currentTime), base: c.baseLatency ?? 0, out: c.outputLatency ?? 0, state: c.state })
    return start.call(this, when, ...rest)
  }
  const flashLight = () => {
    let light
    window.__gg?.scene.traverse((o) => {
      if (o.isPointLight && o.distance === 9) light = o
    })
    return light
  }
  const flashQuads = () => {
    const quads = []
    window.__onFoot?.viewRig.traverse((o) => {
      if (o.isMesh && o.geometry.type === 'PlaneGeometry' && o.geometry.parameters.width === 0.235) quads.push(o)
    })
    return quads
  }
  const shown = (o) => {
    for (; o; o = o.parent) if (!o.visible) return false
    return true
  }
  const next = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) =>
    next((now) => {
      // Hold a steady, low frame rate like the laptop's.
      const start = performance.now()
      for (const s of plan.get(frame) ?? []) {
        if (s.axis !== undefined) device.axes[s.axis] = s.value
        else window.probe.set(s.id, s.value)
      }
      const rt = device.buttons[7].value,
        lt = device.buttons[6].value
      callback(now)
      const s = window.__onFoot?.describe()
      const cam = window.__gg?.camera
      const light = flashLight()
      if (s && cam)
        log.push({
          frame,
          now: Math.round(now),
          rt,
          lt,
          phase: s.gun?.phase,
          rounds: s.gun?.rounds,
          aim: s.aim,
          fov: Math.round(cam.fov * 100) / 100,
          pitch: Math.round(cam.rotation.x * 10000) / 10000,
          quads: flashQuads().some((q) => shown(q) && q.material.opacity > 0),
          light: light ? light.intensity : 0,
          lock: s.lock ?? null,
          q: cam.quaternion.toArray(),
          pos: [cam.position.x, cam.position.z],
          err: window.probe.animal ? (() => {
            const p = cam.position.clone()
            window.__gg.wildlife.target.locate(window.probe.animal, p)
            return p.sub(cam.position).normalize().angleTo(cam.getWorldDirection(cam.position.clone()))
          })() : null,
        })
      // Drive a locked-on animal across the view, along the ground.
      const a = window.probe.animal
      if (window.probe.drive && a && window.probe.ground) {
        a.p.x += window.probe.drive / fps
        a.p.y = window.probe.ground(a.p.x, a.p.z)
      }
      frame++
      while (performance.now() - start < 1000 / fps - 2) {}
    })
}, fps)

const wait = (ms) => page.waitForTimeout(ms)
const frames = (n) => page.waitForFunction((n) => window.probe.frame >= n, n, { timeout: 120000, polling: 50 })
const state = () => page.evaluate(() => window.__onFoot.describe())
async function run(steps, length) {
  const start = await page.evaluate((s) => window.probe.plan(s), steps)
  await frames(start + length)
  return page.evaluate(() => window.probe.log.slice())
}
// Frames (from the start of the plan) where a round left the gun.
const shots = (log) => log.flatMap((f, i) => (i > 0 && f.rounds < log[i - 1].rounds ? [i] : []))
// Full guns again, the shotgun in hand.
const refill = (held = 'long', tube = 5) =>
  page.evaluate(({ held, tube }) => {
    const o = window.__onFoot
    const s = o.snapshot()
    for (const i of s.items) {
      if (i.kind === 'shotgun') i.gun = { kind: 'shotgun', tube, chambered: true, reserve: 14, phase: 'ready', t: 0 }
      if (i.kind === 'revolver') i.gun = { kind: 'revolver', live: 6, spent: 0, reserve: 12, phase: 'ready', t: 0 }
    }
    s.inv.held = held
    o.restore(s)
  }, { held, tube })
// Frames from the trigger crossing to the first frame that draws the flash.
const lag = (log, from = 0) => {
  const pull = log.findIndex((f, i) => i >= from && f.rt > 0.3 && (i === 0 || log[i - 1].rt <= 0.3))
  const flash = log.findIndex((f, i) => i >= pull && f.quads)
  const light = log.findIndex((f, i) => i >= pull && f.light > 0)
  return { pull, quads: flash < 0 ? null : flash - pull, light: light < 0 ? null : light - pull }
}

// Per-frame view turn in degrees, from the camera quaternions.
const turns = (log) =>
  log.slice(1).map((f, i) => {
    const a = log[i].q, b = f.q
    const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
    return Math.round(((2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI) * 100) / 100
  })
const maxTurn = (log) => Math.max(...turns(log))

async function lockOn() {
  const candidates = await page.evaluate(() => {
    const gg = window.__gg, eye = gg.camera.position
    const found = []
    gg.wildlife.target.sight(eye, 500, (k, p, r, alive) => {
      if (alive && !k.flight && p.distanceTo(eye) > 25) found.push({ k, d: p.distanceTo(eye), p: p.toArray(), species: k.brain.species })
    })
    found.sort((a, b) => a.d - b.d)
    window.probe.candidates = found.map((f) => f.k)
    return found.slice(0, 8).map(({ k, ...rest }, i) => ({ ...rest, i }))
  })
  for (const c of candidates) {
    // Face it, raise the binoculars, and press A.
    await page.evaluate((c) => {
      const o = window.__onFoot, s = o.snapshot()
      const eye = window.__gg.camera.position
      s.yaw = Math.atan2(c.p[0] - eye.x, -(c.p[2] - eye.z)) + 0.02
      s.pitch = Math.atan2(c.p[1] - eye.y, Math.hypot(c.p[0] - eye.x, c.p[2] - eye.z))
      s.inv.held = null
      o.restore(s)
      window.probe.animal = window.probe.candidates[c.i]
    }, c)
    await run([{ at: 1, id: 11, value: 1 }, { at: 2, id: 11, value: 0 }], 8)
    const log = await run([{ at: 1, id: 0, value: 1 }, { at: 3, id: 0, value: 0 }], 12)
    if (!log.some((f) => f.lock)) {
      await run([{ at: 1, id: 11, value: 1 }, { at: 2, id: 11, value: 0 }], 6)
      continue
    }
    // Now the animal runs across the view at 9 m/s of frame time.
    await page.evaluate(async () => {
      window.probe.ground = (await import('/src/land.ts')).altitude
      window.probe.drive = 9
    })
    const run9 = await run([], Math.ceil(fps * 2.5))
    await page.evaluate(() => (window.probe.drive = 0))
    // A nudge with the stick half over, then a flick.
    await page.evaluate(() => (window.probe.device.axes = [0, 0, 0.55, 0]))
    const nudged = await run([], Math.ceil(fps * 0.6))
    await page.evaluate(() => (window.probe.device.axes = [0, 0, 1, 0]))
    const flicked = await run([], 4)
    await page.evaluate(() => (window.probe.device.axes = [0, 0, 0, 0]))
    const deg = (r) => Math.round((r * 180) / Math.PI * 100) / 100
    const settled = run9.slice(Math.ceil(fps * 0.5))
    return {
      species: c.species,
      distance: Math.round(c.d),
      settleDeg: log.filter((f) => f.lock).map((f) => deg(f.err)),
      runningMaxErrDeg: deg(Math.max(...settled.map((f) => f.err))),
      stillLocked: run9.every((f) => f.lock),
      brokeAt: run9.findIndex((f) => !f.lock),
      nudgedErrDeg: deg(nudged[nudged.length - 1].err),
      nudgedLocked: nudged.every((f) => f.lock),
      flickBroke: !flicked[flicked.length - 1].lock,
      maxTurnDeg: maxTurn(log),
    }
  }
  return { none: candidates.length }
}

const out = {}
try {
  await page.goto(root, { timeout: 180000 })
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 180000 })
  await page.click('#walk')
  await wait(3000)
  // Carry both guns, shotgun in hand, looking level at open ground.
  await page.evaluate(() => {
    const o = window.__onFoot
    const s = o.snapshot()
    const gun = (k) => s.items.find((i) => i.kind === k)
    for (const k of ['shotgun', 'revolver']) gun(k).place = 'carried'
    s.inv = { long: { id: gun('shotgun').id, kind: 'shotgun' }, side: { id: gun('revolver').id, kind: 'revolver' }, hands: null, held: 'long' }
    s.pitch = 0
    o.restore(s)
  })
  await page.waitForFunction(() => window.__onFoot.describe().gun?.drawn, null, { timeout: 60000 })
  await wait(500)
  const rt = 7, lt = 6

  // 1. One trigger pull from the hip.
  let log = await run([{ at: 2, id: rt, value: 1 }, { at: 4, id: rt, value: 0 }], 30)
  out.hipShot = { ...lag(log), log: log.slice(0, 14).map((f) => [f.frame, f.rt, f.phase, f.quads, f.light, f.pitch].join(' ')) }
  // The first sound started for the shot, in frames after the pull and in milliseconds of audio
  // scheduling and output buffering after that frame.
  out.sound = await page.evaluate((at) => {
    const s = window.probe.starts.filter((x) => x.frame >= at)[0]
    const ms = (x) => Math.round(x * 1000 * 10) / 10
    const probe = (hint) => {
      const c = new AudioContext({ latencyHint: hint })
      const r = ms(c.baseLatency)
      void c.close()
      return r
    }
    return s ? { frames: s.frame - at, aheadMs: ms(s.ahead), baseMs: ms(s.base), outputMs: ms(s.out), state: s.state,
      interactiveBaseMs: probe('interactive'), playbackBaseMs: probe('playback') } : null
  }, log[lag(log).pull].frame)
  out.cycleFrames = log.findIndex((f, i) => i > 3 && f.phase === 'ready')

  await refill()
  await page.waitForFunction(() => window.__onFoot.describe().gun?.drawn, null, { timeout: 60000 })
  // 2. ADS time: frames and ms from LT down until aim reaches 0.95 and 1.
  log = await run([{ at: 2, id: lt, value: 1 }], Math.ceil(fps * 0.8))
  const down = log.findIndex((f) => f.lt > 0)
  const at = (v) => {
    const i = log.findIndex((f) => f.aim >= v)
    return i < 0 ? null : { frames: i - down, ms: log[i].now - log[down].now }
  }
  out.ads = { to50: at(0.5), to95: at(0.95), to100: at(1), aim: log.slice(down, down + 10).map((f) => f.aim) }

  // 3. A light trigger squeeze: the shot breaks as soon as the trigger passes 0.3.
  log = await run([{ at: 2, id: rt, value: 0.35 }, { at: 5, id: rt, value: 0 }], 25)
  out.lightSqueeze = { fired: log.some((f) => f.quads || f.light > 0) }

  await refill()
  // 4. Fast follow-up: pull, release, pull again 2 frames later (during the pump). Does the
  // second pull fire, and how long after the first?
  log = await run([
    { at: 2, id: rt, value: 1 }, { at: 3, id: rt, value: 0 },
    { at: 5, id: rt, value: 1 }, { at: 6, id: rt, value: 0 },
  ], Math.ceil(fps * 1.6))
  out.buffered = { shots: shots(log), recoilPitch: log.slice(0, 16).map((f) => f.pitch) }

  await refill()
  await run([], 4)
  // 5. Mash the trigger every 3 frames for 2 seconds: rounds fired.
  const mash = []
  for (let i = 0; i < fps * 2; i += 3) mash.push({ at: 2 + i, id: rt, value: 1 }, { at: 3 + i, id: rt, value: 0 })
  log = await run(mash, fps * 2 + 6)
  out.mash = { shots: shots(log), phases: [...new Set(log.map((f) => f.phase))] }
  // 5b. Reload two shells short, then pull 0.45 s in (mid-insert): frames until the shot.
  await refill('long', 3)
  await page.waitForFunction(() => window.__onFoot.describe().gun?.drawn, null, { timeout: 60000 })
  log = await run([{ at: 2, id: 2, value: 1 }, { at: 4, id: 2, value: 0 },
    { at: 2 + Math.ceil(fps * 0.45), id: rt, value: 1 }, { at: 3 + Math.ceil(fps * 0.45), id: rt, value: 0 }], fps)
  const pulled = 2 + Math.ceil(fps * 0.45)
  out.reloadInterrupt = { pulledIn: log[pulled - 1]?.phase, shotAfter: log.flatMap((f, i) => (i >= pulled && f.phase === 'recoil' && log[i - 1].phase !== 'recoil' ? [i - pulled] : [])) }

  // 6. Revolver: swap, then a pull and a pull during recovery.
  await refill('side')
  await page.waitForFunction(() => window.__onFoot.describe().holding === 'revolver' && window.__onFoot.describe().gun?.drawn && window.__onFoot.describe().gun.phase === 'ready', null, { timeout: 60000 })
  log = await run([
    { at: 2, id: rt, value: 1 }, { at: 3, id: rt, value: 0 },
    { at: 4, id: rt, value: 1 }, { at: 5, id: rt, value: 0 },
  ], Math.ceil(fps * 1.2))
  out.revolver = { ...lag(log), shots: shots(log) }

  // 7. Binoculars up and down on foot with the stick still: the view direction must not move.
  await refill()
  log = await run([{ at: 2, id: 11, value: 1 }, { at: 3, id: 11, value: 0 }, { at: 12, id: 11, value: 1 }, { at: 13, id: 11, value: 0 }], 24)
  out.binocularsOnFoot = { maxTurnDeg: maxTurn(log) }

  // 7b. Walk: frames from the left stick going forward to the first frame the view moves.
  log = await run([{ at: 2, axis: 1, value: -1 }, { at: 8, axis: 1, value: 0 }], 14)
  const moved = log.findIndex((f, i) => i > 0 && Math.hypot(f.pos[0] - log[0].pos[0], f.pos[1] - log[0].pos[1]) > 1e-4)
  out.walk = { framesToMove: moved - 2 }
  await wait(1000)

  // 8. Lock onto the nearest animal in clear view through the binoculars and track it running.
  if (await page.evaluate(() => !!window.__gg.wildlife.target.sight)) out.lock = await lockOn()

  // 9. In the cockpit: binoculars up and down, stick still.
  await page.addInitScript(() => { localStorage.removeItem('gg-career') })
  await page.goto(root, { timeout: 180000 })
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 180000 })
  await page.click('#start')
  await wait(4000)
  log = await run([{ at: 2, id: 11, value: 1 }, { at: 3, id: 11, value: 0 }, { at: 16, id: 11, value: 1 }, { at: 17, id: 11, value: 0 }], 30)
  out.binocularsCockpit = { maxTurnDeg: maxTurn(log), turns: turns(log) }
  out.final = await state().catch(() => null)
} finally {
  out.errors = errors
  console.log(JSON.stringify(out, null, 1))
  await browser.close()
}
