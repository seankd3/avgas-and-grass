// What hitting things does to N72AK. The airplane is a set of parts, each from 0 (as it left
// the shop) to 1 (destroyed). Damage comes only from cause: how hard and in what direction a
// contact point (a wheel, the tail, a wingtip, the propeller's arc, the belly, the nose, the top)
// meets the ground, the water or a tree. Damage then changes the numbers the flight model already
// flies by: drag, each wing's lift, the controls' authority, the gear's springs and geometry, the
// propeller's thrust and the engine's power. Nothing here ends a flight by itself except a crash no
// one walks away from, and that plays out in the physics before it ends.
//
// Contacts are hard points with a crush strength: the airframe pushes back up to the force its
// structure holds, then yields, and the yield stays in it as a dent. That is the light soft-body
// behaviour: a crumpled wingtip is shorter afterwards, a crushed nose sits lower. What crushing
// takes out of the motion is gone: nothing here springs back.
// Forces and positions use the flight model's body axes: forward, up, right (m, N).
import { clamp, smooth } from '../land'
import { overload } from './floats'
import { propeller as disc, wingtips, type Fitted, type Strut } from './gear'

type V3 = [number, number, number]

export const parts = [
  'legLeft', 'legRight', // main gear vees: bent, then folded
  'bungeeLeft', 'bungeeRight', // the shock cord on each leg: stretched, then snapped
  'tyreLeft', 'tyreRight', // flat or burst
  'tailwheel',
  'prop', // blade bend
  'engine', // shock load: a sudden stoppage, a cracked mount; 0.85 and up it will not turn
  'strutLeft', 'strutRight', // wing lift struts
  'tipLeft', 'tipRight', // wingtip bows and leading edges
  'fabricLeft', 'fabricRight', 'fabricBody', // torn fabric (taped tears count a quarter)
  'frame', // the welded tube fuselage
  'aileronLeft', 'aileronRight', 'elevator', 'rudder', // surfaces, hinges and cables
  'windshield', 'doors',
  'tankLeft', 'tankRight', // wing tanks: a split seam leaks
  'floatLeft', 'floatRight', // bottoms stove in, compartments flooding
] as const
export type Part = (typeof parts)[number]

// A dent in the skin, for the airplane's drawing: where (body axes), which way it was pushed (unit,
// body axes), how deep and over how wide a patch, m.
export type Dent = { at: V3; dir: V3; depth: number; radius: number }
// A fabric tear: where, how long (m), and whether duct tape holds it down.
export type Tear = { at: V3; size: number; taped: boolean }

export type State = {
  parts: Record<Part, number>
  crush: Record<Point, number> // permanent crush at each hard point, m
  dents: Dent[]
  tears: Tear[]
  water: number // water through the engine's intake, 0 dry to 1 drowned
}

export const intact = (): State => ({
  parts: Object.fromEntries(parts.map((p) => [p, 0])) as Record<Part, number>,
  crush: Object.fromEntries(pointNames.map((p) => [p, 0])) as Record<Point, number>,
  dents: [],
  tears: [],
  water: 0,
})

// A saved state read back: fields added later default to intact, and nothing out of range survives.
export function normalize(s: Partial<State> | undefined | null): State {
  const d = intact()
  if (!s || typeof s !== 'object') return d
  for (const p of parts) d.parts[p] = clamp(Number(s.parts?.[p]) || 0)
  for (const p of pointNames) d.crush[p] = clamp(Number(s.crush?.[p]) || 0, 0, hard[p].most)
  const v3 = (v: unknown): v is V3 => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  d.dents = (Array.isArray(s.dents) ? s.dents : []).filter((x) => x && v3(x.at) && v3(x.dir)).slice(-maxDents)
  d.tears = (Array.isArray(s.tears) ? s.tears : []).filter((x) => x && v3(x.at)).slice(-maxTears)
  d.water = clamp(Number(s.water) || 0)
  return d
}

export const damaged = (s: State) => parts.some((p) => s.parts[p] > 0.005) || s.water > 0.01

