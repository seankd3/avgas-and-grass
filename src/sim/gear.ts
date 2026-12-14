import { noise, runway } from '../land'

// Landing gear: two bungee main legs on tires and a leaf-spring tailwheel. Each wheel is a sprung,
// damped strut that meets the terrain under it.
export const g = 9.81
export const mass = 700
export const threePoint = 0.13 // fuselage pitch with all three wheels down, resting on level ground
// Where the wheels meet level ground at rest, from the plane's reference point (its position),
// matching the drawn gear: main wheels ahead and out to the sides, tailwheel far behind.
const mainAhead = 0.7
const tailBehind = 4.43
const track = 0.99
// The centre of gravity, half a metre behind the main wheels and about a metre above the ground
// on tundra tires: below and slightly ahead of the reference point.
const cgAhead = 0.2
const cgBelow = 0.35
export const main = mainAhead - cgAhead // main wheels ahead of the centre of gravity
const tail = tailBehind + cgAhead // tailwheel behind it
const toBody = (forward: number, up: number): [number, number] => [
  forward * Math.cos(threePoint) + up * Math.sin(threePoint),
  -forward * Math.sin(threePoint) + up * Math.cos(threePoint),
]
export const cg: [number, number, number] = [...toBody(cgAhead, -cgBelow), 0]

// radius m; sink: the touchdown descent rate the gear survives, m/s; drag: added drag coefficient;
// roll and rough: rolling friction on gravel and off the strip; brake: the most a heel brake can hold
// on one wheel, N (a locked tire still skids beyond its grip);
// spring N/m and travel m of each main leg with its tire; bumps: how much of the ground's
// roughness reaches the airframe, as big soft tires swallow rocks and tussocks.
export const tires = {
  Tundra: { radius: 0.48, sink: 5.5, drag: 0.006, roll: 0.04, rough: 0.07, brake: 1050, spring: 30000, travel: 0.3, bumps: 0.5 },
  Standard: { radius: 0.33, sink: 3.6, drag: 0, roll: 0.025, rough: 0.18, brake: 1300, spring: 45000, travel: 0.18, bumps: 1 },
}
export type Wheels = keyof typeof tires
export type Tire = (typeof tires)[Wheels]

export type Strut = {
  at: [number, number, number] // free wheel bottom in body axes: forward, up, right
  rest: number // compression under the parked plane's weight, m
  spring: number
  damper: number
  travel: number
  grip: number // side friction
  slip: number // slip angle where side grip saturates, rad
  swivel: boolean // breaks out and castors when forced far sideways
  steer: boolean
}

// Height of the reference point above level ground when resting on its wheels.
export const clearance = (t: Tire) => 0.92 + t.radius

// Place each free wheel so that the plane rests at exactly `clearance` and `threePoint` with the
// static load on each strut, so a parked plane starts in equilibrium.
function strut(t: Tire, forward: number, right: number, load: number, spring: number, travel: number): Strut {
  let x = load / spring
  for (let i = 0; i < 20; i++) x = load / (spring * (1 + 2 * (x / travel) ** 3))
  const isTail = forward < 0
  return {
    at: [...toBody(forward, -clearance(t) - x), right],
    rest: x,
    spring,
    damper: 2 * (isTail ? 0.35 : 0.22) * Math.sqrt(spring * (load / g)),
    travel,
    grip: isTail ? 0.7 : 0.8,
    slip: isTail ? 0.05 : 0.14,
    steer: isTail,
    swivel: isTail,
  }
}
const tailLoad = (mass * g * main) / (main + tail)
const mainLoad = (mass * g - tailLoad) / 2
const struts = Object.fromEntries(
  Object.entries(tires).map(([name, t]) => [
    name,
    [
      strut(t, mainAhead, -track, mainLoad, t.spring, t.travel),
      strut(t, mainAhead, track, mainLoad, t.spring, t.travel),
      strut(t, -tailBehind, 0, tailLoad, 16000, 0.12),
    ],
  ]),
) as Record<Wheels, Strut[]>
export const gear = (w: Wheels) => struts[w]

// Spring force for a compression, stiffening toward the end of travel and bottoming out beyond it.
export function springForce(s: Strut, x: number) {
  const c = Math.min(x, 1.5 * s.travel)
  return s.spring * c * (1 + 2 * (c / s.travel) ** 3)
}

// Rocks, tussocks and ruts off the strips; the graded gravel is nearly smooth.
export function bumps(x: number, z: number) {
  if (runway(x, z)) return 0.012 * (noise(x * 0.9, z * 0.9) - 0.5)
  return 0.14 * (noise(x / 1.4, z / 1.4) - 0.5) + 0.07 * (noise(x / 0.45 + 31, z / 0.45 + 7) - 0.5)
}

// Points that hit the ground when the plane leans too far: wingtips and the propeller disc.
export const wingtips: [number, number, number][] = [
  [0.1, 0.45, -5.35],
  [0.1, 0.45, 5.35],
]
export const propeller = { hub: [1.95, -0.05, 0] as [number, number, number], radius: 0.95 }
