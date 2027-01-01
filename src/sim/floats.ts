// Straight floats: how the water and the ground push on a pair of them. Each float is cut into
// eight stations along its keel. Every station meets the drawn water surface where it is, with its
// own depth and motion:
// - Buoyancy from the V bottom and flat sides under water (Archimedes).
// - Planing lift by slender strips (R. T. Jones's added mass, as Zarnick's strip theory for planing
//   hulls, DTNSRDC-78/032): the water a V section of wetted beam b carries with it is
//   ρπb²/8 per metre, and running into more of it at a trim throws it down. The same term falling
//   on the water is Wagner's slam.
// - Drag from the lift leaning aft, turbulent skin friction (the ITTC line, C_f about 0.0035
//   here), and the bow wave, which peaks as the wave gets as long as the float: the hump.
// - Behind the step the water leaves the hull. The afterbody runs in the hollow it leaves, which
//   closes under gravity.
// - Side force from the keels and flat sides, and from the water rudders while they are down.
// FAA-H-8083-23 is the guide to how it should feel: displacement, plowing, the hump, the step.
// Coefficients marked judgement are tuned to the PA-18-150 seaplane's published 700 ft water run at
// 1,760 lb (pilotfriend.com). Body axes are forward, up, right. Nothing here allocates per step.
import type { V3 } from './parts/compile'
import { floats as lines } from './parts/n72ak'

const rho = 1000,
  g = 9.81
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const tanV = Math.tan((lines.deadrise * Math.PI) / 180)
const cosV = Math.cos((lines.deadrise * Math.PI) / 180)
const rig = (lines.rigged * Math.PI) / 180
const climb = Math.tan((lines.rise * Math.PI) / 180)

// While planing, a sheet of spray runs along the bottom ahead of the
// immersed patch. Savitsky's effective friction area for a prismatic V hull
// (Ombor 2023, eqs. 6.40–44). Estimate it once per float at the step, using
// the local water velocity and wetted beam. Limit the spray root to the bow:
// at zero trim even a very wide float must lose the sheet continuously.
export function sprayArea(beam: number, run: number, into: number) {
  if (run <= 3.5 || into <= 0 || beam <= 0) return 0
  const slope = Math.PI * into / (2 * tanV * run)
  const angle = 2 * Math.atan(slope)
  if (angle >= Math.PI / 2 * cosV) return 0
  const width = Math.min(beam, 2 * lines.fore * slope)
  return smooth(3.5, 7, run) * width * width * Math.cos(angle / cosV) / (4 * Math.sin(angle) * cosV)
}

/** The hull's lines at `s` metres ahead of the step: the keel's height over the step's, the beam and the deck's height. */
export function hull(s: number) {
  const bow = Math.max(0, s - 0.9) / (lines.fore - 0.9)
  if (s >= 0) return { keel: 0.4 * bow ** 2.4, beam: lines.beam * Math.sqrt(Math.max(0, 1 - 0.94 * bow ** 2.6)), deck: 0.465 + 0.06 * bow }
  const back = -s / lines.aft
  return { keel: lines.stepDepth - s * climb, beam: lines.beam * (1 - 0.72 * back ** 1.6), deck: 0.465 - 0.02 * back }
}
/** A point on a float in the body frame: `s` ahead of the step along the rigged keel, `h` over the step's keel. */
export const place = (s: number, h: number): [forward: number, up: number] => [
  lines.step[0] + s * Math.cos(rig) + h * Math.sin(rig),
  lines.step[1] - s * Math.sin(rig) + h * Math.cos(rig),
]

const half = 4
const count = 2 * half // stations to a float, bow first
const stations = Array.from({ length: count }, (_, i) => {
  const ahead = i < half
  const l = (ahead ? lines.fore : lines.aft) / half
  const s = ahead ? lines.fore - (i + 0.5) * l : -(i - half + 0.5) * l
  const { keel, beam, deck } = hull(s)
  // The keel's own slope here on top of the rigging's, for the way it meets the water.
  const slope = Math.atan((hull(s + 0.05).keel - hull(s - 0.05).keel) / 0.1) - rig
  const [x, y] = place(s, keel)
  return { s, l, x, y, beam, height: deck - keel, chine: (beam / 2) * tanV, n0: -Math.sin(slope), n1: Math.cos(slope), t0: Math.cos(slope), t1: Math.sin(slope) }
})
// The section under water at a depth, m².
function area(st: (typeof stations)[number], d: number) {
  const depth = Math.min(d, st.height)
  return depth < st.chine ? (depth * depth) / tanV : (st.chine * st.chine) / tanV + st.beam * (depth - st.chine)
}
/** What one whole float displaces, kg of fresh water. */
export const displacement = stations.reduce((sum, st) => sum + rho * st.l * area(st, st.height), 0)
const length = lines.fore + lines.aft