// ── Hard points ──────────────────────────────────────────────────────────────────────────────
// Each point's crush strength (N) is the force its structure carries before it yields, its reach
// (m) how far it can crush before the crush reaches the pilot (Infinity where it never does), and
// `parts` what each metre of crush costs which parts. In water the point is a blunt shape: `width`
// across the flow, `float` its waterplane area for buoyancy (m²). Strengths are judgement, scaled
// from the PA-18's limit loads (3.8 g at 1,750 lb on the wing, about 7 g crash loads on the seat):
// the engine mount and firewall hold about 11 g of the airplane's weight before they fold.
type Hard = {
  at: V3
  strength: number
  reach: number
  inward: V3 // the direction the point crushes (unit, body axes)
  most: number // how far it can crush before it is down to structure that doesn't fold, m
  parts: [Part, number][]
  width: number
  float: number
  scrape: [Part, number][] // what each kJ of sliding wears through
  radius: number // the drawn dent's size
  behind?: Point // what it is driven back into once it folds no further, and rides on
}
const tipY = wingtips[0][1]
const layout = {
  nose: { at: [1.78, -0.36, 0], strength: 70000, reach: 1.3, most: 1.6, inward: [-0.9, 0.44, 0], parts: [['engine', 1.4], ['frame', 0.6], ['windshield', 0.7], ['doors', 0.5]], width: 0.75, float: 0.35, scrape: [['frame', 0.004]], radius: 0.45 },
  belly: { at: [0.62, -0.58, 0], strength: 60000, reach: 0.6, most: 0.7, inward: [0, 1, 0], parts: [['frame', 1.8], ['fabricBody', 1.2], ['doors', 0.8]], width: 0.7, float: 1.1, scrape: [['fabricBody', 0.006]], radius: 0.5 },
  aft: { at: [-1.4, -0.42, 0], strength: 30000, reach: Infinity, most: 0.4, inward: [0, 1, 0], parts: [['frame', 1.2], ['fabricBody', 1.5]], width: 0.6, float: 0.8, scrape: [['fabricBody', 0.01]], radius: 0.5 },
  tail: { at: [-4.36, -0.16, 0], strength: 15000, reach: Infinity, most: 0.35, inward: [0.3, 0.95, 0], parts: [['tailwheel', 2], ['elevator', 1.5], ['rudder', 1.5], ['frame', 0.6]], width: 0.3, float: 0.25, scrape: [['fabricBody', 0.01]], radius: 0.3 },
  tipLeft: { at: [wingtips[0][0], tipY, wingtips[0][2]], strength: 6000, reach: Infinity, most: 0.8, inward: [-0.36, 0.66, 0.66], parts: [['tipLeft', 2.5], ['aileronLeft', 1.2], ['fabricLeft', 0.8], ['strutLeft', 0.6], ['tankLeft', 0.3]], width: 1.2, float: 1.4, scrape: [['tipLeft', 0.02], ['fabricLeft', 0.01]], radius: 0.6 },
  tipRight: { at: [wingtips[1][0], tipY, wingtips[1][2]], strength: 6000, reach: Infinity, most: 0.8, inward: [-0.36, 0.66, -0.66], parts: [['tipRight', 2.5], ['aileronRight', 1.2], ['fabricRight', 0.8], ['strutRight', 0.6], ['tankRight', 0.3]], width: 1.2, float: 1.4, scrape: [['tipRight', 0.02], ['fabricRight', 0.01]], radius: 0.6 },
  // Upside down: the cabin roof under the wing's centre section, and the top of the fin.
  top: { at: [0.1, 1.16, 0], strength: 35000, reach: 0.45, most: 0.6, inward: [0, -1, 0], parts: [['windshield', 1.6], ['tankLeft', 1], ['tankRight', 1], ['fabricLeft', 0.6], ['fabricRight', 0.6], ['frame', 1]], width: 1.5, float: 2.4, scrape: [['fabricLeft', 0.005], ['fabricRight', 0.005]], radius: 0.6 },
  // The spinner and crank flange: what the airplane stands on once it's up on its nose.
  spinner: { at: [2.12, 0.03, 0], strength: 40000, reach: Infinity, most: 0.15, inward: [-1, 0, 0], parts: [['prop', 2], ['engine', 2]], width: 0.3, float: 0.05, scrape: [['prop', 0.01]], radius: 0.25, behind: 'nose' },
  fin: { at: [-4.62, 1.3, 0], strength: 8000, reach: Infinity, most: 0.5, inward: [0, -1, 0], parts: [['rudder', 2.5], ['fabricBody', 0.5]], width: 0.25, float: 0.15, scrape: [['rudder', 0.02]], radius: 0.35 },
} satisfies Record<string, Omit<Hard, 'behind'> & { behind?: 'nose' }>
export type Point = keyof typeof layout
const pointNames = Object.keys(layout) as Point[]
const hard: Record<Point, Hard> = layout
export const points = hard
// How stiff the structure is before it yields, N/m, and how fast the ground lifts out a point that is
// still in it, m/s. The second is all the bounce a wreck has. Judgement.
const stiffness = 2e6,
  settling = 0.8,
  folded = 3 // times its strength, what a point holds once it folds no further: past that the ground gives

// The water. Planing lift on a wetted surface grows with speed squared, and a round tyre only
// planes once it runs fast enough to throw the water aside instead of pushing it ahead: below about
// the hydroplaning speed (NASA TN D-2056: 9√psi kt) it ploughs. Tundra tyres at 6 psi plane from
// about 22 kt; 8.00-6 standards at 24 psi need 44 kt. Lift and drag coefficients are judgement,
// set so a tundra tyre skims at 50 kt and digs in at 15 (bush pilots skim rivers at near flying
// speed; slow, the airplane noses over).
export const waterDensity = 1000
// Skis carry the airplane at about 1 psi, so they skim early.
const pressure = { Tundra: 6, Standard: 24, Skis: 1 } satisfies Record<Fitted, number>
export const planingSpeed = (w: Fitted) => (9 * Math.sqrt(pressure[w])) / 1.94384 // m/s

// The force of water on one immersed shape, world axes with up y: lift along up, drag against the
// motion along the surface, buoyancy and the slam of falling onto it. `depth` how far the shape's
// lowest point is under the surface, `round` its radius of curvature fore and aft (m), `width`
// across, `float` its waterplane area (m²), `plane` the speed it starts to plane (m/s).
// `mass` is the shape's effective mass (kg) and `dt` the step: the drag and damping never take out
// more than half the shape's motion in one step, which keeps light points stable.
export function waterForce(depth: number, v: V3, round: number, width: number, float: number, plane: number, mass = Infinity, dt = 1): V3 {
  if (depth <= 0) return [0, 0, 0]
  const d = Math.min(depth, 2 * round)
  const chord = 2 * Math.sqrt(Math.max(0, 2 * round * d - d * d)) || 2 * round
  const wetted = width * Math.max(chord, 0.02)
  const frontal = width * d
  const speed = Math.hypot(v[0], v[2])
  const q = 0.5 * waterDensity * speed * speed
  const planing = smooth(0.6 * plane, 1.8 * plane, speed)
  const lift = q * 0.9 * planing * wetted
  // Below planing the shape shoves a bow wave: blunt-body drag on its frontal area. Planing, the
  // water peels off the bottom instead and the drag is mostly spray and skin.
  const drag = Math.min(q * ((1 - 0.6 * planing) * frontal + 0.04 * wetted), (0.5 * mass * speed) / dt)
  const buoyancy = waterDensity * 9.81 * float * Math.min(depth, 2 * round)
  // Falling onto the water: a slam that grows with sink speed squared, and some damping both ways.
  const slamRaw = (v[1] < 0 ? 0.5 * waterDensity * v[1] * v[1] * wetted : 0) - 1500 * width * v[1]
  const slam = Math.sign(slamRaw) * Math.min(Math.abs(slamRaw), (0.5 * mass * Math.abs(v[1])) / dt)
  const along = speed > 1e-3 ? drag / speed : 0
  return [-v[0] * along, lift + buoyancy + slam, -v[2] * along]
}

