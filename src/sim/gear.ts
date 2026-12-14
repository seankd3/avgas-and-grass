import { noise, runway } from '../land'
import { compile, defaultLoad, massProperties, type Craft } from './parts/compile'

// Landing gear: two bungee main legs on tires and a leaf-spring tailwheel. Each wheel is a sprung,
// damped strut that meets the terrain under it. Its geometry is the parts list's (as drawn).
export const g = 9.81
const drawn = compile().gear
export const threePoint = drawn.threePoint // fuselage pitch with all three wheels down, resting on level ground
// Where the wheels meet level ground at rest, from the plane's reference point (its position),
// matching the drawn gear: main wheels ahead and out to the sides, tailwheel far behind.
const mainAhead = drawn.mainAhead
const tailBehind = drawn.tailBehind
const track = drawn.track
const toBody = (forward: number, up: number): [number, number] => [
  forward * Math.cos(threePoint) + up * Math.sin(threePoint),
  -forward * Math.sin(threePoint) + up * Math.cos(threePoint),
]

// radius m (the drawn tyre; its drag and mass are the parts list's); sink: the touchdown descent
// rate the gear survives, m/s; roll and rough: rolling friction on gravel and off the strip;
// brake: the most a heel brake holds on one wheel, N: a PA-18's drum brake about 280 N m at the
// axle (judgement: enough to hold a run-up, not a full-power static run, as Cub pilots describe
// them), so the bigger tyre brakes less (a locked tire still skids beyond its grip); spring N/m and
// travel m of each main leg with its tire; bumps: how much of the ground's roughness reaches the
// airframe, as big soft tires swallow rocks and tussocks.
const brake = 280 // N m
export const tires = {
  Tundra: { radius: 0.48, sink: 5.5, roll: 0.045, rough: 0.07, brake: brake / 0.48, spring: 30000, travel: 0.3, bumps: 0.5 },
  Standard: { radius: 0.33, sink: 3.6, roll: 0.025, rough: 0.18, brake: brake / 0.33, spring: 45000, travel: 0.18, bumps: 1 },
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
export const clearance = (t: Tire) => drawn.height + t.radius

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
// Each tyre's struts, sized so N72AK at its default loading (one pilot, full tanks) rests exactly
// at `clearance` and `threePoint`: the static load on each strut from where its centre of gravity
// falls between the wheels. Other loadings compress the same springs more or less.
function struts(name: Wheels, craft: Craft) {
  const t = tires[name]
  const { mass, cg } = massProperties(craft, defaultLoad())
  // The centre of gravity's distance ahead of the reference point along level ground.
  const cgAhead = cg[0] * Math.cos(threePoint) - cg[1] * Math.sin(threePoint)
  const main = mainAhead - cgAhead,
    tail = tailBehind + cgAhead
  const tailLoad = (mass * g * main) / (main + tail)
  const mainLoad = (mass * g - tailLoad) / 2
  return [
    strut(t, mainAhead, -track, mainLoad, t.spring, t.travel),
    strut(t, mainAhead, track, mainLoad, t.spring, t.travel),
    strut(t, -tailBehind, 0, tailLoad, 16000, 0.12),
  ]
}
const built = new Map<Wheels, Strut[]>()
export const gear = (w: Wheels) => {
  let s = built.get(w)
  if (!s) built.set(w, (s = struts(w, compile(w))))
  return s
}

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
