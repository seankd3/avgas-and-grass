// A fixed, demanding flight for the benchmark. Position depends only on the route second, never on
// the clock or an autopilot, so two builds draw the same views in the same order. Written without
// coordinates: it is laid out from the strips and edges of whatever world the build has.
//
// Runs inside the page, so it must not reach outside its own body.
export function layRoute({ strips, bounds, altitude }, seconds) {
  const speed = 60 // m/s: past the Cub's best, to press the streaming
  const home = strips[0]
  const away = (s) => Math.hypot(s.x - home.x, s.z - home.z)
  const others = strips.slice(1).filter((s) => !s.staked)
  const near = others.reduce((a, b) => (away(b) < away(a) ? b : a), others[0] ?? home)
  const far = others.reduce((a, b) => (away(b) > away(a) ? b : a), others[0] ?? home)
  const high = others.reduce((a, b) => (b.y > a.y ? b : a), others[0] ?? home)
  const toward = (a, b) => Math.atan2(b.x - a.x, a.z - b.z)
  const middle = { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 }
  const before = (s, heading, time) => ({ x: s.x - Math.sin(heading) * speed * time, z: s.z + Math.cos(heading) * speed * time })
  const time = (share) => share * seconds
  const climb = toward(near, high)
  // `from` omitted flies on from the last leg; given, the airplane is teleported there.
  const legs = [
    { name: 'low from home', share: 0.25, agl: 35, from: home, heading: toward(home, near) },
    { name: 'reversal', share: 0.1, agl: 60, turn: Math.PI },
    { name: 'back over new ground', share: 0.1, agl: 60 },
    { name: 'teleport into the hills', share: 0.25, agl: 90, from: before(high, climb, time(0.125)), heading: climb },
    { name: 'teleport to the far strip', share: 0.15, agl: 40, from: before(far, toward(home, far), time(0.075)), heading: toward(home, far) },
    { name: 'long view from height', share: 0.15, agl: 900, from: far, heading: toward(far, middle) },
  ]
  const inside = (v, lo, hi) => Math.max(lo + 500, Math.min(hi - 500, v))
  const tick = 0.25
  const points = []
  let at, heading = 0
  for (const leg of legs) {
    const steps = Math.max(2, Math.round(time(leg.share) / tick))
    if (leg.from) at = { x: leg.from.x, z: leg.from.z }
    if (leg.heading !== undefined) heading = leg.heading
    const rate = (leg.turn ?? 0) / (steps * tick)
    const start = points.length
    for (let i = 0; i < steps; i++) {
      points.push({
        x: inside(at.x, bounds.minX, bounds.maxX), z: inside(at.z, bounds.minZ, bounds.maxZ),
        heading, bank: Math.atan((rate * speed) / 9.81), leg: leg.name, start,
      })
      heading += rate * tick
      at = { x: at.x + Math.sin(heading) * speed * tick, z: at.z - Math.cos(heading) * speed * tick }
    }
    // Above the highest ground nearby, then smoothed, so it neither clips a ridge nor jerks.
    const leveled = points.slice(start)
    const reach = 12
    const window = (list, i, pick) => pick(...list.slice(Math.max(0, i - reach), i + reach + 1))
    const ground = leveled.map((p) => Math.max(0, altitude(p.x, p.z)))
    const crest = ground.map((_, i) => window(ground, i, Math.max))
    leveled.forEach((p, i) => (p.y = leg.agl + window(crest, i, (...v) => v.reduce((a, b) => a + b, 0) / v.length)))
  }
  return {
    speed,
    seconds: points.length * tick,
    at(t) {
      const i = Math.max(0, Math.min(points.length - 1, Math.floor(t / tick)))
      const a = points[i], b = points[i + 1]
      if (!b || b.start !== a.start) return a // a teleport is not flown through
      const f = t / tick - i
      return {
        leg: a.leg, bank: a.bank, heading: a.heading + (b.heading - a.heading) * f,
        x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f,
      }
    },
  }
}

/** What each kind of weather has left on the ground by the time the route is flown. */
export const lying = { rain: { soak: 1, fresh: 0, frozen: false }, snow: { soak: 0, fresh: 0.2, frozen: true } }

/** Page script: fly the route once, a sixtieth of a second a frame, then resolve. */
export const flyRoute = `async (seconds, weather = 'clear', scale) => {
  const gg = window.__gg
  // Hours of that weather lie on the ground, on builds that keep count of it.
  const ground = (${JSON.stringify(lying)})[weather], exposure = gg.tracks?.exposure
  if (ground && exposure) {
    const advance = exposure.advance
    exposure.advance = function (...args) { advance.apply(this, args); Object.assign(this, ground) }
  }
  const route = (${layRoute})(gg.land, seconds)
  let frame = 0
  let landed
  const done = new Promise((resolve) => (landed = resolve))
  const where = { t: 0, leg: '', x: 0, z: 0 }
  window.__perf.where = where
  gg.stage.lock({
    mode: 'flight', cockpit: true, hour: 14, preset: weather, scale, fixedDt: 1 / 60,
    holdPlane(p) {
      const at = route.at(frame / 60)
      p.x = at.x; p.y = at.y; p.z = at.z
      p.heading = at.heading; p.bank = at.bank; p.pitch = 0
      p.speed = route.speed; p.vy = 0
      p.vx = route.speed * Math.sin(at.heading); p.vz = -route.speed * Math.cos(at.heading)
      p.ground = false; p.crash = ''
      where.t = frame / 60; where.leg = at.leg; where.x = at.x; where.z = at.z
    },
    afterCamera() { if (++frame / 60 >= route.seconds) landed() },
  })
  await done
}`

/** Side order for A/B runs: A B B A in every round, so a drift in the machine's speed cancels. */
export const abba = (rounds) => Array.from({ length: rounds }, () => ['base', 'cand', 'cand', 'base']).flat()