// ── What the damage does to the airplane ──────────────────────────────────────────────────────
export type Effects = {
  drag: number // extra drag area, m²
  dragLeft: number // of which on each wing, for the yaw it brings
  dragRight: number
  liftLeft: number // share of each wing's lift lost, 0..1
  liftRight: number
  aileron: number // control authority, 0 jammed to 1
  elevator: number
  rudder: number
  thrust: number // share of the propeller's thrust left
  load: number // the propeller's torque as a share of a straight one's: bent blades drag
  engine: number // share of the engine's power left from internal mechanical damage alone
  power: number // share of the engine's power left
  seized: boolean // the engine will not turn
  drowned: number // share of the cylinders' work lost to water through the intake
  vibration: number // 0 smooth to 1 shaking the panel blurred
  leak: [number, number] // fuel leaking from each wing tank, L/s
  roll: number // a bent frame's built-in roll, N m per unit dynamic pressure
  strut: number // the lowest load factor a damaged lift strut carries before the wing folds
  flooded: [number, number] // share of each float's buoyancy lost to water inside
}
const none: Effects = {
  drag: 0, dragLeft: 0, dragRight: 0, liftLeft: 0, liftRight: 0, aileron: 1, elevator: 1, rudder: 1, thrust: 1, load: 1,
  engine: 1, power: 1, seized: false, drowned: 0, vibration: 0, leak: [0, 0], roll: 0, strut: Infinity, flooded: [0, 0],
}
// Taped fabric still costs a quarter of a torn panel's drag; the tears list says which are taped.
function fabric(s: State, side: 'Left' | 'Right' | 'Body') {
  return s.parts[`fabric${side}`]
}
export function effects(s: State): Effects {
  const p = s.parts
  if (!damaged(s)) return none
  const wing = (side: 'Left' | 'Right') => 0.32 * fabric(s, side) + 0.09 * p[`tip${side}`] + 0.03 * p[`strut${side}`]
  const dragLeft = wing('Left'),
    dragRight = wing('Right')
  const fold = (i: 0 | 1) => folding(s, i)
  const drag =
    dragLeft +
    dragRight +
    0.15 * p.fabricBody +
    0.08 * p.frame +
    0.12 * smooth(0.3, 0.6, p.doors) +
    0.25 * smooth(0.6, 1, p.windshield) +
    0.06 * (fold(0) + fold(1)) +
    0.03 * (p.elevator + p.rudder) +
    0.05 * p.tailwheel
  const lift = (side: 'Left' | 'Right') => clamp(0.4 * fabric(s, side) + 0.14 * p[`tip${side}`] + 0.06 * p[`strut${side}`], 0, 0.6)
  const authority = (d: number) => clamp(1 - 1.1 * smooth(0.1, 0.95, d))
  const strut = Math.max(p.strutLeft, p.strutRight)
  const engine = 1 - 0.7 * smooth(0.1, 0.85, p.engine)
  const drowned = smooth(0.05, 0.4, s.water)
  return {
    drag,
    dragLeft,
    dragRight,
    liftLeft: lift('Left'),
    liftRight: lift('Right'),
    aileron: authority(Math.max(p.aileronLeft, p.aileronRight) * 0.7 + Math.min(p.aileronLeft, p.aileronRight) * 0.3),
    elevator: authority(p.elevator),
    rudder: authority(p.rudder),
    // A bent blade loses pitch and twist where most of the thrust is made; its drag holds the rpm
    // down about 10 % at full bend (judgement, from prop-strike reports: rough and down on rpm).
    thrust: 1 - 0.55 * p.prop,
    load: 1 + 0.35 * p.prop,
    engine,
    power: Math.max(0, engine - 0.5 * drowned),
    seized: p.engine >= 0.85 || s.water >= 0.4,
    drowned,
    vibration: clamp(1.6 * p.prop + 0.6 * smooth(0.3, 0.85, p.engine)),
    // A split seam drains a full tank in about 20 minutes (judgement).
    leak: [0.06 * smooth(0.15, 0.8, p.tankLeft), 0.06 * smooth(0.15, 0.8, p.tankRight)],
    roll: 0.9 * p.frame,
    // The PA-18's limit load is 3.8 g; a strut bent by half carries about half of it.
    strut: strut > 0.2 ? 3.8 * (1 - 0.8 * strut) : Infinity,
    // Popped seams weep and are pumped out; a torn bottom floods most of its compartments.
    flooded: [0.75 * smooth(0.25, 1, p.floatLeft), 0.75 * smooth(0.25, 1, p.floatRight)],
  }
}

// How far a main leg has folded: 0 straight, small while bent, 1 folded flat under the wing.
export function folding(s: State, wheel: 0 | 1) {
  const d = s.parts[wheel ? 'legRight' : 'legLeft']
  return d < 0.35 ? 0 : d < 0.8 ? (0.15 * (d - 0.35)) / 0.45 : 1
}
// The vee pivots at the lower longeron (0.347 m out, 0.36 m down, as src/airframe/gear.ts draws
// it) and folds up and out about it, 0.9 rad when flat.
export const foldAngle = 0.9
// What a leg pushes back with while its tubes buckle, N, and the work that takes, J: half of what it
// holds standing, over most of the way up (judgement).
export const buckle = { force: 20000, work: 12000 }
export const legPivot = { out: 0.347, up: -0.36 }

// The strut each wheel stands on, with its damage: a bent or folded leg moves the axle up and out
// and stops carrying load; a snapped bungee leaves the leg soft; a flat tyre runs on its rim.
// Returns the same object while undamaged, so the gear's own numbers are untouched.
export function strut(s: Strut, i: number, d: State, tyred = true): Strut {
  if (i === 2) {
    const t = d.parts.tailwheel
    if (t < 0.05) return s
    return { ...s, radius: s.radius * (1 - 0.6 * smooth(0.4, 0.9, t)), spring: s.spring * (1 - 0.7 * smooth(0.3, 0.9, t)), steer: t < 0.4, grip: s.grip * (1 - 0.5 * t) }
  }
  const side = i ? 'Right' : 'Left'
  const fold = folding(d, i as 0 | 1)
  const bungee = d.parts[`bungee${side}`]
  const tyre = tyred ? d.parts[`tyre${side}`] : 0 // on skis the tyres wait in the shop
  if (fold === 0 && bungee < 0.02 && tyre < 0.05) return s
  const flat = smooth(0.4, 0.8, tyre)
  const soft = (1 - 0.75 * bungee) * (1 - 0.85 * fold)
  const angle = foldAngle * fold,
    c = Math.cos(angle),
    sn = Math.sin(angle)
  const dx = Math.abs(s.at[2]) - legPivot.out,
    dy = s.at[1] - legPivot.up
  return {
    ...s,
    at: [s.at[0], legPivot.up + dx * sn + dy * c, Math.sign(s.at[2]) * (legPivot.out + dx * c - dy * sn)],
    radius: s.radius * (1 - 0.35 * flat),
    spring: s.spring * soft,
    // With the cord gone the leg rides on its stops: soft, but it rubs rather than bounces.
    damper: s.damper * (1 + bungee) * (1 - 0.85 * fold),
    grip: s.grip * (1 - 0.4 * flat),
  }
}
// Rolling drag of each wheel against a sound one: a flat tyre or a bent leg scrubs.
export function rolling(d: State, wheel: number, tyred = true) {
  if (wheel === 2) return 1 + 4 * smooth(0.4, 0.9, d.parts.tailwheel)
  const side = wheel ? 'Right' : 'Left'
  return 1 + (tyred ? 5 * smooth(0.4, 0.8, d.parts[`tyre${side}`]) : 0) + 3 * folding(d, wheel as 0 | 1)
}

