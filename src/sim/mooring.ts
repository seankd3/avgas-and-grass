import { section } from '../airframe/planform'
import { compile } from './parts/compile'

// Tie-downs and wheel chocks. Three ropes run from the airplane's rings to stakes in the ground:
// each only pulls, stretches like nylon, and draws its stake once the pull is more than the ground
// holds. Chocks keep a main wheel from turning while they are under it. Plain data, so the live
// game's snapshot of the airplane carries it; the forces are solved with the tyres in flight.ts.
export type Rope = { x: number; y: number; z: number; length: number } // the stake, and the rope's own length, m
export type Chock = { x: number; z: number } // where the wheel stood when it was set
export type Moorings = { ropes: (Rope | null)[]; chocks: (Chock | null)[] }
export const loose = (): Moorings => ({ ropes: [null, null, null], chocks: [null, null] })
export const moored = (m: Moorings) => m.ropes.some(Boolean) || m.chocks.some(Boolean)

type V3 = [number, number, number]
const wing = section(3.548, 0.19, -1)
const { tail } = compile().gear
// The rings in body axes, forward, up and right: under each wing as drawn (airframe/wing.ts), and
// the tailwheel spring.
export const rings: readonly V3[] = [
  [-wing.z, wing.y - 0.083, -3.548],
  [-wing.z, wing.y - 0.083, 3.548],
  [tail[0] + 0.22, tail[1] + 0.13, 0],
]
export const ringNames = ['left wing', 'right wing', 'tail'] as const

// 10 mm nylon: about a tenth longer at the pull that draws a stake, so stiffer the shorter it is.
export const holds = 4500 // N, a stake driven into packed gravel (judgement)
export const stiffness = (r: Rope) => holds / (0.1 * r.length)
export const damping = (r: Rope, mass: number) => 0.6 * Math.sqrt(stiffness(r) * mass)
export const chockReach = 0.4 // m: past this the wheel has ridden over its chock or dragged off it

/** Whether a chock is still under its wheel. */
export const chocked = (c: Chock | null | undefined, x: number, z: number) => !!c && Math.hypot(c.x - x, c.z - z) < chockReach