/** How the airplane lies on still water: its reference point's height over the surface and its pitch. */
export function floating(mass: number, cg: V3) {
  const load = (y: number, pitch: number) => {
    let force = 0, moment = 0
    const c = Math.cos(pitch), s = Math.sin(pitch)
    for (const st of stations) {
      const f = 2 * rho * st.l * area(st, Math.max(0, -(y + st.x * s + st.y * c)))
      force += f
      moment += f * ((st.x - cg[0]) * c - (st.y - cg[1]) * s)
    }
    return { force, moment }
  }
  const level = (pitch: number) => {
    let lo = 0, hi = 4
    for (let i = 0; i < 40; i++) {
      const y = (lo + hi) / 2
      if (load(y, pitch).force > mass) lo = y
      else hi = y
    }
    return lo
  }
  let lo = -0.3, hi = 0.5
  for (let i = 0; i < 40; i++) {
    const pitch = (lo + hi) / 2
    // Nose up puts more float in the water behind: the moment falls through zero.
    if (load(level(pitch), pitch).moment > 0) lo = pitch
    else hi = pitch
  }
  return { clearance: level(lo), threePoint: lo }
}

// ── Waves ────────────────────────────────────────────────────────────────────────────────────
// A float averages the water along it, so a wave of wavenumber k lifts it by about 1/(1 + (k r)²)
// of its height, r about a fifth of the float's length. The sea gives heights, not its separate
// waves, so the same is had by sampling it on a grid as wide as the floats stand apart and
// blending a fifth of each neighbour into every point, both ways: 1 − 0.4 (1 − cos ks) for a wave
// along either axis, within 0.12 of that filter for every wave the game draws (3.3 m and longer).
export type Swell = { height: number; slopeX: number; slopeZ: number }
export type Waves = (x: number, z: number, out: Swell) => void
const gap = 2 * lines.track
const beside = 0.2
export const filter = (k: number) => 1 - 2 * beside * (1 - Math.cos(k * gap))
const rows = 5, // along the keels, bow first, the middle one at the step
  columns = 4
const inner = rows - 2

const strength = {
  bottom: 21000, // N of water load one float's bottom takes; 14 CFR 23.527 gives a hull like this about 5 g on the pair
  spring: 60000,
}

// Water actually touching a hull this step. Keep this separate from tyre
// contact: beam is the immersed width, depth the water column above the bed.
function contact() {
  return { x: 0, y: 0, z: 0, beam: 0, depth: 0, run: 0, into: 0, slide: 0, flowX: 0, flowZ: 0, spray: 0 }
}
export type HullContact = Readonly<ReturnType<typeof contact>>

export class Floats {
  contacts = [contact(), contact()] // port, starboard. A dry hull has no wet beam.
  force: V3 = [0, 0, 0] // world, N, this step
  moment: V3 = [0, 0, 0] // about the centre of gravity, world, N m
  wet = false // any of the bottoms is in the water
  aground = false // any keel is on the bottom or the beach
  depth = [0, 0] // the deepest any of each float is under the surface, m
  level = [0, 0] // the water at each float's step
  load = [0, 0] // N on each bottom beyond its buoyancy
  ground = [0, 0] // of which the ground's
  closing = 0 // how fast the deepest keel is going into the water, m/s
  scrape = 0 // W of sliding over the ground
  // The surface, sampled on the grid and kept to see it rise.
  private seen = false
  private raw = new Float64Array(rows * columns)
  private along = new Float64Array(rows * columns)
  private lift = new Float64Array(rows * columns)
  private atX = new Float64Array(rows * columns)
  private atZ = new Float64Array(rows * columns)
  private swell: Swell = { height: 0, slopeX: 0, slopeZ: 0 }
  // Filtered to the floats: height, slope along the keel and rate of rise at three points of each.
  private high = new Float64Array(inner * 2)
  private lean = new Float64Array(inner * 2)
  private rise = new Float64Array(inner * 2)