// Corrections to the air model's loads for the damage (body axes forward, up, right; moments
// about them as src/sim/aero gives them: roll, yaw about up, pitch about right). `velocity` the
// relative wind in body axes, `lift` the air model's normal force, `thrust` the propeller's.
export function aeroLoads(e: Effects, velocity: V3, density: number, lift: number, thrust: number) {
  const force: V3 = [0, 0, 0],
    moment: V3 = [0, 0, 0]
  if (e === none) return { force, moment }
  const V = Math.hypot(velocity[0], velocity[1], velocity[2])
  const q = 0.5 * density * V * V
  if (V > 0.5) for (let k = 0; k < 3; k++) force[k] -= (q * e.drag * velocity[k]) / V
  // Each wing carries about half the lift with its centre of pressure 42 % of the way out.
  const arm = 0.42 * Math.abs(wingtips[1][2])
  force[1] -= (lift * (e.liftLeft + e.liftRight)) / 2
  moment[0] += ((e.liftRight - e.liftLeft) * lift * arm) / 2
  moment[1] -= (e.dragRight - e.dragLeft) * q * arm
  moment[0] += e.roll * q
  force[0] -= (1 - e.thrust) * thrust
  return { force, moment }
}

// ── Contact and damage, one step at a time ────────────────────────────────────────────────────
export type Event = {
  kind: 'crunch' | 'scrape' | 'tear' | 'stress' | 'prop' | 'splash' | 'stop' | 'burst'
  at: V3 // where, body axes
  strength: number // 0 a tap to 1 as hard as it gets
}
export type Struck = 'cabin' | 'left' | 'right'
// The body forward, up and right: its natural frequency (rad/s), damping, and the response in g
// that badly hurts half of people, pushed toward the minus side and the plus side of the axis.
// Forward is a step below the standard's 46, which wants a seat made to the body.
const body = [
  { stiff: 62.8, damping: 0.2, most: [35, 40] },
  { stiff: 52.9, damping: 0.224, most: [15, 22.8] },
  { stiff: 58, damping: 0.09, most: [22, 22] },
]
const yielding = 0.25 // m a trunk or a wall, and the pilot's straps, give besides
// The transient side of damage on one airplane: what touched last step, the sounds and splashes
// it owes, and the pilot's injuries. None of it is saved.
export class Tracker {
  events: Event[] = []
  touching = new Set<string>()
  injury = 0 // points this flight, as src/player/health counts them
  fatal = false // a crush reached the pilot, or the injuries did
  wet = 0 // how hard the airplane is in the water, 0..1, for spray
  stalled = false // this step a blade dug in and stopped the crank
  scraping = 0 // 0..1, for the scrape loop
  buckling = [0, 0] // the work each leg has yet to take as it goes over, J
  private v?: V3 // the airplane's velocity as the last step left it
  private blow = { a: [0, 0, 0] as V3, left: 0 } // how a strike slows the cabin, m/s², and for how much longer, s
  private sway = [[0, 0], [0, 0], [0, 0]] // how far the body has sunk into the seat and straps, m, and how fast
  private worst = 0 // the harm of the blow being felt
  private owed = new Map<string, number>()
  private heights = new Map<string, [number, number, Water]>()
  invalidateHeights() { this.heights.clear() }
  // The ground and water under a contact point, sampled again only once the point has moved
  // 20 cm: the terrain is smooth at that scale and the hard points don't feel the gravel's bumps.
  height(key: string, x: number, z: number, ground: (x: number, z: number) => Water) {
    const last = this.heights.get(key)
    if (last && Math.abs(last[0] - x) + Math.abs(last[1] - z) < 0.2) return last[2]
    const h = ground(x, z)
    this.heights.set(key, [x, z, h])
    return h
  }
  emit(kind: Event['kind'], at: V3, strength: number) {
    if (strength < 0.02) return
    if (this.events.length >= 48) this.events.shift()
    this.events.push({ kind, at, strength: clamp(strength) })
  }
  // Collect small amounts until they are worth a sound.
  owe(key: string, kind: Event['kind'], at: V3, amount: number, unit: number) {
    const total = (this.owed.get(key) ?? 0) + amount
    if (total >= unit) {
      this.emit(kind, at, total / (4 * unit))
      this.owed.set(key, 0)
    } else this.owed.set(key, total)
  }
  /**
   * What the airplane lost to something solid holding `struck` since the last step ended, moving at
   * `v` now and weighing `mass` kg: the part that was struck folds by the energy, and the cabin slows
   * over that distance. Returns what is still held.
   */
  settle(s: State, struck: Struck | null, v: V3, mass: number) {
    const was = this.v
    this.v = [...v]
    if (!was || !struck) return struck
    const lost: V3 = [v[0] - was[0], v[1] - was[1], v[2] - was[2]]
    if (Math.hypot(...lost) < 1e-3) return null
    const before = Math.hypot(...was), after = Math.hypot(...v)
    // What goes on with the airplane, a snapped tree or a moose, takes its share of the energy along.
    // That leaves this much to fold metal, which is all of it when the airplane stops dead.
    const crush = crumple(s, this, struck, 0.5 * mass * before * Math.hypot(...lost))
    // The greater of this and what is left of the blow so far sets the time; the lesser joins it.
    const greater = Math.hypot(...lost) > Math.hypot(...this.blow.a) * this.blow.left
    const left = greater ? (2 * (crush + yielding)) / (before + after) : this.blow.left
    for (let k = 0; k < 3; k++) this.blow.a[k] = (this.blow.a[k] * this.blow.left + lost[k]) / left
    this.blow.left = left
    return struck
  }
  // The pilot in the seat as a sprung, damped mass on each axis: Brinkley's dynamic response model,
  // by which seats and capsules are judged (NASA-STD-3001). A knock too short to move the body does
  // no harm; what is held long enough does, soonest up the spine and sideways. At 1 on this scale
  // about half are badly hurt. From there to no one living is judgement, after crash surveys: flat
  // onto the belly, 10 m/s is walked away from and 14 is not survived.
  feel(v: V3, axes: readonly [V3, V3, V3], dt: number) {
    if (this.v) {
      const a: V3 = [0, 0, 0]
      for (let k = 0; k < 3; k++) a[k] = (v[k] - this.v[k]) / dt + (this.blow.left > 0 ? (this.blow.a[k] * Math.min(this.blow.left, dt)) / dt : 0)
      this.blow.left = Math.max(0, this.blow.left - dt)
      let strain = 0
      for (let k = 0; k < 3; k++) {
        const { stiff, damping, most } = body[k], sway = this.sway[k]
        const push = a[0] * axes[k][0] + a[1] * axes[k][1] + a[2] * axes[k][2]
        const n = Math.ceil(dt * 240)
        for (let i = 0; i < n; i++) {
          sway[1] += ((push - 2 * damping * stiff * sway[1] - stiff * stiff * sway[0]) * dt) / n
          sway[0] += (sway[1] * dt) / n
        }
        const g = (stiff * stiff * sway[0]) / 9.81
        strain += (g / (g > 0 ? most[1] : most[0])) ** 2
      }
      const harm = 100 * Math.max(0, (Math.sqrt(strain) - 0.75) / 0.6)
      // One blow counts once, at its worst. The next, a breath later, counts again.
      if (harm > this.worst) this.injury += harm - this.worst
      this.worst = Math.max(harm, this.worst * (1 - dt))
    }
    this.v = [...v]
    if (this.injury >= 100) this.fatal = true
  }
  reset() {
    this.events.length = 0
    this.touching.clear()
    this.injury = this.worst = this.wet = this.scraping = this.blow.left = 0
    this.fatal = false
    this.buckling.fill(0)
    this.v = undefined
    for (const sway of this.sway) sway.fill(0)
    this.owed.clear()
    this.heights.clear()
  }
}

