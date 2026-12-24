// Whether a stem breaks when the airplane hits it, where, what it costs, and how the top falls.
//
// The stem is a green, tapering cantilever pushed at one height. It breaks where bending stress is
// highest, when that reaches the green wood's modulus of rupture. Three things can save it: the
// airplane folds before it can push that hard, the blow lacks the energy, or the tree is too heavy to
// be set moving. Roots are taken to hold.
//
// Green strengths, work to maximum load and specific gravity: Wood Handbook FPL-GTR-282 (2021),
// Table 5-3a, green.

import { species } from '../env/boughs'

type Wood = { readonly ruptureMPa: number; readonly workKJm3: number; readonly gravity: number }
const wood: Record<keyof typeof species, Wood> = {
  white: { ruptureMPa: 34, workKJm3: 41, gravity: 0.33 },
  black: { ruptureMPa: 42, workKJm3: 51, gravity: 0.38 },
  birch: { ruptureMPa: 44, workKJm3: 112, gravity: 0.48 },
  aspen: { ruptureMPa: 35, workKJm3: 44, gravity: 0.35 },
  poplar: { ruptureMPa: 27, workKJm3: 29, gravity: 0.31 },
  // Not in the table as Alaska's shrubs: estimates, alder from red alder's class and willow from black willow.
  alder: { ruptureMPa: 45, workKJm3: 55, gravity: 0.37 },
  willow: { ruptureMPa: 33, workKJm3: 76, gravity: 0.36 },
  // A standing dead spruce, dry and checked: half the strength, a third of the work. Estimate.
  snag: { ruptureMPa: 17, workKJm3: 14, gravity: 0.33 },
}
export function woodOf(id: number | undefined): Wood {
  for (const [k, s] of Object.entries(species)) if (id !== undefined && id >= s.start && id < s.start + s.count) return wood[k as keyof typeof species]
  return wood.white
}

/** Stem diameter at the butt over tree height, as the forest draws it (src/env/boughs.ts: radius 0.009 h). */
export const TAPER = 0.018
/** Green wood holds about its own dry weight in water, and the crown adds a quarter to the stem. Estimates. */
const WET = 2, CROWN = 1.25

export type Blow = {
  readonly breaks: boolean
  /** Height of the break, m. */
  readonly at: number
  /** Push it takes at the point of contact, N. */
  readonly forceN: number
  /** Work the wood takes to break, J. */
  readonly workJ: number
  /** Share of its speed the airplane keeps going through. */
  readonly kept: number
  /** How fast the top starts to go over, rad/s. */
  readonly spin: number
}

/**
 * A blow at `z` metres up a stem `h` tall. `strengthN` is the push the striking part of the airplane
 * holds before it folds.
 */
export function strike(h: number, z: number, w: Wood, massKg: number, speed: number, strengthN: number): Blow {
  z = Math.max(0.3, Math.min(z, 0.9 * h))
  // Stress goes as (z − y)/(h − y)³, which peaks at y = (3z − h)/2: at the butt for a low blow.
  const at = Math.max(0, (3 * z - h) / 2)
  const d = TAPER * (h - at), arm = z - at
  const forceN = (w.ruptureMPa * 1e6 * Math.PI * d ** 3) / 32 / arm
  // The handbook's work is per volume of a square beam under a triangular moment; a round one stores 3/4 of it.
  const tip = TAPER * (h - z)
  const volume = (Math.PI / 12) * arm * (d * d + d * tip + tip * tip)
  const workJ = 0.75 * w.workKJm3 * 1000 * volume
  // The top, a cone hinged at the break, met at `arm` from the hinge: inertia m·H²/10.
  const top = h - at
  const heavy = (WET * CROWN * w.gravity * 1000 * (Math.PI / 12) * d * d * top * top * top) / 10 / (arm * arm)
  const together = (massKg * speed) / (massKg + heavy)
  const left = together * together - (2 * workJ) / (massKg + heavy)
  const breaks = forceN <= strengthN && left > 0
  const after = breaks ? Math.sqrt(left) : 0
  // A stem bends as it goes, so its tip never outruns the blow.
  return { breaks, at, forceN, workJ, kept: speed > 0 ? after / speed : 0, spin: Math.min(after / arm, after / top) }
}

export type Toppling = { angle: number; spin: number; left: number }
const STEP = 1 / 120
/**
 * Let a stem `length` long fall about its broken end: a slender cone, θ″ = 2.5·g·sin θ/L (centre of
 * mass at L/4, inertia m·L²/10). Fixed steps, so it lands the same at any frame rate. True once it is down.
 */
export function topple(s: Toppling, length: number, rest: number, dt: number) {
  s.left += dt
  while (s.left >= STEP && s.angle < rest) {
    s.left -= STEP
    s.spin += ((2.5 * 9.80665) / length) * Math.sin(s.angle) * STEP
    s.angle += s.spin * STEP
  }
  if (s.angle < rest) return false
  s.angle = rest
  s.spin = 0
  return true
}

/** The angle from upright at which the tip of a stem falling from `y` meets the ground. */
export function restAngle(x: number, y: number, z: number, heading: number, length: number, ground: (x: number, z: number) => number) {
  const dx = Math.sin(heading), dz = Math.cos(heading)
  for (let a = 0.6; a < 2.6; a += 0.01) {
    const out = length * Math.sin(a)
    if (y + length * Math.cos(a) <= ground(x + dx * out, z + dz * out)) return a
  }
  return 2.6
}