  forget() {
    for (const c of this.contacts) c.beam = c.spray = 0
    this.seen = false
  }
  private sample(x: number, z: number, fx: number, fz: number, waves: Waves, dt: number) {
    const { raw, along, lift, atX, atZ, swell } = this
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < columns; j++) {
        const n = i * columns + j
        const a = lines.step[0] + ((rows - 1) / 2 - i) * gap, b = (j - 1.5) * gap
        const px = x + a * fx - b * fz, pz = z + a * fz + b * fx
        waves(px, pz, swell)
        // What is left of the change once the point's own travel over the slope is taken out.
        const own = swell.slopeX * (px - atX[n]) + swell.slopeZ * (pz - atZ[n])
        lift[n] = this.seen ? clamp((swell.height - raw[n] - own) / dt, -3, 3) : 0
        raw[n] = swell.height
        along[n] = swell.slopeX * fx + swell.slopeZ * fz
        atX[n] = px
        atZ[n] = pz
      }
    this.seen = true
    for (let i = 0; i < inner; i++)
      for (let j = 0; j < 2; j++) {
        this.high[2 * i + j] = this.blend(raw, i, j)
        this.lean[2 * i + j] = this.blend(along, i, j)
        this.rise[2 * i + j] = this.blend(lift, i, j)
      }
  }
  private blend(f: Float64Array, i: number, j: number) {
    let sum = 0
    for (let a = 0; a < 3; a++) {
      const n = (i + a) * columns + j
      sum += (a === 1 ? 1 - 2 * beside : beside) * (beside * (f[n] + f[n + 2]) + (1 - 2 * beside) * f[n + 1])
    }
    return sum
  }
  /** The filtered surface at `x` ahead of the reference point on one float, for tests too. */
  surface(x: number, side: number) {
    const u = clamp((lines.step[0] + gap - x) / gap, 0, 2)
    const i = Math.min(1, Math.floor(u)), t = u - i
    const a = 2 * i + side, b = a + 2
    // A cubic through both heights and slopes; `lean` rises forward, and i counts aft.
    const h = this.high, m = this.lean
    const t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * h[a] - (t3 - 2 * t2 + t) * gap * m[a] + (3 * t2 - 2 * t3) * h[b] - (t3 - t2) * gap * m[b] +
      (x - (lines.step[0] + gap - u * gap)) * (u === 0 ? m[side] : u === 2 ? m[4 + side] : 0)
  }
  private rising(x: number, side: number) {
    const u = clamp((lines.step[0] + gap - x) / gap, 0, 2)
    const i = Math.min(1, Math.floor(u)), t = u - i
    return (1 - t) * this.rise[2 * i + side] + t * this.rise[2 * i + 2 + side]
  }

  /**
   * One step. `f`, `u`, `r` are the body axes in the world, `at` the reference point and `v` the
   * velocity of the centre of gravity `cg` (body), turning at `w` (world). `flow` is the current.
   * `rudder` is the pedals, nose right positive, and `flooded` the share of each float's buoyancy lost.
   */
  step(
    at: { x: number; y: number; z: number }, f: V3, u: V3, r: V3, cg: V3, vx: number, vy: number, vz: number, w: V3,
    rudder: number, flooded: readonly number[], flow: { x: number; z: number },
    water: (x: number, z: number, out: { bed: number; top: number }) => void, waves: Waves | undefined, dt: number,
  ) {
    const F = this.force, M = this.moment, here = this.here
    F[0] = F[1] = F[2] = M[0] = M[1] = M[2] = 0
    this.wet = this.aground = false
    this.closing = this.scrape = 0
    const flat = Math.hypot(f[0], f[2]) || 1
    if (waves) this.sample(at.x, at.z, f[0] / flat, f[2] / flat, waves, dt)
    else this.seen = false
    const speed = (vx - flow.x) * f[0] + vy * f[1] + (vz - flow.z) * f[2]
    // The bow wave against speed: hardly any at a walk, most as it reaches the float's own length
    // (Froude number about 0.55), then left behind (judgement, after displacement hull tests).
    const froude = Math.abs(speed) / Math.sqrt(g * length)
    const making = 0.09 * smooth(0.12, 0.55, froude) * (1 - 0.8 * smooth(0.7, 1.5, froude))
    for (let side = 0; side < 2; side++) {
      const right = (side ? 1 : -1) * lines.track
      const sound = 1 - flooded[side]
      let carried = 0 // the added mass of the station ahead, kg/m
      const wet = this.contacts[side]
      wet.beam = wet.spray = 0
      let stepDepth = 0
      this.depth[side] = this.load[side] = this.ground[side] = 0
      for (let i = 0; i < count; i++) {
        const st = stations[i]
        const b0 = st.x - cg[0], b1 = st.y - cg[1], b2 = right - cg[2]
        const a0 = f[0] * b0 + u[0] * b1 + r[0] * b2, a1 = f[1] * b0 + u[1] * b1 + r[1] * b2, a2 = f[2] * b0 + u[2] * b1 + r[2] * b2
        const x = at.x + f[0] * st.x + u[0] * st.y + r[0] * right
        const y = at.y + f[1] * st.x + u[1] * st.y + r[1] * right
        const z = at.z + f[2] * st.x + u[2] * st.y + r[2] * right
        water(x, z, here)
        const px = vx + w[1] * a2 - w[2] * a1, py = vy + w[2] * a0 - w[0] * a2, pz = vz + w[0] * a1 - w[1] * a0
        let f0 = 0, f1 = 0, f2 = 0
        const deep = here.top > here.bed + 0.02
        let top = here.top, rise = 0
        if (deep && waves) {
          top = Math.max(here.bed, top + this.surface(st.x, side))
          rise = this.rising(st.x, side)
        }
        if (i === half - 1) {
          this.level[side] = top
          stepDepth = top - y
        }
        const under = top - y
        let d = deep ? under : 0
        // Past the step the water falls away and closes again with gravity.
        if (i >= half && d > 0 && stepDepth > 0 && speed > 0) {
          const hollow = Math.min(stepDepth, 0.3) + lines.stepDepth
          const far = Math.max(0.1, speed * 1.6 * Math.sqrt((2 * hollow) / g))
          d -= hollow * smooth(3.5, 7, speed) * clamp(1.25 * (1 + st.s / far))
        }
        const n0 = f[0] * st.n0 + u[0] * st.n1, n1 = f[1] * st.n0 + u[1] * st.n1, n2 = f[2] * st.n0 + u[2] * st.n1
        let mass = 0
        if (d > 0) {
          this.wet = true
          if (under > this.depth[side]) {
            this.depth[side] = under
            this.closing = Math.max(this.closing, rise - py)
          }
          const t0 = f[0] * st.t0 + u[0] * st.t1, t1 = f[1] * st.t0 + u[1] * st.t1, t2 = f[2] * st.t0 + u[2] * st.t1
          const qx = px - flow.x, qy = py - rise, qz = pz - flow.z
          const run = qx * t0 + qy * t1 + qz * t2
          const into = -(qx * n0 + qy * n1 + qz * n2) // the water coming up at the bottom
          const slide = qx * r[0] + qy * r[1] + qz * r[2]
          const beam = Math.min(st.beam, (2 * d) / tanV)
          const buoy = rho * g * st.l * area(st, d) * sound
          mass = (rho * Math.PI * beam * beam) / 8
          // Under the bow the water goes by a keel pointing down only so far: air gets in above it.
          const grip = into > 0 ? 1 : 0.3
          let normal = grip * Math.max(0, mass - carried) * Math.max(0, run) * into
          normal += 0.5 * rho * beam * st.l * (into > 0 ? 1.1 : 0.5) * into * Math.abs(into)
          const sinking = rise - py
          if (sinking > 0 && into > 0 && d < st.chine) normal += ((rho * Math.PI * beam) / 4) * (2 / tanV) * st.l * sinking * into
          const wetted = st.l * (beam / cosV + 2 * Math.max(0, Math.min(d, st.height) - st.chine))
          // Use the same skin friction estimate on the thin sheet as on the hull.
          const spray = i === half - 1 ? sprayArea(beam, run, into) : 0
          // Prefer the last immersed forebody section by the step. When
          // only the afterbody touches, use its first wet section instead.
          if (i < half || !wet.beam) {
            wet.x = x
            wet.y = top
            wet.z = z
            wet.depth = top - here.bed
            wet.beam = beam
            wet.run = run
            wet.into = into
            wet.slide = slide
            wet.spray = spray
            wet.flowX = flow.x
            wet.flowZ = flow.z
          }
          // A bow driven under shoves its deck through the water.
          const buried = i < half && d > st.height ? 0.5 * rho * 0.35 * st.beam * st.l * run * Math.abs(run) : 0
          const drag = 0.5 * rho * 0.0035 * (wetted + spray) * run * Math.abs(run) + making * buoy * Math.sign(run) + buried
          const sheer = st.l * Math.min(d, st.height)
          // The V of the forebody lets the water by under it; the keel at the step and the skegged
          // afterbody hold (judgement), so a float tracks straight with its weight ahead of them.
          const hold = i < half - 1 ? 0.4 : 1.6
          const across = 0.5 * rho * sheer * (1.1 * Math.abs(slide) + hold * Math.abs(run)) * slide
          f0 = normal * n0 - drag * t0 - across * r[0]
          f1 = normal * n1 - drag * t1 - across * r[1] + buoy
          f2 = normal * n2 - drag * t2 - across * r[2]
          this.load[side] += Math.max(0, normal)
        }
        // The afterbody starts again from what the closing hollow has given back.
        carried = i === half - 1 ? mass * (1 - smooth(3.5, 7, speed)) : mass
        const pen = here.bed - y
        if (pen > 0) {
          this.aground = true
          const normal = Math.max(0, strength.spring * Math.min(pen, 0.25) - 3500 * py)
          const slip = Math.hypot(px, pz)
          // Aluminium on gravel and wet moss; held to what a step can stop without turning it back.
          const rub = slip > 1e-6 ? Math.min(0.45 * normal, 5000 * slip) / slip : 0
          f0 -= px * rub
          f1 += normal
          f2 -= pz * rub
          this.load[side] += normal
          this.ground[side] += normal
          this.scrape += rub * slip * slip
        }
        this.push(a0, a1, a2, f0, f1, f2)
      }
      // The water rudder on the stern: down for taxiing, pulled up before the run gets going.
      const down = 1 - smooth(5, 8, Math.abs(speed))
      if (down > 0 && under(this, side)) {
        const [x, y] = sternpost
        const b0 = x - cg[0], b1 = y - cg[1], b2 = right - cg[2]
        const a0 = f[0] * b0 + u[0] * b1 + r[0] * b2, a1 = f[1] * b0 + u[1] * b1 + r[1] * b2, a2 = f[2] * b0 + u[2] * b1 + r[2] * b2
        const qx = vx + w[1] * a2 - w[2] * a1 - flow.x, qz = vz + w[0] * a1 - w[1] * a0 - flow.z
        const run = qx * f[0] + qz * f[2], slide = qx * r[0] + qz * r[2]
        const blade = 0.5 * rho * 0.035 * down * Math.hypot(run, slide) * -(2.6 * rudderAngle(rudder) * run + 2.6 * slide)
        this.push(a0, a1, a2, blade * r[0], 0, blade * r[2])
      }
    }
  }
  private here = { bed: 0, top: 0 }
  private push(a0: number, a1: number, a2: number, f0: number, f1: number, f2: number) {
    const F = this.force, M = this.moment
    F[0] += f0
    F[1] += f1
    F[2] += f2
    M[0] += a1 * f2 - a2 * f1
    M[1] += a2 * f0 - a0 * f2
    M[2] += a0 * f1 - a1 * f0
  }
}
const under = (s: Floats, side: number) => s.depth[side] > 0.05
/** The rudders' hinge on each stern, in the body frame. */
export const sternpost = place(-lines.aft - 0.05, hull(-lines.aft).keel + 0.05)
export const rudderAngle = (pedal: number) => 0.5 * pedal