const maxDents = 40,
  maxTears = 12
function hurt(s: State, part: Part, amount: number) {
  if (amount > 0) s.parts[part] = clamp(s.parts[part] + amount)
}
function dent(s: State, at: V3, dir: V3, depth: number, radius: number) {
  // Grow a dent already near this spot rather than stacking new ones.
  const near = s.dents.find((d) => Math.hypot(d.at[0] - at[0], d.at[1] - at[1], d.at[2] - at[2]) < radius * 0.5)
  if (near) near.depth = Math.min(0.6, near.depth + depth)
  else {
    if (s.dents.length >= maxDents) s.dents.shift()
    s.dents.push({ at: [...at], dir: [...dir], depth: Math.min(0.6, depth), radius })
  }
}
const fabricTears: [Part, V3][] = [
  ['fabricLeft', [-0.2, 1.12, -3.2]],
  ['fabricRight', [-0.2, 1.12, 3.2]],
  ['fabricBody', [-2.2, -0.1, 0.36]],
]
// A new tear each time a fabric panel's damage crosses another fifth.
function tearing(s: State, t: Tracker, before: Record<Part, number>) {
  for (const [part, base] of fabricTears) {
    const was = Math.floor(before[part] * 5),
      now = Math.floor(s.parts[part] * 5)
    for (let k = was; k < now && s.tears.length < maxTears; k++) {
      const n = s.tears.length
      const at: V3 = [base[0] + 0.35 * Math.sin(n * 2.3), base[1], base[2] + 0.7 * Math.cos(n * 1.7) * Math.sign(base[2] || 1)]
      if (part === 'fabricBody') at[2] = (n % 2 ? -1 : 1) * 0.36
      s.tears.push({ at, size: 0.25 + 0.15 * ((n * 7) % 3), taped: false })
      t.emit('tear', at, 0.5 + 0.1 * k)
    }
  }
}

// One step of every hard point against the ground under it and the water on it. `ctx` gives the
// airplane's pose and lets the contacts push on it. Mutates the damage state.
// The bed under a point and the surface over it: the river's bed below sea level and the sea
// level over it, a lake's or stream's bed and level inland, or the dry ground twice.
export type Water = [bed: number, surface: number]
export type Contact = {
  world(b: V3): V3 // a body-axes offset to world axes
  position: V3 // the reference point, world
  // World velocity of a point at world offset `arm` from the reference point, as this step will leave
  // it with every push so far: points side by side then share a blow instead of each stopping it all.
  velocity(arm: V3): V3
  push(arm: V3, force: V3): void // a world force at a world offset from the reference point
  effective(arm: V3, dir: V3): number // the airframe's mass as felt at that point along a direction, kg
  ground(x: number, z: number): Water
  // The highest the ground or water can be near the airplane, cheaply (from the wheels): a point
  // well above it, allowing for slopes, can't be touching and isn't sampled.
  floor: number
  rpm: number
  dt: number
}
// Crush reaching toward the cabin hurts the pilot (judgement: the last 0.8 m of the reach).
const intrusion = (crush: number, by: number, reach: number) =>
  Number.isFinite(reach) ? (by / 0.8) * 100 * smooth(reach - 0.8, reach, crush) : 0
