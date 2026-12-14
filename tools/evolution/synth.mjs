#!/usr/bin/env node
// Flies a test track from Spruce Creek to Otter Bar with the game's own flight model and a simple
// autopilot, and writes it in the flight recorder's format. Use it to try the renderer before a
// real recorded flight exists.
//
//   node tools/evolution/synth.mjs [out.jsonl]   (default .live/tracks/synthetic-spruce-otter.jsonl)
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = resolve(process.argv[2] ?? join(root, '.live/tracks/synthetic-spruce-otter.jsonl'))
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module
const { Plane, step } = await load('/src/flight.ts')
const { altitude, runway, strips } = await load('/src/land.ts')

const clamp = (n, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, n))
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const otter = strips[1]
// Aim just short of Otter Bar's south end, flying north, and steer for its far end on final.
const aim = { x: otter.x, z: otter.z + otter.length / 2 + 50 }
const route = [
  { x: 0, z: -560 },
  { x: 150, z: -1000 },
  { x: 170, z: -1350 },
  { x: otter.x, z: -1650 },
  { x: otter.x, z: otter.z - otter.length },
]
const final = route.length - 1
const glide = Math.tan(0.08) // a 4.6° approach
// Distance still to fly to the aim point along the route.
function remaining(leg) {
  let d = 0,
    from = { x: p.x, z: p.z }
  for (let i = leg; i < final; i++) {
    d += Math.hypot(route[i].x - from.x, route[i].z - from.z)
    from = route[i]
  }
  return d + Math.hypot(aim.x - from.x, aim.z - from.z) * Math.sign(from.z - aim.z || 1)
}

const p = new Plane()
p.reset(0)
const samples = []
let leg = 0,
  t = 0,
  stopped = 0
const epoch = Date.UTC(2026, 11, 14, 3, 0, 0)

function look(t) {
  // A few glances out of the windows: right over the river on the turn, then down at the strip.
  const glance = (start, end, angle) => angle * smooth(start, start + 1.4, t) * (1 - smooth(end - 1.4, end, t))
  return {
    orbit: glance(21, 27, -0.75) + glance(33, 38, 0.55),
    tilt: glance(21, 27, -0.12) + glance(33, 38, -0.08) - 0.04 * smooth(50, 54, t),
  }
}

while (t < 120) {
  const target = route[leg]
  const dx = target.x - p.x,
    dz = target.z - p.z
  if (leg < final && Math.hypot(dx, dz) < 140) leg++
  const c = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: false }
  const height = p.y - Math.max(0, altitude(p.x, p.z)) - p.clearance
  if (p.ground && p.airborne < 1) {
    // Takeoff roll: full power, rotate at about 45 kt.
    c.power = 1
    c.pitch = p.speed > 23 ? 0.9 : 0
    c.roll = clamp(-wrap(p.heading) * 3)
  } else if (p.ground) {
    // Rollout: idle and brake once the wheels are settled.
    c.power = -1
    c.brake = p.speed < 24
    c.roll = clamp(wrap(Math.atan2(dx, -dz) - p.heading) * 3)
    if (p.speed < 0.1) stopped += step
  } else {
    const bearing = Math.atan2(dx, -dz)
    const bank = clamp(wrap(bearing - p.heading) * 1.3, -0.42, 0.42)
    c.roll = clamp((bank - p.bank) * 3)
    // Climb to about 100 m over the terrain ahead, and stay under the glide path to the aim point.
    const ahead = Math.max(
      ...[0, 120, 240, 400].map((d) => altitude(p.x + d * Math.sin(p.heading), p.z - d * Math.cos(p.heading))),
    )
    const path = otter.y + p.clearance + remaining(leg) * glide
    const descending = path < Math.max(ahead + 95, 120)
    const wantY = descending ? path : Math.max(ahead + 95, 120)
    let wantVy = clamp((wantY - p.y) * 0.25, -3.4, 4)
    let power = descending ? 0.3 : p.y < wantY - 20 ? 1 : 0.6
    if (descending && height < 3) {
      // Flare: idle, wings level, and ease the sink rate off.
      wantVy = -0.7
      power = 0
      c.roll = clamp(-p.bank * 4)
    }
    c.pitch = clamp((wantVy - p.vy) * 0.55 - (p.pitch - 0.05) * 0.4)
    c.power = clamp((power - p.throttle) * 6)
  }
  p.tick(c)
  if (p.crash) throw new Error(`The autopilot crashed at ${t.toFixed(1)} s: ${p.crash} (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`)
  t += step
  if (Math.round(t / step) % 4 === 0) {
    samples.push({
      t: epoch + Math.round(t * 10000) / 10,
      x: p.x,
      y: p.y,
      z: p.z,
      heading: p.heading,
      pitch: p.pitch,
      bank: p.bank,
      speed: p.speed,
      vy: p.vy,
      throttle: p.throttle,
      trim: p.trim,
      ground: p.ground,
      cockpit: true,
      ...look(t),
      lens: 84,
      binoculars: false,
    })
  }
  if (stopped > 2) break
}
if (!stopped) throw new Error('The autopilot did not land within 120 s.')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, samples.map((s) => JSON.stringify(s)).join('\n') + '\n')
const last = samples[samples.length - 1]
console.log(
  `${out}: ${samples.length} samples, ${t.toFixed(1)} s, stopped at (${last.x.toFixed(0)}, ${last.z.toFixed(0)}) ${runway(last.x, last.z) === otter ? 'on Otter Bar' : 'off the strip'}`,
)