/** The lowest the reference point can sit with every keel clear of the ground: on the beach, or shallow water. */
export function standing(x: number, z: number, heading: number, pitch: number, bed: (x: number, z: number) => number) {
  const sh = Math.sin(heading), ch = Math.cos(heading), c = Math.cos(pitch), s = Math.sin(pitch)
  let y = -Infinity
  for (const st of stations)
    for (const right of [-lines.track, lines.track]) {
      const ahead = st.x * c - st.y * s
      y = Math.max(y, bed(x + ahead * sh + right * ch, z - ahead * ch + right * sh) - st.x * s - st.y * c)
    }
  return y
}
/** What a bottom loaded past its strength takes: the share of it broken this step. */
export const overload = (load: number, dt: number) => Math.max(0, load / strength.bottom - 1) * 12 * dt

// An anchor from the bows, let go when the pilot steps off an airplane afloat: a slack line, then
// a soft pull. `out` is the force on the airplane, N.
export type Anchor = { x: number; z: number }
const scope = 4 // m the airplane may swing before the line comes tight
export const cleat = place(lines.fore - 0.3, hull(lines.fore - 0.3).deck)
export function ride(a: Anchor, x: number, z: number, vx: number, vz: number, out: { x: number; z: number }) {
  const dx = a.x - x, dz = a.z - z, far = Math.hypot(dx, dz)
  out.x = out.z = 0
  if (far <= scope) return
  const ux = dx / far, uz = dz / far
  const pull = Math.max(0, 500 * (far - scope) - 500 * (vx * ux + vz * uz))
  out.x = ux * pull
  out.z = uz * pull
}