// The ground's push up on a point `solid` metres into it and rising at `up`, N: a stiff spring and a
// damper that takes out nearly all of the closing speed, so what the ground stops it does not throw back.
const bearing = (solid: number, up: number, mass: number, dt: number, most: number) => {
  const damper = (0.6 * mass) / dt
  return clamp(Math.min(Math.min(400000, (0.25 * mass) / (dt * dt)) * solid, damper * settling) - damper * up, 0, most)
}
export function contacts(s: State, t: Tracker, c: Contact) {
  const before = { ...s.parts }
  const stopped = t.stalled
  t.stalled = false
  let scraping = 0
  for (const name of pointNames) {
    const h = hard[name]
    const crush = s.crush[name]
    const local: V3 = [h.at[0] + h.inward[0] * crush, h.at[1] + h.inward[1] * crush, h.at[2] + h.inward[2] * crush]
    if (h.behind) for (let k = 0; k < 3; k++) local[k] += hard[h.behind].inward[k] * s.crush[h.behind]
    const arm = c.world(local)
    const x = c.position[0] + arm[0],
      y = c.position[1] + arm[1],
      z = c.position[2] + arm[2]
    if (y - c.floor > 0.5 + 0.3 * Math.hypot(arm[0], arm[2])) {
      t.touching.delete(name)
      continue
    }
    const [bed, top] = t.height(name, x, z, c.ground)
    const solid = bed - y
    const wet = top > bed ? top - y : 0
    if (solid <= 0 && wet <= 0) {
      t.touching.delete(name)
      continue
    }
    const v = c.velocity(arm)
    const force: V3 = [0, 0, 0]
    let floating = 0 // buoyancy: it holds the point up without crushing it
    // The airframe as this point feels it: a wingtip is light to push up, the belly heavy. The
    // contact's push and friction are held to what a step can integrate stably for it.
    const lift = c.effective(arm, [0, 1, 0])
    const slide = Math.hypot(v[0], v[2])
    const across = slide > 1e-4 ? c.effective(arm, [v[0] / slide, 0, v[2] / slide]) : lift
    if (solid > 0) {
      const normal = bearing(solid, v[1], lift, c.dt, folded * h.strength)
      force[1] += normal
      const mu = Math.min(0.5 * normal, (0.5 * across * slide) / c.dt)
      const f = slide > 1e-4 ? mu / slide : 0
      force[0] -= v[0] * f
      force[2] -= v[2] * f
      const work = mu * slide * c.dt
      for (const [part, perKJ] of h.scrape) hurt(s, part, (work / 1000) * perKJ)
      scraping = Math.max(scraping, clamp(slide / 12) * clamp(normal / 4000))
      t.owe(name + 'scrape', 'scrape', local, work, 400)
    }
    if (wet > 0) {
      const w = waterForce(wet, v, 0.6, h.width, h.float, 9, Math.min(lift, across), c.dt)
      for (let k = 0; k < 3; k++) force[k] += w[k]
      floating = waterDensity * 9.81 * h.float * Math.min(wet, 1.2)
      t.wet = Math.max(t.wet, clamp(Math.hypot(v[0], v[2]) / 15) * clamp(wet / 0.3))
    }
    // What pushes the point in along the way it folds; buoyancy holds it up without crushing it.
    // One that folds no further drives in the structure it stands on.
    const into: Point = h.behind && crush >= h.most ? h.behind : name
    const { strength, most, reach, parts: costs } = hard[into]
    const inward = c.world(h.inward)
    const load = force[0] * inward[0] + (force[1] - floating) * inward[1] + force[2] * inward[2]
    // Beyond its strength the structure yields: the force holds at the strength, and how far the
    // point is still driven in stays in it as crush, until it is down to what doesn't fold.
    const spare = most - s.crush[into]
    if (load > strength && spare > 0) {
      const scale = strength / load
      force[1] -= floating
      for (let k = 0; k < 3; k++) force[k] *= scale
      force[1] += floating
      const closing = -(v[0] * inward[0] + v[1] * inward[1] + v[2] * inward[2]) * c.dt
      const driven = solid > 0 ? (solid - strength / stiffness) / Math.max(0.3, inward[1]) : closing
      const yieldBy = clamp(driven, 0, spare)
      if (yieldBy > 0) {
        s.crush[into] += yieldBy
        for (const [part, perMetre] of costs) hurt(s, part, yieldBy * perMetre)
        dent(s, hard[into].at, h.inward, yieldBy, hard[into].radius)
        t.owe(into + 'crunch', 'crunch', local, yieldBy, 0.01)
        if (s.crush[into] > reach) t.fatal = true
        t.injury += intrusion(s.crush[into], yieldBy, reach)
      }
    } else if (load > 0.55 * strength) t.owe(name + 'stress', 'stress', local, c.dt, 0.25)
    if (!t.touching.has(name)) {
      t.touching.add(name)
      const closing = Math.max(0, -v[1])
      t.emit(wet > 0 && solid <= 0 ? 'splash' : 'crunch', local, closing / 6)
    }
    c.push(arm, force)
  }
  t.scraping = scraping
  propeller(s, t, c, stopped)
  tearing(s, t, before)
  if (t.injury >= 100) t.fatal = true
}

