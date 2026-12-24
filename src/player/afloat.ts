import { waveHeight } from '../env/water/seaWaves'
import type R from '@dimforge/rapier3d-compat'
import type { Season } from '../wilderness/seasons'
import { contact } from '../wilderness/water'
import { freshwaterKind } from '../worldsim'

// Loose things in the water: held up by what they displace, dragged along by the current. Whether
// one floats is its weight against the water its own bulk pushes aside, so a mail sack rides off
// downstream and a toolbox, which floods, goes to the bottom.
const density = 1000,
  gravity = 9.81
const span = 12 // m each way that the surface is read over for its fall
const water = (x: number, z: number, season: Season) => {
  const w = contact(x, z, season)
  return w.ice || w.top - w.bed <= 0.02 ? undefined : w
}

/** How a river moves at a point, m/s: down the fall of its own surface, by Manning's formula for a
 * stony bed. Lakes and the sea stand still. */
export function current(x: number, z: number, season: Season, out: { x: number; z: number }) {
  out.x = out.z = 0
  const here = water(x, z, season)
  if (!here || freshwaterKind(x, z) !== 'stream') return out
  const fall = (dx: number, dz: number) => {
    const a = water(x - dx, z - dz, season)?.top,
      b = water(x + dx, z + dz, season)?.top
    if (a !== undefined && b !== undefined) return (a - b) / (2 * span)
    return a !== undefined ? (a - here.top) / span : b !== undefined ? (here.top - b) / span : 0
  }
  const fx = fall(span, 0),
    fz = fall(0, span)
  const slope = Math.hypot(fx, fz)
  if (slope < 2e-4) return out
  const speed = Math.min(3, 25 * (here.top - here.bed) ** (2 / 3) * Math.sqrt(slope))
  out.x = (fx / slope) * speed
  out.z = (fz / slope) * speed
  return out
}

const flow = { x: 0, z: 0 },
  at = { x: 0, y: 0, z: 0 },
  push = { x: 0, y: 0, z: 0 }
type V = readonly [number, number, number]

/** One step of the water on a loose box: `displaces` is the water its solid bulk pushes aside, m³. */
export function buoy(body: R.RigidBody, half: V, displaces: number, season: Season, dt: number) {
  const c = body.translation()
  const w = water(c.x, c.z, season)
  if (!w) return false
  // The same waves the water is drawn with, on their clock.
  const time = performance.now() / 1000
  const swell = waveHeight(c.x, c.z, time)
  const q = body.rotation()
  // The box's three half-edges in the world.
  const ax = [(1 - 2 * (q.y * q.y + q.z * q.z)) * half[0], 2 * (q.x * q.y + q.w * q.z) * half[0], 2 * (q.x * q.z - q.w * q.y) * half[0]],
    ay = [2 * (q.x * q.y - q.w * q.z) * half[1], (1 - 2 * (q.x * q.x + q.z * q.z)) * half[1], 2 * (q.y * q.z + q.w * q.x) * half[1]],
    az = [2 * (q.x * q.z + q.w * q.y) * half[2], 2 * (q.y * q.z - q.w * q.x) * half[2], (1 - 2 * (q.x * q.x + q.y * q.y)) * half[2]]
  const tall = Math.abs(ax[1]) + Math.abs(ay[1]) + Math.abs(az[1])
  if (c.y - tall > w.top + swell) return false
  current(c.x, c.z, season, flow)
  const running = flow.x !== 0 || flow.z !== 0 || swell !== 0
  if (body.isSleeping() && !running) return true
  const mass = body.mass()
  const reach = Math.max(0.02, tall / 2)
  // Drag grows with the wetted side; settled implicitly, so nothing light is ever thrown by it.
  const area = 4 * Math.cbrt(half[0] * half[1] * half[2]) ** 2
  for (let i = 0; i < 8; i++) {
    const sx = i & 1 ? 0.55 : -0.55,
      sy = i & 2 ? 0.55 : -0.55,
      sz = i & 4 ? 0.55 : -0.55
    at.x = c.x + sx * ax[0] + sy * ay[0] + sz * az[0]
    at.y = c.y + sx * ax[1] + sy * ay[1] + sz * az[1]
    at.z = c.z + sx * ax[2] + sy * ay[2] + sz * az[2]
    const wet = Math.max(0, Math.min(1, 0.5 + (w.top + waveHeight(at.x, at.z, time) - at.y) / (2 * reach)))
    if (!wet) continue
    const v = body.velocityAtPoint(at)
    const rx = v.x - flow.x,
      ry = v.y,
      rz = v.z - flow.z
    const hold = (wet / 8) * density * area * (0.6 * Math.hypot(rx, ry, rz) + 0.25)
    const j = (hold * dt) / (1 + (hold * 8 * dt) / mass)
    push.x = -rx * j
    push.y = -ry * j + (wet / 8) * density * displaces * gravity * dt
    push.z = -rz * j
    body.applyImpulseAtPoint(push, at, running)
  }
  return true
}

/** Carries something afloat on past the ground that is loaded around the player, down the middle of
 * its own drift, until the water shoals under it. Returns whether it moved. */
export function carry(body: R.RigidBody, half: V, displaces: number, season: Season, dt: number) {
  const mass = body.mass()
  if (mass >= density * displaces) return false
  const c = body.translation()
  const draught = (2 * Math.min(...half) * mass) / (density * displaces)
  current(c.x, c.z, season, flow)
  if (!flow.x && !flow.z) return false
  const x = c.x + flow.x * dt,
    z = c.z + flow.z * dt
  const w = water(x, z, season)
  if (!w || w.top - w.bed < draught) return false
  body.setTranslation({ x, y: w.top + Math.min(...half) - draught, z }, false)
  return true
}
