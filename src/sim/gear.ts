import { section, span, tipZ } from '../airframe/planform'
import { compile, defaultLoad, massProperties, type Craft } from './parts/compile'

// Landing gear: two bungee main legs on tires and a leaf-spring tailwheel. Each wheel is a sprung,
// damped strut that meets the terrain under it. Its geometry is the parts list's (as drawn).
export const g = 9.81
export const threePoint = compile().gear.threePoint // default (tundra) attitude

// radius m (the drawn tyre; its drag and mass are the parts list's); sink: the touchdown descent
// rate the gear survives, m/s; roll: gravel friction; sinkDrag: additional drag from a narrow tyre sinking into soft soil;
// brake: the most a heel brake holds on one wheel, N: a PA-18's drum brake about 250 N m at the
// axle (judgement: enough to hold a run-up, not a full-power static run, as Cub pilots describe
// them), so the bigger tyre brakes less (a locked tire still skids beyond its grip); spring N/m and
// travel m of each main leg with its tire; bumps: how much of the ground's roughness reaches the
// airframe, as big soft tires swallow rocks and tussocks.
function dimensions(name: 'Tundra' | 'Standard' | 'Skis') {
  const { radius, width, threePoint, clearance } = compile(name).gear
  return { radius, width, threePoint, clearance, brake: 250 / radius }
}
export const tires = {
  Tundra: { ...dimensions('Tundra'), sink: 5.5, roll: 0.045, sinkDrag: 0, spring: 30000, travel: 0.3, bumps: 0.5 },
  Standard: { ...dimensions('Standard'), sink: 3.6, roll: 0.025, sinkDrag: 0.14, spring: 45000, travel: 0.18, bumps: 1 },
}
export type Wheels = keyof typeof tires
export type Tire = (typeof tires)[Wheels]
// Skis ride the same bungees with no tyre to give, their planks bridge the small bumps, and they
// have no brakes. What they slide on sets their friction (./skis).
export const skis: Tire = { ...dimensions('Skis'), brake: 0, sink: 3.6, roll: 0, sinkDrag: 0, spring: 45000, travel: 0.18, bumps: 0.6 }
export type Fitted = Wheels | 'Skis'
export const undercarriage = (w: Fitted) => (w === 'Skis' ? skis : tires[w])

export type Strut = {
  at: [number, number, number] // free axle in body axes: forward, up, right
  radius: number
  rest: number // compression under the parked plane's weight, m
  spring: number
  damper: number
  travel: number
  grip: number // side friction
  slip: number // slip angle where side grip saturates, rad
  patch: number // the footprint's radius for its twisting friction, m (judgement: a third of its width)
  swivel: boolean // breaks out and castors when forced far sideways
  steer: boolean
}

// Place each free wheel so that the plane rests at exactly `clearance` and `threePoint` with the
// static load on each strut, so a parked plane starts in equilibrium.
function strut(gear: Craft['gear'], right: number, load: number, spring: number, travel: number): Strut {
  let x = load / spring
  for (let i = 0; i < 20; i++) x = load / (spring * (1 + 2 * (x / travel) ** 3))
  const isTail = right === 0
  const axle = isTail ? gear.tail : gear.main
  const contact = gear.contacts[isTail ? 2 : 0]
  return {
    at: [axle[0], axle[1] - x / Math.cos(gear.threePoint), right],
    radius: isTail ? gear.tailwheelRadius : gear.radius,
    rest: x,
    spring,
    damper: 2 * (isTail ? 0.35 : 0.22) * Math.sqrt(spring * (load / g)),
    travel,
    grip: isTail ? 0.7 : 0.6, // mains on gravel, same limit laterally as under braking
    slip: isTail ? 0.05 : 0.14,
    // A plank turned on the spot scrubs along its whole length.
    patch: 'length' in contact ? contact.length / 4 : isTail ? 0.02 : 0.06,
    steer: isTail,
    swivel: isTail,
  }
}
// The struts on each tyre or on skis, sized so N72AK at its default loading (one pilot, full tanks) rests exactly
// at `clearance` and `threePoint`: the static load on each strut from where its centre of gravity
// falls between the wheels. Other loadings compress the same springs more or less.
function struts(name: Fitted, craft: Craft) {
  const t = undercarriage(name)
  const { threePoint, mainAhead, tailBehind, track } = craft.gear
  const { mass, cg } = massProperties(craft, defaultLoad())
  // The centre of gravity's distance ahead of the reference point along level ground.
  const cgAhead = cg[0] * Math.cos(threePoint) - cg[1] * Math.sin(threePoint)
  const main = mainAhead - cgAhead,
    tail = tailBehind + cgAhead
  const tailLoad = (mass * g * main) / (main + tail)
  const mainLoad = (mass * g - tailLoad) / 2
  return [
    strut(craft.gear, -track, mainLoad, t.spring, t.travel),
    strut(craft.gear, track, mainLoad, t.spring, t.travel),
    strut(craft.gear, 0, tailLoad, 16000, 0.12),
  ]
}
const built = new Map<Fitted, Strut[]>()
export const gear = (w: Fitted) => {
  let s = built.get(w)
  if (!s) built.set(w, (s = struts(w, compile(w))))
  return s
}

// Spring force for a compression, stiffening toward the end of travel and bottoming out beyond it.
export function springForce(s: Strut, x: number) {
  const c = Math.min(x, 1.5 * s.travel)
  return s.spring * c * (1 + 2 * (c / s.travel) ** 3)
}

// The share of its side grip a tyre holds at a slip angle: it builds to its peak at `slip`, then
// lets go as the footprint starts to slide, down to four fifths well past it. That is the kinetic
// share for a treaded tyre on gravel and turf (judgement; Jolt's car tyre falls to 0.83 by 20°).
// Past the peak more swing earns less grip, which is what carries a ground loop round.
export const sliding = 0.8
export function sideGrip(s: Strut, slip: number) {
  const r = Math.abs(slip) / s.slip
  if (r <= 1) return r
  const t = Math.min(1, (r - 1) / 2.5)
  return 1 - (1 - sliding) * t * t * (3 - 2 * t)
}

// Points that hit the ground when the plane leans too far: wingtips and the propeller disc.
const tipY = section(span, 1, -1).y
export const wingtips: [number, number, number][] = [
  [-tipZ, tipY, -span],
  [-tipZ, tipY, span],
]
const compiledProp = compile('Tundra').propeller
export const propeller = {
  hub: [...compiledProp.hub] as [number, number, number],
  radius: compiledProp.radius,
}