// The propeller's arc: its lowest blade tip against the ground and the water. Turning, any touch
// bends the blades; a deep one stops the engine dead (a sudden stoppage). Water bends them less
// but drowns the engine once the intake goes under.
function propeller(s: State, t: Tracker, c: Contact, stopped: boolean) {
  const hub = c.world(disc.hub)
  // The lowest point of the disc: straight down from the hub within the disc's plane.
  const axis = c.world([1, 0, 0])
  const down: V3 = [-axis[0] * -axis[1], -1 + axis[1] * axis[1], -axis[2] * -axis[1]]
  const n = Math.hypot(down[0], down[1], down[2]) || 1
  // Bent blades curl back toward the cowl, so they reach less far below the hub.
  const radius = disc.radius * (1 - 0.4 * s.parts.prop)
  const tip: V3 = [hub[0] + (down[0] / n) * radius, hub[1] + (down[1] / n) * radius, hub[2] + (down[2] / n) * radius]
  const x = c.position[0] + tip[0],
    y = c.position[1] + tip[1],
    z = c.position[2] + tip[2]
  const [bed, top] = t.height('prop', x, z, c.ground)
  const solid = bed - y,
    wet = top > bed ? top - y : 0
  const turning = smooth(30, 600, c.rpm)
  const at: V3 = [disc.hub[0], disc.hub[1] - disc.radius, 0]
  // The intake sits under the cowl at about the hub's height.
  const intake = c.position[1] + hub[1] - 0.25
  const [floor, level] = t.height('hub', c.position[0] + hub[0], c.position[2] + hub[2], c.ground)
  if (level > floor && intake < level) s.water = clamp(s.water + c.dt * (c.rpm > 100 ? 2.5 : 0.4) * clamp((level - intake) / 0.2))
  if (solid <= 0 && wet <= 0) {
    t.touching.delete('prop')
    return
  }
  const first = !t.touching.has('prop')
  t.touching.add('prop')
  const depth = Math.max(solid, 0) + 0.25 * Math.max(wet, 0)
  if (turning > 0) {
    const bend = (first ? 0.06 : 0) + 6 * depth * turning * c.dt
    hurt(s, 'prop', bend)
    // A deep strike under power stops the crank in a fraction of a turn.
    if (solid > 0.06 && c.rpm > 900) {
      hurt(s, 'engine', 12 * (solid - 0.06) * c.dt * 60 * turning)
      hurt(s, 'prop', 5 * (solid - 0.06) * c.dt * 60 * turning)
    }
    // A blade buried in the ground stops the crank at any speed; the engine may start again. The
    // faster it was turning, the further the blades curl back and the harder the crank was
    // shock-loaded (a sudden stoppage under power means a teardown).
    if (solid > 0.04) {
      if (c.rpm > 100 && !stopped) {
        t.emit('stop', at, clamp(c.rpm / 2400))
        hurt(s, 'prop', 0.55 * smooth(100, 2200, c.rpm))
        hurt(s, 'engine', 0.45 * smooth(900, 2400, c.rpm))
      }
      t.stalled = true
    }
    if (first) t.emit('prop', at, 0.4 + depth * 3)
    else t.owe('prop', 'prop', at, bend, 0.05)
    if (s.parts.engine >= 0.85 && first) t.emit('stop', at, 1)
  }
  // The blade digs in: it bends rather than springs, and drags at the tip as it ploughs.
  if (solid > 0) {
    const v = c.velocity(tip)
    const normal = bearing(solid, v[1], c.effective(tip, [0, 1, 0]), c.dt, 4000)
    const slide = Math.hypot(v[0], v[2])
    const f = (0.6 * normal) / Math.max(slide, 0.3)
    c.push(tip, [-v[0] * f, normal, -v[2] * f])
  }
}

// A main or tail wheel meets the ground or the water: the leg takes the sink rate at the moment of
// touch (m/s), the tyre the side load as it slides. `sink` is the gear's rated touchdown sink rate.
export function touch(s: State, t: Tracker, wheel: number, rate: number, sink: number, at: V3, tyred = true) {
  const before = { ...s.parts }
  if (wheel === 2) {
    // The tail spring is rated with the mains: a tail slammed down harder than them breaks it.
    hurt(s, 'tailwheel', Math.max(0, rate - 1.1 * sink) / (0.6 * sink))
  } else {
    const side = wheel ? 'Right' : 'Left'
    hurt(s, `bungee${side}`, Math.max(0, rate - 0.8 * sink) / (0.5 * sink))
    hurt(s, `leg${side}`, Math.max(0, rate - 1.05 * sink) / (0.6 * sink))
    if (before[`leg${side}`] < 0.8 && s.parts[`leg${side}`] >= 0.8) t.buckling[wheel] = buckle.work
    if (tyred) hurt(s, `tyre${side}`, Math.max(0, rate - 1.3 * sink) / sink)
    // The fuselage takes the rest through the gear's fittings.
    hurt(s, 'frame', Math.max(0, rate - 1.4 * sink) / (3 * sink))
  }
  const bang = Math.max(0, rate - 0.6 * sink) / sink
  if (bang > 0) t.emit('crunch', at, bang)
  for (const p of parts) if (s.parts[p] - before[p] > 0.05 && (p.startsWith('leg') || p.startsWith('bungee'))) t.emit('stress', at, s.parts[p])
  if (s.parts.tyreLeft >= 0.5 && before.tyreLeft < 0.5) t.emit('burst', at, 1)
  if (s.parts.tyreRight >= 0.5 && before.tyreRight < 0.5) t.emit('burst', at, 1)
}
// A main wheel skidding sideways under load: a ground loop bends the leg it swings on.
export function sideLoad(s: State, wheel: number, slide: number, load: number, weight: number, dt: number) {
  if (wheel === 2) return
  const over = Math.abs(slide) - 3
  if (over > 0) hurt(s, wheel ? 'legRight' : 'legLeft', over * (load / weight) * dt * 0.5)
}
// A wheel in the water: the gear leg carries the tyre's drag, and bends if it is dragged too hard.
export function waterLoad(s: State, wheel: number, drag: number, dt: number) {
  if (wheel === 2) hurt(s, 'tailwheel', (Math.max(0, drag - 3000) / 3000) * dt)
  else hurt(s, wheel ? 'legRight' : 'legLeft', (Math.max(0, drag - 9000) / 9000) * dt * 4)
}

// A float's bottom under a load (N) of water or ground, and the kJ it has just slid over gravel.
// What it cannot carry goes up its struts into the fuselage.
export function floatLoad(s: State, t: Tracker, side: number, load: number, slid: number, dt: number) {
  const broken = overload(load, dt)
  if (!broken && !slid) return
  const part = side ? 'floatRight' : 'floatLeft', at: V3 = [0, -1.6, side ? 1 : -1]
  hurt(s, part, broken + (slid / 1000) * 0.004)
  hurt(s, 'frame', broken * 0.25)
  if (broken) t.owe(part, 'crunch', at, broken, 0.05)
  if (slid) t.owe(part + 'scrape', 'scrape', at, slid, 400)
}

