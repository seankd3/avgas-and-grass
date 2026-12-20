import { createKeys, createPilot } from './autopilot.mjs'

// Puts the HUD test pilot in the page as `window.autopilot`. It flies through the same keyboard
// events or virtual gamepad a player uses, deciding whenever the HUD redraws. With `fake: true`
// every frame advances the game by exactly 100 ms, so a flight replays the same way each run
// while still rendering every frame and checking every collision.
function install(createPilot, createKeys) {
  const next = window.requestAnimationFrame.bind(window)
  const step = 1 / 120
  let pilot = null,
    keys = null,
    options = {},
    real,
    fake,
    last,
    lag = 0,
    shown = '',
    decided,
    wish
  const held = new Set()
  const key = (code, down) => {
    if (down === held.has(code)) return
    if (down) held.add(code)
    else held.delete(code)
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }))
  }
  // The inverse of the gamepad's dead zone and response curve, so the game sees the request.
  const raw = (d, dead) =>
    d ? Math.sign(d) * (dead + (1 - dead) * ((-0.6 + Math.sqrt(0.36 + 1.6 * Math.min(1, Math.abs(d)))) / 0.8)) : 0
  function read() {
    const gauges = {}
    for (const div of document.querySelectorAll('#instruments > div'))
      gauges[div.querySelector('small')?.textContent ?? ''] = parseFloat(div.childNodes[1]?.textContent ?? '')
    const bearing = document.querySelector('#bearing')
    const turn = /rotate\((-?\d+)deg\)/.exec(bearing?.innerHTML ?? '')
    const distance = /· (\d+) m/.exec(bearing?.textContent ?? '')
    if (!turn || !distance || !('Airspeed' in gauges)) return null
    return {
      airspeed: gauges.Airspeed,
      height: gauges.Height,
      climb: gauges.Vertical,
      power: gauges.Power,
      heading: gauges.Heading,
      bearing: Number(turn[1]),
      distance: Number(distance[1]),
    }
  }
  function apply(c, ticks) {
    const k = keys(c, ticks)
    if (options.device === 'pad') {
      const pad = window.pad.device
      pad.axes[0] = raw(c.roll, 0.14)
      pad.axes[1] = raw(c.pitch, 0.14)
      pad.buttons[7] = { pressed: c.power > 0, value: raw(Math.max(0, c.power), 0.04) }
      pad.buttons[6] = { pressed: c.power < 0, value: raw(Math.max(0, -c.power), 0.04) }
      window.pad.set(5, k.rudder > 0)
      window.pad.set(4, k.rudder < 0)
      window.pad.set(0, c.brake)
      return
    }
    key('KeyW', k.power > 0)
    key('KeyS', k.power < 0)
    key('ArrowDown', k.pitch > 0)
    key('ArrowUp', k.pitch < 0)
    key('KeyD', k.roll > 0)
    key('KeyA', k.roll < 0)
    key('KeyE', k.rudder > 0)
    key('KeyQ', k.rudder < 0)
    key('Space', c.brake)
  }
  window.autopilot = {
    start(o) {
      options = o
      pilot = createPilot(o.runwayHalf)
      keys = createKeys()
      last = fake = decided = undefined
      lag = 0
      shown = ''
    },
    stop() {
      pilot = null
      for (const code of [...held]) key(code, false)
      if (options.device === 'pad') {
        const pad = window.pad.device
        pad.axes[0] = pad.axes[1] = 0
        for (const id of [0, 4, 5, 6, 7]) window.pad.set(id, false)
      }
    },
    get phase() {
      return pilot?.phase ?? ''
    },
  }
  window.requestAnimationFrame = (callback) =>
    next((now) => {
      if (pilot) {
        // Several callbacks can share a frame; fly once per frame.
        const fresh = now !== real
        real = now
        if (options.fake) {
          if (fresh) fake = (fake ?? now) + 100
          now = fake
        }
        if (fresh) {
          // The game runs whole 1/120 s ticks for each frame and carries the remainder.
          const dt = last === undefined ? 0 : Math.min(0.1, (now - last) / 1000)
          last = now
          const ticks = Math.floor((lag + dt) / step + 1e-9)
          lag += dt - ticks * step
          const h = read()
          const text = h && JSON.stringify(h)
          if (h && text !== shown) {
            wish = pilot.step(h, decided === undefined ? 0.1 : (now - decided) / 1000)
            decided = now
            shown = text
          }
          if (wish) apply(wish, ticks)
        }
      }
      callback(now)
    })
}