// Into a tree, a building or an animal at `speed` (m/s), with `mass` (kg) behind the blow. `what` is
// the cabin or a wing. Returns how much of the airplane's motion it stops (0..1) if it stands. What
// it costs waits for the next step: a stem that snaps takes only what it took to snap it.
export function obstacle(p: { struck: Struck | null }, what: Struck, speed: number, mass: number) {
  p.struck = what
  return clamp((0.5 * mass * speed * speed) / 60000, 0.3, 1)
}
// The part that was struck takes `energy` J, and folds as far as this says, m.
function crumple(s: State, t: Tracker, what: Struck, energy: number) {
  const before = { ...s.parts }
  let crush: number
  if (what === 'cabin') {
    const { strength, most, reach, at, parts: costs } = hard.nose
    crush = Math.min(most - s.crush.nose, energy / strength)
    s.crush.nose += crush
    for (const [part, perMetre] of costs) hurt(s, part, crush * perMetre)
    hurt(s, 'prop', crush * 3)
    if (crush > 0.005) dent(s, at, [-1, 0, 0], crush, 0.5)
    if (crush > 0 && s.crush.nose > reach) t.fatal = true
    t.injury += intrusion(s.crush.nose, crush, reach)
    t.emit('crunch', at, energy / 40000)
  } else {
    const side = what === 'left' ? 'Left' : 'Right'
    const tip = hard[`tip${side}`]
    // A wing takes a tree on its leading edge: the bay and the strut fold well before the cabin.
    crush = Math.min(1.5, energy / 12000)
    hurt(s, `tip${side}`, crush * 1.2)
    hurt(s, `fabric${side}`, crush * 0.8)
    hurt(s, `strut${side}`, crush * 0.6)
    hurt(s, `aileron${side}`, crush * 0.6)
    hurt(s, `tank${side}`, crush * 0.4)
    if (crush > 0.005) dent(s, [tip.at[0] + 0.5, tip.at[1], tip.at[2] * 0.7], [-1, 0, 0], crush * 0.4, 0.8)
    t.emit('crunch', tip.at, energy / 20000)
  }
  tearing(s, t, before)
  return crush
}

// ── Repairs ──────────────────────────────────────────────────────────────────────────────────
// the shop: parts and labour in 1997 dollars, and hours. Each part's price is for a full
// replacement; less damage costs its share (judgement, from period Univair and Cub Crafters
// prices: a 74DM6 prop overhaul $450 or new $1,700; a gear vee $900; a wing tip bow and recover
// $1,100; a sudden-stoppage teardown $3,500; a Plexiglas windshield $380 plus fitting).
const shop: Record<Part, [number, number]> = {
  legLeft: [900, 8], legRight: [900, 8], bungeeLeft: [60, 2], bungeeRight: [60, 2], tyreLeft: [380, 1], tyreRight: [380, 1],
  tailwheel: [420, 3], prop: [1700, 3], engine: [3500, 40], strutLeft: [520, 6], strutRight: [520, 6],
  tipLeft: [1100, 16], tipRight: [1100, 16], fabricLeft: [1400, 30], fabricRight: [1400, 30], fabricBody: [1600, 36],
  frame: [5200, 80], aileronLeft: [640, 8], aileronRight: [640, 8], elevator: [700, 9], rudder: [520, 7],
  windshield: [380, 4], doors: [300, 4], tankLeft: [600, 6], tankRight: [600, 6],
  floatLeft: [2200, 30], floatRight: [2200, 30],
}
export const shopRate = 48 // $/h, as src/career/economy
export function estimate(s: State) {
  let cost = 0,
    hours = 0
  const lines: { part: Part; cost: number; hours: number }[] = []
  for (const p of parts) {
    const d = s.parts[p]
    if (d < 0.005) continue
    // Anything past half is a replacement; less is a repair at its share.
    const share = d >= 0.5 ? 1 : 0.3 + d
    const [price, h] = shop[p]
    const line = { part: p, cost: Math.round(price * share + h * share * shopRate), hours: h * share }
    lines.push(line)
    cost += line.cost
    hours += line.hours
  }
  if (s.water > 0.01) {
    lines.push({ part: 'engine', cost: Math.round(400 + 6 * shopRate), hours: 6 })
    cost += lines[lines.length - 1].cost
    hours += 6
  }
  return { cost, hours, lines: lines.sort((a, b) => b.cost - a.cost) }
}
export const names: Record<Part, string> = {
  legLeft: 'Left gear leg', legRight: 'Right gear leg', bungeeLeft: 'Left bungee', bungeeRight: 'Right bungee',
  tyreLeft: 'Left tyre', tyreRight: 'Right tyre', tailwheel: 'Tailwheel', prop: 'Propeller', engine: 'Engine (stoppage)',
  strutLeft: 'Left lift strut', strutRight: 'Right lift strut', tipLeft: 'Left wingtip', tipRight: 'Right wingtip',
  fabricLeft: 'Left wing fabric', fabricRight: 'Right wing fabric', fabricBody: 'Fuselage fabric', frame: 'Fuselage frame',
  aileronLeft: 'Left aileron', aileronRight: 'Right aileron', elevator: 'Elevator', rudder: 'Rudder',
  windshield: 'Windshield', doors: 'Doors', tankLeft: 'Left tank', tankRight: 'Right tank',
  floatLeft: 'Left float bottom', floatRight: 'Right float bottom',
}

// What a pilot can do in the field with the toolbox, and how long it takes (minutes): duct tape
// over the fabric tears (they still drag a little but stop flapping and peeling), the spare tube
// in a flat tyre, the plugs pulled and the cylinders blown dry after a dunking, a cracked tank
// seam smeared with fuel-proof sealant. Structure, gear legs and the propeller need the shop.
export type FieldWork = 'tape' | 'tyre' | 'dry' | 'seal'
export function fieldWork(s: State): FieldWork[] {
  const list: FieldWork[] = []
  if (s.tears.some((t) => !t.taped)) list.push('tape')
  if (s.parts.tyreLeft >= 0.3 || s.parts.tyreRight >= 0.3) list.push('tyre')
  if (s.water > 0.01) list.push('dry')
  if (s.parts.tankLeft >= 0.15 || s.parts.tankRight >= 0.15) list.push('seal')
  return list
}
export const fieldMinutes: Record<FieldWork, number> = { tape: 20, tyre: 45, dry: 60, seal: 30 }
export function fieldRepair(s: State, w: FieldWork): State {
  const next = normalize(s)
  const p = next.parts
  switch (w) {
    case 'tape':
      for (const t of next.tears) t.taped = true
      // Taped, a tear costs a quarter of its drag and lift.
      for (const f of ['fabricLeft', 'fabricRight', 'fabricBody'] as const) p[f] = Math.min(p[f], 0.25 * p[f] + 0.02)
      break
    case 'tyre': {
      const worse = p.tyreLeft >= p.tyreRight ? 'tyreLeft' : 'tyreRight'
      p[worse] = 0
      break
    }
    case 'dry':
      next.water = 0
      break
    case 'seal':
      p.tankLeft = Math.min(p.tankLeft, 0.1)
      p.tankRight = Math.min(p.tankRight, 0.1)
      break
  }
  return next
}