export const pilotScript = `(${install})(${createPilot}, ${createKeys})`

// The 2D HUD is hidden during play but still kept up to date; wait for text in one of its panels.
export async function hud(page, id, pattern, timeout = 30000) {
  try {
    await page.waitForFunction(
      ([id, source, flags]) => new RegExp(source, flags).test(document.getElementById(id)?.textContent ?? ''),
      [id, pattern.source, pattern.flags],
      { timeout },
    )
  } catch (error) {
    // Show where the flight got to.
    console.log(
      await page.evaluate(() =>
        ['route', 'tip', 'bearing', 'instruments', 'heading']
          .map((id) => id + ': ' + document.getElementById(id)?.textContent)
          .concat('autopilot: ' + window.autopilot?.phase)
          .join('\n'),
      ),
    )
    throw error
  }
}

// Start beside the kit, approach the right main wheel, then use the door.
// The flight model and collisions stay live, including the change in stance
// when smaller tires are fitted. Only supply mouse, keyboard or stick input.
export async function walkToSeat(page, interact, shot) {
  await hud(page, 'route', /On foot/)
  await page.waitForFunction(() => window.__gg.onFoot.describe().grounded)
  const approach = (point, walk = false) => page.evaluate(async ({ point, walk }) => {
    const { onFoot, aircraftModel, camera } = window.__gg
    const target = aircraftModel.root.localToWorld(camera.position.clone().set(...point))
    const pad = window.pad?.device
    const next = () => new Promise(requestAnimationFrame)
    const start = performance.now()
    let moving = false
    function forward(on) {
      if (moving === on) return
      moving = on
      if (pad) pad.axes[1] = on ? -1 : 0
      else window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: 'KeyW', key: 'w', bubbles: true }))
    }
    try {
      while (true) {
        const { camera: { p, d } } = onFoot.describe()
        const [x, y, z] = target.clone().sub(camera.position.clone().fromArray(p)).toArray()
        const distance = Math.hypot(x, z)
        const turn = Math.atan2(x, -z) - Math.atan2(d[0], -d[2])
        const dx = Math.atan2(Math.sin(turn), Math.cos(turn))
        const dy = Math.atan2(d[1], Math.hypot(d[0], d[2])) - Math.atan2(y, distance)
        if (walk ? distance < 0.31 : Math.hypot(dx, dy) < 0.025) break
        if (performance.now() - start > 8000) throw new Error('Could not reach ' + point + ' from ' + p)
        if (pad) {
          const error = Math.hypot(dx, dy)
          const gain = Math.min(0.88, 0.12 + Math.sqrt(error)) / Math.max(error, 0.001)
          pad.axes[2] = dx * gain
          pad.axes[3] = dy * gain
        } else {
          window.dispatchEvent(new PointerEvent('pointermove', {
            buttons: 1, pointerType: 'mouse',
            movementX: Math.round(dx / 0.0021),
            movementY: Math.round(dy / 0.0021),
          }))
        }
        forward(walk && Math.abs(dx) < 0.35)
        await next()
      }
    } finally {
      forward(false)
      if (pad) pad.axes[2] = pad.axes[3] = 0
    }
    if (walk) await new Promise((resolve) => setTimeout(resolve, 380))
  }, { point, walk })
  await approach([1.82, 0, 0.12], true)
  const wheel = [0.99, -1.109, -0.56]
  await approach(wheel)
  await hud(page, 'tip', /Swap tires/, 4000)
  await interact()
  await hud(page, 'route', /Standard/)
  await shot('inspect')
  await approach(wheel)
  await hud(page, 'tip', /Swap tires/, 4000)
  await interact()
  await hud(page, 'route', /Tundra/)
  await approach([0.43, 0.243, 0.18])
  await hud(page, 'tip', /Open door/, 4000)
  await interact()
  await page.waitForFunction(() => window.__gg.onFoot.describe().door === 'open')
  await approach([0.92, 0.36, 0.09])
  await hud(page, 'tip', /Climb in/, 4000)
  await interact()
  await hud(page, 'instruments', /kt/)
}
