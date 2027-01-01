import { baseline, type Season } from './wilderness/seasons'
import { contact } from './wilderness/water'
import { clamp, localPoint, runway, smooth, strips, surveyAltitude, worldBounds } from './land'
import { displacement, sampleSurface, type Surface } from './surface'
import { remainingWater, settleWater, sweepWater, type Sweep } from './sim/tyreWake'
import * as Gear from './sim/gear'
import { g, type Fitted, type Wheels } from './sim/gear'
import { Aero, type AeroOutput, type Surfaces, type WindOffsets } from './sim/aero'
import { pitotHead } from './sim/parts/n72ak'
import type { SurfaceIce } from './sim/icing'
import { airAt, type Air } from './sim/air'
import { engineTorque } from './sim/engine'
import { compile, defaultLoad, envelope, massProperties, type Craft, type Load, type MassState } from './sim/parts/compile'
import * as Damage from './sim/damage'
import * as Mooring from './sim/mooring'
import * as Float from './sim/floats'
import * as Soft from './sim/soft'
import * as Skis from './sim/skis'
import { atHome, harbor, offing, wadeable } from './sim/harbor'
import { current } from './player/afloat'

export const step = 1 / 120
export const rad = Math.PI / 180
export const kt = 1.94384
export const ft = 3.28084
const calm = 3 // m/s: less wind than this cannot stir a parked airplane
export { tires, type Wheels } from './sim/gear'
export type { Load } from './sim/parts/compile'
// brakeLeft and brakeRight (0 to 1) are how hard the pilot presses each heel brake; without them
// `brake` presses both. The brakes build pressure at the speed of a foot (see Plane.brakes).
// From src/systems, optionally: `engine`, the engine's power as a share of a full-throttle static
// run (0 when it isn't running), and `rpm`, the propeller's speed. With `rpm` the propeller turns
// at that speed; without either the flight model runs its own O-320 from the throttle, `mixture`
// (1 full rich) and `carbHeat`.
export type Controls = {
  throttle?: number // absolute hardware position after pickup
  power: number
  pitch: number
  roll: number
  rudder: number
  brake: boolean
  brakeLeft?: number
  brakeRight?: number
  engine?: number
  rpm?: number
  mixture?: number
  carbHeat?: boolean
  empty?: boolean // nobody aboard: the airplane can be hurt, its pilot cannot
  shove?: Shove // someone on the ground leaning on it (src/player/push.ts)
}
/** A push from outside: where, in body axes (forward, up, right of the reference point), and the force in the world, N. */
export type Shove = { at: [number, number, number]; force: [number, number, number] }
export const neutral: Controls = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: false }

type Vec = { x: number; y: number; z: number }
const point = (): Vec => ({ x: 0, y: 0, z: 0 })
const stationPoints = () => ({ root: point(), left: point(), right: point(), tail: point(), hub: point(), pitot: point(), basis: axes(0, 0, 0) })
// What the weather gives the airplane, all optional: the wind (a vector, or a field sampled at the
// airplane), the temperature (°C) and pressure (Pa) where it is, and airframe ice (0 to 1).
export type Weather = {
  wind?: (Vec & { offsets?: WindOffsets }) | ((x: number, y: number, z: number) => Vec)
  temperature?: number
  pressure?: number
  ice?: number
  surfaceIce?: SurfaceIce
  minutes?: number // the calendar, game minutes, for what happens slowly while it stands
  waves?: Float.Waves // the drawn swell over still water, on the step's own clock
}

type V3 = [number, number, number]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const unit = (a: V3) => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
// Body axes in world space, forward, up and right, from heading, pitch and bank.
export function axes(heading: number, pitch: number, bank: number): [V3, V3, V3] {
  const ch = Math.cos(heading),
    sh = Math.sin(heading),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch),
    cb = Math.cos(bank),
    sb = Math.sin(bank)
  const r0: V3 = [ch, 0, sh],
    u0: V3 = [-sh * sp, cp, ch * sp]
  return [
    [sh * cp, sp, -ch * cp],
    [u0[0] * cb + r0[0] * sb, u0[1] * cb + r0[1] * sb, u0[2] * cb + r0[2] * sb],
    [r0[0] * cb - u0[0] * sb, r0[1] * cb - u0[1] * sb, r0[2] * cb - u0[2] * sb],
  ]
}
const toWorld = ([f, u, r]: [V3, V3, V3], b: V3): V3 => [
  f[0] * b[0] + u[0] * b[1] + r[0] * b[2],
  f[1] * b[0] + u[1] * b[1] + r[1] * b[2],
  f[2] * b[0] + u[2] * b[1] + r[2] * b[2],
]
const toward = (from: number, to: number, rate: number) => from + clamp(to - from, -rate, rate)
// Solve the 3×3 system whose columns are J for x in J·x = e, by Cramer's rule.
function solve3(J: number[][], e: number[]) {
  const det = (a: number[], b: number[], c: number[]) =>
    a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1])
  const D = det(J[0], J[1], J[2]) || 1
  return [det(e, J[1], J[2]) / D, det(J[0], e, J[2]) / D, det(J[0], J[1], e) / D]
}
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

// The stick's travel to the elevator's: a light expo, so that small corrections around the trimmed
// attitude are fine on a gamepad's short stick while the full travel still reaches the stops.
// (1 − e)·x + e·x³ with e 0.3, the RC curve Build Lab chose for a controller's stick.
export const shapeStick = (x: number) => 0.7 * x + 0.3 * x * x * x
// A gamepad stick stands for the pilot's pull, not the elevator's angle. The Cub's elevator is on
// cables with no boost, so the air's load on it grows with speed and the same pull moves it less
// the faster it flies: full deflection up to 55 kt, then as 55 kt / airspeed, down to half the
// travel at 110 kt (judgement: chosen so the pitch rate a given stick gives stays about the same
// at every speed, as the stick force per g does in the airplane and as the game felt before).
export const stickFeel = (airspeed: number) => clamp(28.3 / Math.max(airspeed, 1), 0.5, 1)

// The auto-coordination's gains, tuned on this model by rolling into and out of 30° banks with full
// and part stick at 55 to 110 mph (tests/controls.test.ts): rudder per aileron and per roll rate
// (rad/s), scaled up as (vref / airspeed)² at low speed; rudder per radian of sideslip and per
// rad/s of yaw rate off the coordinated turn's; the assist pedal's speed (travel/s); and the
// rate it builds rudder against a steady slip (per radian per second).
const coordination = { vref: 30, lead: 0.4, roll: 0.5, slip: 10, yaw: 0.6, rate: 10, hold: 6 }

// The heels on the brakes from one brake button and the rudder the pilot is holding: both heels
// alike with the feet even, and the more rudder, the less on the other side's heel, as a pilot
// rocks onto the heel of the pedal being pushed. Even at full rudder the other heel keeps a third,
// so the brake turns the Cub tightly without letting the propeller spin it round one held wheel.
// The brake button works both heels; a bumper held picks that side's heel alone (the player's
// chosen mapping: A both, A + LB left only, A + RB right only).
export function heelBrakes(brake: number, side: number) {
  return { brakeLeft: side > 0.05 ? 0 : brake, brakeRight: side < -0.05 ? 0 : brake }
}

function wheelContact() {
  return {
    surface: undefined as Surface | undefined,
    load: 0, // normal force, N
    compressionVel: 0, // m/s along ground normal, positive on compression
    speed: 0, slip: 0, // ground speed and lateral scrub, m/s
    brake: 0,
    ski: false, // a ski, not a tyre
    snow: 0, // snow lying under this wheel, m
    water: 0, // water depth above bed at this wheel, m
    waterLevel: 0, // water surface elevation, m MSL
    // Counter and most recent sink rate (m/s) survive multiple fixed steps per frame.
    impacts: 0, touchdown: 0,
  }
}
export type WheelContact = ReturnType<typeof wheelContact>

export class Plane {
  x = 0
  z = 0
  y = 0
  speed = 0 // true airspeed, m/s
  vx = 0 // velocity over the ground, m/s
  vy = 0
  vz = 0
  throttle = 0
  heading = 0 // where the nose points
  pitch = 0
  bank = 0
  rollRate = 0 // body rates, rad/s: right wing down, nose up, nose right
  pitchRate = 0
  yawRate = 0
  elevator = 0 // control surfaces follow the inputs at the speed of a hand or foot
  aileron = 0
  pedal = 0
  // Heel brake pressure, left and right, 0 to 1. A foot squeezes a Cub's brakes on over a quarter
  // second and lets them off a little faster, so a tap of the brake button only touches them.
  brakes = [0, 0]
  flaps = 0 // flap lever, 0 up to 1 full
  flap = 0 // flap position, follows the lever
  alpha = 0 // the fuselage's angle of attack
  slip = 0 // sideslip angle, positive with the relative wind from the right
  stalled = 0 // share of the wing past its stall, 0 attached to 1 fully stalled
  stallMargin = -1 // the most-stalled wing strip's angle past its stall, rad
  surfaceWetness = 0
  puddleRuns: Sweep[] = []
  /** The snow and mud each wheel is about to roll through, and how far it has sunk in, m. */
  going = [Soft.firm(), Soft.firm(), Soft.firm()]
  sunk = [0, 0, 0]
  /** Which wheels stand on a board laid on the ground (src/player/rescue.ts). */
  boarded = [false, false, false]
  wheelContacts = [wheelContact(), wheelContact(), wheelContact()]
  gearCompression = [0, 0, 0] // left main, right main, tailwheel, m
  rumble = 0 // 0 smooth to 1 violent: how hard the gear is working over the ground
  ground = true
  // Set only when the flight is over: a crash no one walks away from, or flying off the map. The
  // physics plays on with the engine dead and the controls slack until the wreck comes to rest.
  crash = ''
  // What the airplane has been through (src/sim/damage): kept across flights by the career.
  damage: Damage.State = Damage.intact()
  touchdown = 0
  airborne = 0
  time = 0
  destination = 1
  wheels: Wheels = 'Tundra' // the tyres it has, on the airplane or waiting in the shop
  floats = false // on floats, the wheels off
  skis = false // on skis, the wheels off
  rested: number | null = null // the game minute the skis stopped; working them loose moves it on
  anchor: Float.Anchor | null = null // down while it floats with nobody aboard
  vgs = false // leading-edge vortex generators fitted
  trim = 0 // pitch trim, -1 nose down to 1 nose up
  input: Controls = { ...neutral } // the latest controls, for the cockpit to animate
  rpm = 0 // propeller speed
  thrust = 0 // N
  power = 0 // shaft power, W (the flight model's own engine; with the systems' rpm, what the propeller absorbs)
  weather: Weather = {} // from src/weather; empty is still standard air
  // Auto-coordination, a pilot's assist like a sim's auto-rudder: in the air, while the pilot's feet
  // are off the pedals, the pedals move to keep the ball centred. The airplane still flies by its
  // physics; only who works the rudder changes. Off, the Cub's adverse yaw and weak weathercock are
  // the pilot's to handle with the pedals.
  coordinate = true
  assistTrim = 0 // the rudder the assist holds against the engine's steady yaw
  load: Load = defaultLoad()
  moorings = Mooring.loose() // tie-down ropes and wheel chocks, set and removed on foot
  // The air model's working state, kept off the airplane's own fields so that copying them carries
  // only plain data. snapshot() adds the part of it the flight cannot do without.
  private declare sim: { stations: ReturnType<typeof stationPoints>; readSeason: () => Season; lastSeason?: Season; aero: Aero; mass: MassState; craft?: Craft; load?: Load; air: Air; last?: AeroOutput; track: Damage.Tracker; hulls: Float.Floats; stream: { x: number; z: number }; met: { wading: boolean; impact: number }; under(x: number, z: number, out: { bed: number; top: number }): void; stepped?: { load: Load; damage: Damage.State } }
  // This flight's contacts: sounds and splashes owed, how wet, the pilot's injuries.
  get impacts() {
    return this.sim.track
  }
  // What the damage does to the flying, for the cockpit and sound.
  get faults() {
    return Damage.effects(this.damage)
  }
  get gear() {
    return Gear.undercarriage(this.fitted)
  }
  /** What is on the axles, or would be if the floats came off. */
  get fitted(): Fitted {
    return this.skis ? 'Skis' : this.wheels
  }
  // The compiled parts the airplane flies by: N72AK with the tyres, skis or floats it has on.
  get craft(): Craft {
    return compile(this.floats ? 'Floats' : this.fitted)
  }
  get footing() {
    return this.floats ? 'Straight floats' : this.skis ? 'Skis' : this.wheels + ' tires'
  }
  private get celsius() {
    return this.weather.temperature ?? 15
  }
  /** How hard the skis have frozen to the snow or ice they stand on, 0 loose to 1 solid. */
  get frozen() {
    const [{ snow, surface }] = this.wheelContacts
    if (!this.skis || this.rested === null || !(snow > 0.004 || surface?.kind === 'ice')) return 0
    return Skis.frozen((this.weather.minutes ?? this.rested) - this.rested, this.celsius)
  }
  /** The pilot on foot kicks a ski and heaves on the strut. Says how frozen it still is. */
  rock() {
    if (this.rested !== null && this.weather.minutes !== undefined) this.rested = Skis.loosened(this.rested, this.weather.minutes, Skis.kick)
    this.rollRate += 0.06
    return this.frozen
  }
  /** Stopped where the pilot can step out: afloat it always bobs a little, and must be close in. */
  get parked() {
    if (!this.ground || this.groundSpeed > (this.floats ? 1 : 0.1)) return false
    if (!this.floats) return true
    const { top, bed } = contact(this.x, this.z, this.season)
    return top - bed < wadeable
  }
  get mass() {
    return this.refit().mass
  }
  get cg() {
    return this.refit().cg
  }
  // Total weight in lb and the centre of gravity in inches aft of the datum, with the TCDS limits.
  get balance() {
    const m = this.refit()
    const [forward, aft] = envelope(m.weight)
    return { weight: m.weight, arm: m.arm, forward, aft, within: m.arm >= forward && m.arm <= aft && m.weight <= 1750.5 }
  }
  get clearance() {
    return this.craft.gear.clearance
  }
  get agl() {
    return this.y - this.clearance - contact(this.x, this.z, this.season).top
  }
  get groundSpeed() {
    return Math.hypot(this.vx, this.vy, this.vz)
  }
  // What the airspeed needle shows, m/s: calibrated airspeed less the installation's error near the
  // stall (src/sim/parts/n72ak.ts, pitot).
  get indicated() {
    const p = this.craft.pitot
    const cas = this.speed * Math.sqrt(this.sim.air.density / 1.225)
    const wingAlpha = this.sim.last?.wingAlpha ?? this.alpha
    return Math.max(0, cas - p.error * clamp((wingAlpha - p.from) / (p.to - p.from)))
  }
  get target() {
    return strips[this.destination]
  }
  get distance() {
    return Math.hypot(this.x - this.target.x, this.z - this.target.z)
  }
  // Strut compressions when parked, the drawn gear position: a wheel moves up by
  // gearCompression[i] - gearRest[i].
  get gearRest() {
    return Gear.gear(this.fitted).map((s) => s.rest)
  }
  get floatContacts(): readonly Float.HullContact[] | undefined {
    return this.floats ? this.sim.hulls.contacts : undefined
  }
  get buffetLeft() { return this.sim.last?.buffetLeft ?? 0 }
  get buffetRight() { return this.sim.last?.buffetRight ?? 0 }
  get stallWarning() {
    return !this.ground && this.stallMargin > -0.06
  }
  get season() {
    return this.sim.readSeason()
  }
  constructor(readSeason: () => Season = () => baseline) {
    Object.defineProperty(this, 'sim', {
      enumerable: false,
      writable: true,
      value: {
        stations: stationPoints(),
        readSeason,
        aero: new Aero(compile('Tundra')),
        mass: massProperties(compile('Tundra'), this.load),
        air: { density: 1.225, pressure: 101325, temperature: 288.15 },
        track: new Damage.Tracker(),
        hulls: new Float.Floats(),
        stream: { x: 0, z: 0 },
        met: { wading: false, impact: 0 },
        // The water and the bed under a keel.
        under: (x: number, z: number, out: { bed: number; top: number }) => {
          const c = contact(x, z, this.season)
          out.bed = c.bed
          out.top = c.top
        },
      },
    })
    this.reset()
  }
  // Everything the flight needs to go on exactly as it was, after a code swap or from a save.
  snapshot() {
    return { ...this, air: this.sim.aero.snapshot() }
  }
  restore({ air, ...saved }: Partial<ReturnType<Plane['snapshot']>>) {
    this.floats = this.skis = false // saves from before them do not say
    this.rested = null
    this.anchor = null
    this.sim.hulls.forget()
    this.sim.track.clearSpray()
    this.puddleRuns = []
    Object.assign(this, saved)
    this.refit()
    if (air) this.sim.aero.restore(air)
    this.sim.lastSeason = this.season
  }
  // The propeller's speed, rad/s.
  private get omega() {
    return (this.rpm * Math.PI) / 30
  }
  private set omega(w: number) {
    this.rpm = (w * 30) / Math.PI
  }
  // Load the airplane: the career's payload and the systems' fuel. Masses in kg, fuel in litres
  // per tank (left, right). Omitted fields keep their values.
  setLoad(load: Partial<Load>) {
    this.load = { ...this.load, ...load }
  }
  // Keep the mass properties and the air model in step with the parts fitted and the loading (a
  // new `load` object, as setLoad makes, or other tyres).
  private refit() {
    const sim = this.sim
    const craft = this.craft
    if (sim.craft !== craft || sim.load !== this.load) {
      if (sim.aero.craft !== craft) sim.aero.refit(craft)
      sim.mass = massProperties(craft, this.load)
      sim.craft = craft
      sim.load = this.load
    }
    return sim.mass
  }
  private resetContacts() {
    this.puddleRuns = []
    // Keep event counters monotonic so repositioning cannot trigger a touchdown.
    for (const wheel of this.wheelContacts) Object.assign(wheel, wheelContact(), { impacts: wheel.impacts })
    this.sunk.fill(0)
    this.rested = null
    this.sim.track.reset()
  }
  reset(from = 0, approach = false) {
    const origin = strips[from] ? from : 0
    const s = strips[origin]
    this.destination = origin === 0 ? 1 : 0
    const sign = origin === 0 ? 1 : -1
    const start = localPoint(s, 0, sign * (s.length / 2 - 46))
    const port = this.floats ? harbor() : undefined
    this.x = start.x
    this.z = start.z
    this.y = s.y + this.clearance
    this.pitch = this.craft.gear.threePoint
    this.bank = 0
    this.heading = sign > 0 ? s.heading : s.heading + Math.PI
    this.vx = this.vy = this.vz = this.speed = 0
    this.rollRate = this.pitchRate = this.yawRate = 0
    this.elevator = this.aileron = this.pedal = 0
    this.brakes = [0, 0]
    this.assistTrim = 0
    this.flap = this.flaps
    this.throttle = this.airborne = this.time = this.touchdown = this.trim = 0
    this.alpha = this.slip = this.stalled = this.rumble = 0
    this.stallMargin = -1
    this.gearCompression = approach ? [0, 0, 0] : this.gearRest
    this.crash = ''
    this.moorings = Mooring.loose()
    this.anchor = null
    this.ground = true
    this.resetContacts()
    this.refit()
    this.sim.aero = new Aero(this.craft)
    this.sim.hulls.forget()
    this.omega = this.craft.engine.idleSpeed
    this.sim.last = undefined
    if (approach) {
      // A stabilised approach: 55 kt on a 4° path toward the threshold, trimmed hands off. On
      // floats it is to the home water, out along its clear run and back in over it.
      const dest = port ? { ...port, length: 0 } : this.target
      const out = 900
      const path = -4 * rad
      const ap = port ? offing(port, -out - port.length) : localPoint(this.target, 0, sign * out)
      this.x = ap.x
      this.z = ap.z
      this.y = dest.y + this.clearance + (out - dest.length / 2) * Math.tan(-path)
      this.heading = port ? port.heading + Math.PI : sign > 0 ? dest.heading : dest.heading + Math.PI
      this.ground = false
      const t = this.trimFor(55 / kt, path)
      this.trim = t.trim
      this.throttle = t.throttle
      this.alpha = t.alpha
      this.speed = 55 / kt
      const horiz = this.speed * Math.cos(path)
      this.vx = horiz * Math.sin(this.heading)
      this.vz = -horiz * Math.cos(this.heading)
      this.vy = this.speed * Math.sin(path)
      this.pitch = path + t.alpha
    } else if (port) this.place(port.x, port.z, port.heading)
    else if (s.staked || this.floats) {
      this.place(start.x, start.z, this.heading)
    }
  }
  // The steady state for straight flight at true airspeed `speed` (m/s) on flight path `path` (rad)
  // in the current air, loading and flaps, stick and pedals centred: the angle of attack, the trim
  // and the throttle (and the propeller's speed). Leaves the air model settled in that state.
  trimFor(speed: number, path: number) {
    const m = this.refit()
    const W = m.mass * g
    const craft = this.craft
    const air = this.sim.air
    const aero = this.sim.aero
    const surfaces: Surfaces = { aileron: 0, elevator: 0, rudder: 0, flap: this.flap, trim: 0 }
    const residual = (alpha: number, trim: number, omega: number) => {
      surfaces.trim = trim
      let o!: AeroOutput
      for (let i = 0; i < 25; i++)
        o = aero.evaluate({
          velocity: [speed * Math.cos(alpha), -speed * Math.sin(alpha), 0],
          rates: [0, 0, 0],
          cg: m.cg,
          air,
          ice: this.weather.ice ?? 0,
          surfaceIce: this.weather.surfaceIce,
          surfaces,
          omega,
          dt: 0,
        })
      const theta = path + alpha
      return { e: [o.force[0] - W * Math.sin(theta), o.force[1] - W * Math.cos(theta), o.moment[2]], o }
    }
    let x = [0.08, 0, craft.engine.ratedSpeed * 0.7]
    const steps = [1e-3, 1e-3, 0.5]
    for (let it = 0; it < 12; it++) {
      const { e } = residual(x[0], x[1], x[2])
      if (Math.abs(e[0]) + Math.abs(e[1]) < 1 && Math.abs(e[2]) < 1) break
      const J = [0, 1, 2].map((k) => {
        const y = [...x]
        y[k] += steps[k]
        return residual(y[0], y[1], y[2]).e.map((v, i) => (v - e[i]) / steps[k])
      })
      const d = solve3(J, e)
      x = [x[0] - clamp(d[0], -0.05, 0.05), x[1] - clamp(d[1], -0.5, 0.5), Math.max(20, x[2] - clamp(d[2], -60, 60))]
    }
    const { o } = residual(x[0], x[1], x[2])
    // The throttle that turns the propeller at that speed.
    let lo = 0,
      hi = 1
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (engineTorque(craft, x[2], mid, air).torque < o.propeller.torque) lo = mid
      else hi = mid
    }
    this.omega = x[2]
    this.sim.last = o
    return { alpha: x[0], trim: x[1], throttle: (lo + hi) / 2, rpm: this.rpm, thrust: o.propeller.thrust }
  }
  // Set the plane down at rest at a spot: on its wheels, pitched and banked with the ground, each
  // strut compressed by its share of the weight, or lying on its floats.
  place(x: number, z: number, heading: number) {
    if (this.floats) return this.settle(x, z, heading)
    Object.assign(this, { x, z, heading, pitch: this.gear.threePoint, bank: 0, vx: 0, vy: 0, vz: 0 })
    this.rollRate = this.pitchRate = this.yawRate = 0
    this.y = contact(x, z, this.season).top + this.clearance
    const struts = Gear.gear(this.fitted)
    const error = (y: number, pitch: number, bank: number) => {
      const b = axes(heading, pitch, bank)
      return struts.map((s) => {
        const at = toWorld(b, s.at)
        return contact(x + at[0], z + at[2], this.season).top - (y + at[1]) + s.radius - s.rest
      })
    }
    // A few Newton steps on height, pitch and bank.
    for (let i = 0; i < 6; i++) {
      const e = error(this.y, this.pitch, this.bank)
      const d = 1e-4
      const J = [
        error(this.y + d, this.pitch, this.bank),
        error(this.y, this.pitch + d, this.bank),
        error(this.y, this.pitch, this.bank + d),
      ].map((col) => col.map((v, k) => (v - e[k]) / d))
      const step = solve3(J, e)
      this.y -= step[0]
      this.pitch -= step[1]
      this.bank -= step[2]
    }
    this.gearCompression = this.gearRest
    this.ground = true
    this.resetContacts()
  }
  private settle(x: number, z: number, heading: number) {
    const pitch = this.craft.gear.threePoint
    Object.assign(this, { x, z, heading, pitch, bank: 0, vx: 0, vy: 0, vz: 0, rollRate: 0, pitchRate: 0, yawRate: 0 })
    const bed = (x: number, z: number) => contact(x, z, this.season).bed
    this.y = Math.max(contact(x, z, this.season).top + this.clearance, Float.standing(x, z, heading, pitch, bed))
    this.gearCompression = [0, 0, 0]
    this.ground = true
    this.anchor = null
    this.sim.hulls.forget()
    this.resetContacts()
  }
  // What a change of gear would fit next, if one can be made here. Tyres are a jack and two nuts
  // anywhere. Skis and floats go on and come off only at home, and the shop tows a floatplane between the
  // strip and the water, so it always stands where it can be used.
  next(floats = false, skis = false): Fitted | 'Floats' | undefined {
    if (Mooring.moored(this.moorings) || !this.ground || this.groundSpeed > (this.floats ? 1 : 0.1)) return
    if (this.floats) return atHome(this.x, this.z) ? 'Tundra' : undefined
    if (this.skis && !atHome(this.x, this.z)) return
    if (!this.skis) {
      if (this.wheels === 'Tundra') return 'Standard'
      if (skis && atHome(this.x, this.z)) return 'Skis'
    }
    return floats && atHome(this.x, this.z) && harbor() ? 'Floats' : 'Tundra'
  }
  swap(floats = false, skis = false) {
    const next = this.next(floats, skis)
    if (!next) return
    const towed = this.floats || next === 'Floats'
    this.floats = next === 'Floats'
    this.skis = next === 'Skis'
    if (next === 'Tundra' || next === 'Standard') this.wheels = next
    if (!towed) return this.place(this.x, this.z, this.heading)
    this.anchor = null
    const h = harbor()!, s = strips[0]
    const start = localPoint(s, 0, s.length / 2 - 46)
    if (this.floats) this.place(h.x, h.z, h.heading)
    else this.place(start.x, start.z, s.heading)
  }
  // The yaw rate of a coordinated turn at this bank and airspeed, rad/s.
  private turnRate() {
    return (g * Math.sin(this.bank) * Math.cos(this.pitch)) / Math.max(this.speed, 10)
  }
  // World positions shared by the weather samples for this step. Scratch
  // space belongs to the airplane and stays out of saves and recordings.
  airStations() {
    const points = this.sim.stations
    const [f, u, r] = points.basis = axes(this.heading, this.pitch, this.bank)
    const place = (out: Vec, at: V3, side = 1) => {
      const span = side * at[2]
      out.x = this.x + f[0] * at[0] + u[0] * at[1] + r[0] * span
      out.y = this.y + f[1] * at[0] + u[1] * at[1] + r[1] * span
      out.z = this.z + f[2] * at[0] + u[2] * at[1] + r[2] * span
    }
    const { root, tip, tail } = this.craft.windStations
    place(points.root, root)
    place(points.left, tip, -1)
    place(points.right, tip)
    place(points.tail, tail)
    place(points.hub, this.craft.propeller.hub)
    place(points.pitot, pitotHead)
    return points
  }
  // Capture once, before recording the step. Tapes and saves carry the actual air
  // the surfaces met, without needing the weather clock or terrain on playback.
  sampleWind(center: Vec, sample: (x: number, y: number, z: number) => Vec, points = this.airStations()) {
    const old = this.weather.wind
    const offsets: WindOffsets = (typeof old === 'object' ? old.offsets : undefined) ?? {
      root: [0, 0, 0], left: [0, 0, 0], right: [0, 0, 0], tail: [0, 0, 0], hub: [0, 0, 0],
    }
    const { x, y, z } = center
    const read = (at: Vec, out: V3) => {
      const local = sample(at.x, at.y, at.z)
      for (let i = 0; i < 3; i++) {
        const axis = points.basis[i]
        out[i] = (local.x - x) * axis[0] + (local.y - y) * axis[1] + (local.z - z) * axis[2]
      }
    }
    read(points.root, offsets.root)
    read(points.left, offsets.left)
    read(points.right, offsets.right)
    read(points.tail, offsets.tail)
    read(points.hub, offsets.hub)
    if (typeof old === 'object' && old.offsets) {
      old.x = x
      old.y = y
      old.z = z
    } else this.weather.wind = { x, y, z, offsets }
  }
  private windAt(): V3 {
    const w = this.weather.wind
    if (!w) return [0, 0, 0]
    const v = typeof w === 'function' ? w(this.x, this.y, this.z) : w
    return [v.x, v.y, v.z]
  }
  // Parked, still and in calm air with the engine stopped, a step would change nothing but the last
  // bits of the pose: with nobody aboard, main.ts skips it. A new load or repair is stepped in first.
  // Time skipped elsewhere (a night's sleep) passes over a parked airplane without moving it.
  get asleep() {
    const was = this.sim.stepped
    if (!this.ground || this.rpm || this.vx || this.vy || this.vz || this.rollRate || this.pitchRate || this.yawRate) return false
    if (was?.load !== this.load || was.damage !== this.damage || this.sim.lastSeason !== this.season) return false
    const [x, y, z] = this.windAt()
    return Math.hypot(x, y, z) < calm
  }
  tick(c: Controls) {
    // A wreck plays out: nobody is flying it and the engine is dead.
    if (this.crash) c = { ...neutral, rpm: 0 }
    const dt = step
    const track = this.sim.track
    const broken = Damage.effects(this.damage)
    this.input = c
    this.sim.stepped = { load: this.load, damage: this.damage }
    const ms = this.refit()
    const craft = this.craft
    const mass = ms.mass
    const weight = mass * g
    // The brakes work the wheels only; power against one held wheel pivots the plane around it.
    const heels = [c.brakeLeft ?? Number(c.brake), c.brakeRight ?? Number(c.brake)]
    this.brakes = this.brakes.map((b, i) => toward(b, clamp(heels[i]), dt * (heels[i] > b ? 4 : 6)))
    const brakes = [...this.brakes, 0]
    this.throttle = clamp(c.throttle ?? this.throttle + c.power * dt * 0.67)
    if (this.groundSpeed > 0.1 || !this.ground) this.time += dt
    const stick = this.elevator, feet = this.pedal
    this.elevator = toward(this.elevator, clamp(c.pitch, -1, 1), dt * 6)
    this.aileron = toward(this.aileron, clamp(c.roll, -1, 1), dt * 6)
    // The pilot's feet, or the assist's while the pilot's are off the pedals in the air, fading in
    // above taxi speed. It leads with the stick as a pilot's feet do: aileron and rudder together,
    // more of it slow, where the down aileron's drag yaws the nose away hardest. Then it trims out
    // the slip that is left, steady slip included. The pilot's own rudder takes over from it
    // smoothly, for a slip or a skid on purpose.
    let rudder = clamp(c.rudder, -1, 1)
    const k = coordination
    const assist = this.coordinate && !this.ground ? (1 - smooth(0.02, 0.3, Math.abs(rudder))) * smooth(10, 18, this.speed) : 0
    if (assist > 0) {
      const slow = clamp((k.vref / Math.max(this.speed, 10)) ** 2, 0, 4)
      const lead = (k.lead * this.aileron + k.roll * this.rollRate) * slow
      const trim = k.slip * this.slip - k.yaw * (this.yawRate - this.turnRate())
      this.assistTrim = clamp(this.assistTrim + k.hold * this.slip * assist * dt, -0.6, 0.6)
      rudder = clamp(rudder + assist * (lead + trim + this.assistTrim), -1, 1)
    } else this.assistTrim = toward(this.assistTrim, 0, dt)
    this.pedal = toward(this.pedal, rudder, dt * (assist > 0.5 ? k.rate : 2.5))
    // Moving the tail about in the propeller's blast works frozen skis loose, and so does the airplane
    // rocking on them.
    if (this.rested !== null && this.frozen > 0)
      this.rested = Skis.loosened(this.rested, this.weather.minutes!, Skis.wag(Math.abs(this.elevator - stick) + Math.abs(this.pedal - feet) + 20 * Math.abs(this.pitchRate) * dt, this.thrust / weight))
    // The flap handle is a lever by the pilot's left hand: full travel in about a second.
    this.flap = toward(this.flap, clamp(this.flaps), dt)

    const [f, u, r] = axes(this.heading, this.pitch, this.bank)

    // The air the airplane moves through: its velocity over the ground less the wind.
    const wind = this.windAt()
    const v: V3 = [this.vx, this.vy, this.vz]
    const va = sub(v, wind)
    const V = Math.hypot(va[0], va[1], va[2])
    const along = dot(va, f),
      up = dot(va, u),
      side = dot(va, r)
    const alpha = V > 0.3 ? Math.atan2(-up, along) : 0
    const beta = V > 0.3 ? Math.asin(clamp(side / V, -1, 1)) : 0
    const air = airAt(Math.max(0, this.y), this.weather.temperature, this.weather.pressure, this.sim.air)
    const { roll: Ixx, pitch: Iyy, yaw: Izz } = ms.inertia
    let p = this.rollRate,
      pq = this.pitchRate,
      yr = this.yawRate

    // The wing feels terrain on the scale of its span. Fine surface tiles
    // stream in between frames and must not change the lift during final.
    // Blend in that relief near the ground. Contacts still use the full detail.
    const survey = contact(this.x, this.z, this.season, surveyAltitude(this.x, this.z)).top
    const above = this.y - this.clearance - survey
    const reach = above < 12 ? this.agl : above
    // Project each half wing and the stabiliser onto the surface. A bank
    // and the slope below it can reinforce or cancel each other.
    const world = (b: V3) => toWorld([f, u, r], b)
    const detail = 1 - smooth(4, 12, above)
    const heights = above < 4 * craft.wing.span ? craft.groups.map(group => {
      if (group.kind === 'vtail') return 0
      const at = world(group.at)
      // Above the last span use the centre survey for the whole airplane.
      // Below it blend in the local surface directly under each group.
      let surface = survey
      if (detail) {
        const local = contact(this.x + at[0], this.z + at[2], this.season).top
        surface += detail * (local - survey)
      }
      return this.y + at[1] - surface
    }) : undefined
    const o = this.sim.aero.evaluate({
      velocity: [along, up, side],
      windOffsets: typeof this.weather.wind === 'object' ? this.weather.wind.offsets : undefined,
      rates: [p, -yr, pq],
      cg: ms.cg,
      air,
      ice: this.weather.ice ?? 0,
      surfaceIce: this.weather.surfaceIce,
      vgs: this.vgs,
      heights,
      surfaces: {
        aileron: this.aileron * broken.aileron,
        elevator: shapeStick(this.elevator) * stickFeel(V) * broken.elevator,
        rudder: this.pedal * broken.rudder,
        flap: this.flap,
        trim: this.trim,
      },
      omega: this.omega,
      dt,
    })
    this.sim.last = o
    // The propeller's speed: the systems' if they give it, otherwise the crank against the air.
    const prop = craft.propeller
    if (c.rpm !== undefined) this.omega = Math.max(0, (c.rpm * Math.PI) / 30)
    else {
      const drive =
        (c.engine !== undefined
          ? c.engine * staticTorque(craft)
          : engineTorque(craft, this.omega, this.throttle, air, c.mixture ?? 1, c.carbHeat ?? false).torque) * broken.power
      this.omega = Math.max(0, this.omega + ((drive - o.propeller.torque * broken.load) / prop.inertia) * dt)
      this.power = drive * this.omega
    }
    if (broken.seized) this.omega = 0
    if (c.rpm !== undefined) this.power = o.propeller.power
    this.thrust = o.propeller.thrust
    this.alpha = alpha
    this.slip = beta
    this.stalled = o.stalled
    this.stallMargin = o.margin

    // Forces in world space; moments about the body axes (roll, pitch, yaw) with the propeller's
    // gyroscopic precession.
    const F = world(o.force)
    F[1] -= weight
    const H = prop.turning * prop.inertia * this.omega
    const M: V3 = [o.moment[0], o.moment[2] - H * yr, -o.moment[1] + H * pq]
    // The damage's drag, lost lift and lost thrust, in the air model's axes.
    const fix = Damage.aeroLoads(broken, [along, up, side], air.density, o.force[1], o.propeller.thrust)
    const fixForce = world(fix.force)
    for (let k = 0; k < 3; k++) F[k] += fixForce[k]
    M[0] += fix.moment[0]
    M[1] += fix.moment[2]
    M[2] -= fix.moment[1]
    // A strut bent past what it carries lets the wing fold under load.
    if (o.force[1] > broken.strut * weight)
      for (const side of ['Left', 'Right'] as const)
        if (this.damage.parts[`strut${side}`] > 0.2 && this.damage.parts[`strut${side}`] < 1) {
          this.damage.parts[`strut${side}`] = this.damage.parts[`fabric${side}`] = 1
          track.emit('stress', [0, 1, side === 'Left' ? -2.5 : 2.5], 1)
          track.emit('tear', [0, 1, side === 'Left' ? -3 : 3], 1)
        }
    const torque = (at: V3, force: V3) => {
      const t = cross(at, force)
      M[0] += dot(t, f)
      M[1] += dot(t, r)
      M[2] -= dot(t, u)
    }
    if (c.shove) {
      for (let k = 0; k < 3; k++) F[k] += c.shove.force[k]
      torque(sub(world(c.shove.at), world(ms.cg)), c.shove.force)
    }
    // The airframe's mass as felt at a point `at` from the centre of gravity along `dir` (world).
    const effective = (at: V3, dir: V3) => {
      const a = cross(at, dir)
      return 1 / (1 / mass + dot(a, f) ** 2 / Ixx + dot(a, r) ** 2 / Iyy + dot(a, u) ** 2 / Izz)
    }
    const spinning = (at: V3): V3 => {
      const w: V3 = [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
      const c = cross(w, at)
      return [this.vx + c[0], this.vy + c[1], this.vz + c[2]]
    }

    // Reconcile season changes before evaluating gear springs so refreezing a lake
    // under submerged wheels settles the aircraft onto the ice instead of launching it.
    if (this.sim.lastSeason !== this.season) {
      track.invalidateHeights()
      if (this.floats && this.season.frozenLakes && contact(this.x, this.z, this.season).ice) this.place(this.x, this.z, this.heading)
      else if (this.season.frozenLakes && !this.floats) {
        const settleStruts = Gear.gear(this.fitted).map((s, i) => Damage.strut(s, i, this.damage, !this.skis))
        let lift = 0
        for (const s of settleStruts) {
          const at = world(s.at)
          const c = contact(this.x + at[0], this.z + at[2], this.season)
          if (!c.ice) continue
          const pen = c.bed - (this.y + at[1] - s.radius)
          if (pen > lift) lift = pen
        }
        if (lift > 0.02) {
          this.y += lift
          this.vy = 0
          p = pq = yr = 0
          this.rollRate = this.pitchRate = this.yawRate = 0
          this.gearCompression.fill(0)
          for (let i = 0; i < 3; i++) track.touching.delete('wheel' + i)
        }
      }
      this.sim.lastSeason = this.season
    }

    // Each wheel meets the terrain under it, plus the rocks and tussocks off the strips. The strut
    // pushes along the ground's normal; the tire grips along and across the way it rolls.
    const struts = Gear.gear(this.fitted).map((s, i) => Damage.strut(s, i, this.damage, !this.skis))
    settleWater(this.puddleRuns, dt)
    for (const spray of track.spray) {
      spray.rush = spray.rush > .001 ? spray.rush * Math.exp(-step / .08) : 0
      spray.vx = spray.vz = 0
    }
    for (const wheel of this.wheelContacts) {
      wheel.load = wheel.compressionVel = wheel.speed = wheel.slip = wheel.brake = wheel.water = wheel.snow = 0
    }
    track.wet = 0
    const contacts: { at: V3; load: number; n: V3; strut: Gear.Strut; wheel: number; surface: Surface; mire: number; hold: number; ski?: { drag: number; edge: number; hold: number } }[] = []
    let working = 0,
      impact = 0, // how fast the wheels meet the ground
      wading = false,
      floor = this.y - this.clearance - reach // the ground or water under the airplane, highest guess
    if (this.floats) {
      const met = this.afloat(c, f, u, r, ms.cg, [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]], F, M, broken.flooded, reach)
      wading = met.wading
      impact = met.impact
    } else if (reach < 4) {
      const points = struts.map((s) => world(s.at))
      const centre = world(ms.cg)
      const samples = points.map((at) => contact(this.x + at[0], this.z + at[2], this.season))
      const heights = samples.map(s => s.height)
      floor = Math.max(floor, ...heights)
      // The ground's slope across the three wheels, without the bumps.
      const a = sub([points[1][0], heights[1], points[1][2]], [points[0][0], heights[0], points[0][2]])
      const b = sub([points[2][0], heights[2], points[2][2]], [points[0][0], heights[0], points[0][2]])
      let n = unit(cross(a, b))
      if (n[1] < 0) n = scale(n, -1)
      if (!(n[1] > 0.3)) n = [0, 1, 0]
      for (let i = 0; i < 3; i++) {
        const s = struts[i],
          at = points[i]
        // On the river or a lake the tyre floats on the water and stands on the bed only where it's
        // shallow.
        const wx = this.x + at[0], wz = this.z + at[2]
        const { bed, top, ice } = samples[i]
        const wheel = this.wheelContacts[i]
        wheel.ski = this.skis
        const waterDepth = Math.max(0, top - bed)
        const surface = sampleSurface(wx, wz, this.surfaceWetness, bed, waterDepth, ice)
        track.spray[i].x = wx
        track.spray[i].z = wz
        wheel.surface = surface
        wheel.water = waterDepth
        wheel.snow = waterDepth > 0 ? 0 : Math.max(this.going[i].fresh, this.going[i].old)
        if (this.celsius <= 0 || wheel.snow > .02 || this.boarded[i] || this.skis) surface.puddle = undefined
        else if (surface.puddle) surface.puddle = remainingWater(this.puddleRuns, wx, wz, surface.puddle)
        wheel.waterLevel = top
        const depth = s.radius - (this.y + at[1] - top)
        if (top > bed && depth > 0) {
          const bottom: V3 = [at[0], at[1] - s.radius, at[2]]
          const arm = sub(bottom, centre)
          const vw = spinning(arm)
          const { width } = craft.gear.contacts[i]
          const felt = effective(arm, [0, 1, 0])
          const water = Damage.waterForce(depth, vw, s.radius, width, (Math.PI * s.radius * width) / 2, Damage.planingSpeed(this.fitted), felt, dt)
          for (let k = 0; k < 3; k++) F[k] += water[k]
          torque(arm, water)
          Damage.waterLoad(this.damage, i, Math.hypot(water[0], water[2]), dt)
          const closing = Math.max(0, -vw[1])
          if (!track.touching.has('wheel' + i)) {
            track.touching.add('wheel' + i)
            impact = Math.max(impact, closing)
            track.emit('splash', s.at, closing / 4 + Math.hypot(vw[0], vw[2]) / 40)
          }
          wading = true
          track.wet = Math.max(track.wet, Math.min(1, Math.hypot(vw[0], vw[2]) / 15))
        } else track.touching.delete('wheel' + i)
        // Snow fills the hollows between the bumps.
        const ground = top > bed ? bed
          : top + displacement(surface, wx, wz, this.groundSpeed) * this.gear.bumps * (1 - 0.7 * smooth(0, 0.2, wheel.snow)) + this.going[i].rise - this.sunk[i]
        const x = (ground - (this.y + at[1])) * n[1] + s.radius
        const was = this.gearCompression[i] > 0
        this.gearCompression[i] = Math.max(0, x)
        // Standing it works its way in. Rolling, it meets new ground every hand's breadth.
        const settle = Math.min(0.3, dt * (6 + this.groundSpeed / 0.15))
        if (x <= 0) {
          this.sunk[i] -= this.sunk[i] * settle
          continue
        }
        // The contact patch stays under the axle as the tail rises. Apply
        // braking at the ground, not at the uncompressed tyre below it.
        // Project normal compression onto the body-up travel of the leg.
        // Limit the projection if the aircraft has already tipped over.
        const hub = sub(at, scale(u, -x / Math.max(0.5, dot(u, n))))
        const prop = this.skis && i < 2 ? Skis.toe(dot(f, n)) : 0
        const arm = sub(sub(hub, centre), sub(scale(n, s.radius), scale(f, prop)))
        const rate = -dot(spinning(arm), n)
        working += Math.abs(rate)
        impact = Math.max(impact, rate)
        if (!was) Damage.touch(this.damage, track, i, rate, this.gear.sink, s.at, !this.skis)
        const load = Math.max(0, Gear.springForce(s, x) + s.damper * rate)
        wheel.load = load
        const mire = waterDepth > 0 ? { depth: 0, drag: 0 } : Soft.wallow(load, craft.gear.contacts[i], surface, this.going[i], this.groundSpeed)
        this.sunk[i] += (mire.depth - this.sunk[i]) * settle
        wheel.compressionVel = rate
        if (!was && rate > 0) {
          wheel.impacts++
          wheel.touchdown = rate
        }
        const force = scale(n, load)
        if (!waterDepth && !this.skis) {
          // The wall of a rut leans on the tyre.
          force[0] += load * this.going[i].wallX
          force[2] += load * this.going[i].wallZ
        }
        for (let k = 0; k < 3; k++) F[k] += force[k]
        torque(arm, force)
        contacts.push({ at: arm, load, n, strut: s, wheel: i, surface, mire: mire.drag, hold: waterDepth > 0 ? 1 : Soft.snowGrip(this.going[i], surface.compaction, ice),
          ski: this.skis ? { ...Skis.glide(surface, this.going[i], this.celsius, this.groundSpeed), hold: Skis.holds(this.frozen) } : undefined })
      }
    } else {
      this.gearCompression.fill(0)
      for (let i = 0; i < 3; i++) track.touching.delete('wheel' + i)
    }
    // The rest of the airframe: tail, belly, nose, wingtips, top and the propeller's arc, against
    // the ground and the water. Far above everything, nothing can touch.
    const airframe = reach < 7
    const cg = world(ms.cg)
    if (airframe)
      Damage.contacts(this.damage, track, {
        world,
        position: [this.x, this.y, this.z],
        velocity: (arm) => spinning(sub(arm, cg)),
        push: (arm, force) => {
          for (let k = 0; k < 3; k++) F[k] += force[k]
          torque(sub(arm, cg), force)
        },
        effective: (arm, dir) => effective(sub(arm, cg), dir),
        ground: (x, z) => {
          const { bed, top } = contact(x, z, this.season)
          return [bed, top]
        },
        floor,
        rpm: this.rpm,
        dt,
      })
    else track.touching.clear()
    if (track.stalled) this.omega = 0

    // Integrate everything but tire friction, then let each tire take out as much of its own
    // sliding as its grip allows. Below that limit the tire holds, so a parked plane stays put.
    this.vx += (F[0] * dt) / mass
    this.vy += (F[1] * dt) / mass
    this.vz += (F[2] * dt) / mass
    p += ((M[0] - (Izz - Iyy) * pq * yr) / Ixx) * dt
    pq += ((M[1] - (Ixx - Izz) * p * yr) / Iyy) * dt
    yr += ((M[2] - (Iyy - Ixx) * p * pq) / Izz) * dt
    // Tire friction as impulses solved together over a few passes, so the wheels act on one rigid
    // airframe: braked mains hold the plane on a slope while the tailwheel rolls free.
    // One footprint holds both ways at once: what braking takes of its grip, cornering cannot have.
    type Row = { at: V3; dir: V3; cap: number; most: number; mass: number; sum: number }
    const tyres: [roll: Row, side: Row][] = []
    const omega = (): V3 => [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
    const velocity = (at: V3): V3 => {
      const c = cross(omega(), at)
      return [this.vx + c[0], this.vy + c[1], this.vz + c[2]]
    }
    for (const { at, load, n, strut: s, wheel, surface, mire, hold, ski } of contacts) {
      if (!load) continue
      let along = unit(sub(f, scale(n, dot(f, n))))
      let across = cross(along, n)
      const vc = velocity(at)
      // Which way the wheel is travelling across the fuselage's line: a steerable tailwheel's arms
      // hold it to the pedals while it travels within their reach, so pushing the opposite pedal
      // scrubs it round and stops the turn; swung beyond that (a pivot on one brake, a ground loop)
      // it breaks out and castors, its swivel still dragging.
      const swing = Math.atan2(Math.abs(dot(vc, across)), Math.abs(dot(vc, along)) + 0.1)
      if (s.steer) {
        // The tailwheel steers with the pedals at taxi speeds.
        const angle = this.pedal * 0.45 * (1 - smooth(8, 16, this.groundSpeed))
        const c = Math.cos(angle),
          sn = Math.sin(angle)
        ;[along, across] = [sub(scale(along, c), scale(across, sn)), [across[0] * c + along[0] * sn, across[1] * c + along[1] * sn, across[2] * c + along[2] * sn]]
      }
      const slip = Math.atan2(dot(vc, across), Math.abs(dot(vc, along)) + 0.1)
      Damage.sideLoad(this.damage, wheel, dot(vc, across), ski ? (load * ski.edge) / s.grip : load, weight, dt)
      const contact = this.wheelContacts[wheel]
      const spray = track.spray[wheel]
      spray.vx = vc[0]
      spray.vz = vc[2]
      contact.speed = Math.hypot(dot(vc, along), dot(vc, across))
      contact.slip = Math.abs(dot(vc, across))
      contact.brake = ski ? 0 : brakes[wheel]
      const pool = surface.puddle
        ? Damage.puddleForce(surface.puddle, contact.speed, craft.gear.contacts[wheel].width, load, this.fitted) : undefined
      // All three depths were sampled before this step moves any water.
      if (pool) sweepWater(this.puddleRuns, wheel, spray, load, craft.gear.contacts[wheel].width, dt)
      // The ear can still hear a brief crossing between two rendered frames.
      // Map drag power to amplitude, saturating at about 4 kW per tyre.
      if (pool) spray.rush = Math.max(spray.rush, Math.sqrt(clamp(pool.drag * contact.speed / 4000)))
      const tread = hold * (pool?.grip ?? 1)
      const adhesion = ski ? ski.edge * load : 0.6 * surface.brake * tread * load
      // A chock stops the wheel turning altogether; only the ground's grip under it is left to give.
      const chocked = Mooring.chocked(this.moorings.chocks[wheel], this.x + cg[0] + at[0], this.z + cg[2] + at[2])
      const braking = chocked ? adhesion : contact.brake * Math.min(adhesion, this.gear.brake)
      const castor = s.swivel ? smooth(0.6, 0.8, swing) : 0
      const frozen = ski ? ski.hold * load : 0
      // A wheel sunk in has a wall beside it to push over as well.
      const side = (ski ? ski.edge * load : surface.grip * tread * s.grip * load + mire) * Gear.sideGrip(s, slip) * (1 - 0.8 * castor)
      // On muskeg, preserve the difference in flotation between tyre sizes.
      // Snow, or a board, carries the tyre clear of what it covers.
      const covered = this.boarded[wheel] ? 1 : smooth(0.02, 0.12, contact.snow)
      const sinking = ski ? 0 : this.gear.sinkDrag * surface.softness * (1 - covered)
      const resistance = ski ? ski.drag : this.gear.roll * (surface.roll + (1 - surface.roll) * covered) + sinking
      // What the turf already takes from a narrow tyre counts towards the most a bog can hold.
      const plough = ski ? mire : clamp(mire, 0, Math.max(0, Soft.bogged(this.gear) - sinking) * load)
      const drag = resistance * load * Damage.rolling(this.damage, wheel, !ski) + plough + frozen + (pool?.drag ?? 0)
      // `cap` is what this tyre gives now, `most` what the ground holds in that direction alone:
      // ploughing through soft ground is drag on top of grip, not part of it.
      // A wheel that turns freely hands what it ploughs through to its axle. Only the brakes hold it at the ground.
      const met = drag > 0 && !ski ? add(at, scale(n, (s.radius * drag) / (drag + braking))) : at
      const row = (at: V3, dir: V3, cap: number, most: number): Row => ({ at, dir, cap: cap * dt, most: most * dt, mass: effective(at, dir), sum: 0 })
      const building = Math.min(1, Math.abs(slip) / s.slip) || 1 // of the way to its peak
      tyres.push([row(met, along, drag + braking, drag + adhesion), row(at, across, side + frozen, side / building + frozen)])
    }
    const push = (row: Row, next: number) => {
      const j = next - row.sum
      row.sum = next
      this.vx += (row.dir[0] * j) / mass
      this.vy += (row.dir[1] * j) / mass
      this.vz += (row.dir[2] * j) / mass
      const t = cross(row.at, scale(row.dir, j))
      p += dot(t, f) / Ixx
      pq += dot(t, r) / Iyy
      yr -= dot(t, u) / Izz
    }
    // Tie-down ropes pull and never push: a stiff, damped spring each, stepped implicitly so that no
    // stretch can make it ring.
    const ropes: { i: number; row: Row; bias: number; soft: number }[] = []
    for (let i = 0; i < this.moorings.ropes.length; i++) {
      const rope = this.moorings.ropes[i]
      if (!rope) continue
      const ring = world(Mooring.rings[i])
      const line: V3 = [this.x + ring[0] - rope.x, this.y + ring[1] - rope.y, this.z + ring[2] - rope.z]
      const stretch = Math.hypot(line[0], line[1], line[2]) - rope.length
      if (stretch <= 0) continue
      const dir = unit(line),
        at = sub(ring, cg)
      const m = effective(at, dir)
      const soft = 1 / (dt * (Mooring.damping(rope, m) + dt * Mooring.stiffness(rope)))
      ropes.push({ i, row: { at, dir, cap: 0, most: 0, mass: 1 / (1 / m + soft), sum: 0 }, bias: stretch * dt * Mooring.stiffness(rope) * soft, soft })
    }
    const used = (row: Row) => (row.sum ? row.sum / row.most : 0)
    // The fifth pass settles the two loaded mains after a bounce without
    // declaring a tyre at its friction limit stationary.
    for (let pass = 0; pass < 5; pass++) {
      for (const { row, bias, soft } of ropes)
        push(row, Math.min(0, row.sum - (dot(velocity(row.at), row.dir) + bias + soft * row.sum) * row.mass))
      for (const [roll, side] of tyres) {
        for (const row of [roll, side])
          push(row, clamp(row.sum - dot(velocity(row.at), row.dir) * row.mass, -row.cap, row.cap))
        const over = Math.hypot(used(roll), used(side))
        if (over > 1) {
          push(roll, roll.sum / over)
          push(side, side.sum / over)
        }
      }
    }
    for (const { i, row } of ropes)
      if (-row.sum / dt > Mooring.holds) {
        this.moorings.ropes[i] = null
        track.emit('stress', Mooring.rings[i], 0.6)
      }
    // Each tyre's footprint resists being twisted on the spot (its bore torque, up to the grip
    // times the footprint's radius), so a Cub spun on its wheels winds down instead of turning on
    // and on about its main axle, where both mains only roll. Rolling, the footprint renews and
    // twists easily, so it fades with the tyre's rolling speed.
    let bore = 0
    for (const { at, load, strut: s, surface, ski } of contacts)
      bore += ((ski ? ski.edge + ski.hold : surface.grip * s.grip) * load * s.patch) / (1 + Math.abs(dot(velocity(at), f)) / 0.5)
    const twist = (bore * dt) / Izz
    yr -= clamp(yr, -twist, twist)
    // A plane resting on its wheels comes to rest exactly instead of creeping. Sunk in snow or mud it
    // does so only while they hold all that pulls on it: just past that it must be free to creep out,
    // and before that its tail must be free to lift as the power comes up.
    const mired = contacts.some((c) => c.mire > 0 && !c.ski)
    const pull: V3 = [F[0], 0, F[2]]
    for (const { row } of ropes) for (let k = 0; k < 3; k++) pull[k] += (row.dir[k] * row.sum) / dt
    const holds = (k: 0 | 1) => !tyres.length ||
      Math.abs(dot(pull, tyres[0][k].dir)) * dt <= tyres.reduce((sum, rows) => sum + rows[k].cap, 0)
    const still =
      (!mired || (holds(0) && holds(1))) &&
      (contacts.length === 3 || (this.sim.hulls.aground && !this.sim.hulls.wet)) &&
      tyres.every((rows) => rows.every((row) => Math.abs(row.sum) < row.cap * 0.999 && Math.abs(dot(velocity(row.at), row.dir)) < 0.005))
    if (still && Math.hypot(this.vx, this.vy, this.vz) < 0.02 && Math.abs(p) + Math.abs(pq) + Math.abs(yr) < (mired ? 0.003 : 0.02)) {
      this.vx = this.vy = this.vz = 0
      p = pq = yr = 0
    }

    // Rotate the body, with the inertia coupling that matters in a spin.
    const w: V3 = [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
    const df = cross(w, f),
      du = cross(w, u)
    const nf = unit([f[0] + df[0] * dt, f[1] + df[1] * dt, f[2] + df[2] * dt])
    let nu: V3 = [u[0] + du[0] * dt, u[1] + du[1] * dt, u[2] + du[2] * dt]
    nu = unit(sub(nu, scale(nf, dot(nu, nf))))
    const nr = cross(nf, nu)
    this.pitch = Math.asin(clamp(nf[1], -1, 1))
    if (Math.abs(nf[1]) < 0.999) {
      this.heading += wrap(Math.atan2(nf[0], -nf[2]) - this.heading)
      this.bank = Math.atan2(-nr[1], nu[1])
    } else if (Math.hypot(nf[0], nf[2]) > 1e-9) {
      // Nose straight up or down (a wreck going over): heading from what is left of the nose's
      // direction, and bank from the right wing against that heading, so the attitude passes
      // through the vertical instead of sticking there.
      this.heading += wrap(Math.atan2(nf[0], -nf[2]) - this.heading)
      const ch = Math.cos(this.heading),
        sh = Math.sin(this.heading),
        cp = Math.cos(this.pitch),
        sp = Math.sin(this.pitch)
      this.bank = Math.atan2(-dot(nr, [-sh * sp, cp, ch * sp]), dot(nr, [ch, 0, sh]))
    }
    this.rollRate = p
    this.pitchRate = pq
    this.yawRate = yr
    // The velocity is the centre of gravity's; the position is the reference point's.
    const before = world(ms.cg),
      after = toWorld([nf, nu, nr], ms.cg)
    this.x += this.vx * dt + before[0] - after[0]
    this.y += this.vy * dt + before[1] - after[1]
    this.z += this.vz * dt + before[2] - after[2]
    this.speed = Math.hypot(this.vx - wind[0], this.vy - wind[1], this.vz - wind[2])
    this.rumble += (clamp(working / 1.2) - this.rumble) * Math.min(1, dt * 12)
    if (this.rumble < 1e-3) this.rumble = 0

    const touching = contacts.length > 0 || wading || (airframe && track.touching.size > 0)
    if (touching && !this.ground) this.touchdown = impact
    track.feel([this.vx, this.vy, this.vz], dt, touching)
    if (c.empty) {
      track.injury = 0
      track.fatal = false
    }
    if (track.fatal && !this.crash) this.crash = 'Fatal crash'
    this.ground = touching
    if (this.skis) this.rested = !touching || Math.min(this.wheelContacts[0].speed, this.wheelContacts[1].speed) > 0.3 ? null : this.rested ?? this.weather.minutes ?? null
    if (!touching) this.airborne += dt
    const edge = worldBounds
    if (this.x < edge.minX || this.x > edge.maxX || this.z < edge.minZ || this.z > edge.maxZ)
      this.crash = 'Beyond the map'
  }
  // The floats on the water or the ground: adds their push to `F` and `M`, bends what is loaded too
  // hard, and tells the sounds, the spray and the rest of the game what the water is doing.
  private afloat(c: Controls, f: V3, u: V3, r: V3, cg: V3, w: V3, F: V3, M: V3, flooded: readonly number[], reach: number) {
    const { hulls, track, stream, met, under } = this.sim
    met.wading = false
    met.impact = 0
    this.gearCompression.fill(0)
    if (reach > 4) {
      hulls.wet = hulls.aground = false
      hulls.forget()
      this.anchor = null
      for (let i = 0; i < 2; i++) track.touching.delete('wheel' + i)
      return met
    }
    current(this.x, this.z, this.season, stream)
    hulls.step(this, f, u, r, cg, this.vx, this.vy, this.vz, w, this.pedal, flooded, stream, under, this.weather.waves, step)
    const speed = Math.hypot(this.vx, this.vz)
    if (c.empty && hulls.wet) {
      const [ahead, up] = Float.cleat
      const x = this.x + f[0] * ahead + u[0] * up, z = this.z + f[2] * ahead + u[2] * up
      this.anchor ??= { x, z }
      Float.ride(this.anchor, x, z, this.vx, this.vz, stream)
      F[0] += stream.x
      F[2] += stream.z
      // The line leads from the bows, so it swings the nose to the pull.
      M[2] += (ahead - cg[0]) * (stream.x * r[0] + stream.z * r[2])
    } else if (!c.empty) this.anchor = null
    for (let k = 0; k < 3; k++) F[k] += hulls.force[k]
    M[0] += dot(hulls.moment, f)
    M[1] += dot(hulls.moment, r)
    M[2] -= dot(hulls.moment, u)
    for (let i = 0; i < 2; i++) {
      const wheel = this.wheelContacts[i]
      wheel.water = Math.max(0, hulls.depth[i])
      wheel.waterLevel = hulls.level[i]
      wheel.speed = wheel.water ? 0 : speed
      const id = 'wheel' + i, touched = wheel.water > 0 || hulls.ground[i] > 0
      if (touched && !track.touching.has(id)) {
        track.touching.add(id)
        met.impact = Math.max(met.impact, hulls.closing, hulls.ground[i] > 0 ? -this.vy : 0)
        track.emit(wheel.water ? 'splash' : 'crunch', [0, Float.cleat[1], i ? 1 : -1], met.impact / 4 + speed / 40)
      } else if (!touched) track.touching.delete(id)
      Damage.floatLoad(this.damage, track, i, hulls.load[i], (hulls.scrape * step) / 2, step)
    }
    met.wading = hulls.wet || hulls.aground
    if (hulls.wet) track.wet = Math.min(1, speed / 15)
    return met
  }
  get completed() {
    return (
      !this.crash &&
      this.ground &&
      Math.cos(this.pitch) * Math.cos(this.bank) > 0 &&
      this.groundSpeed < 0.1 &&
      this.airborne > 2 &&
      runway(this.x, this.z) === this.target
    )
  }
}

// The engine's torque at full throttle in standard air at the static run's 2,400 rpm: what the
// systems' `engine` share is a share of.
const statics = new WeakMap<Craft, number>()
function staticTorque(craft: Craft) {
  let t = statics.get(craft)
  if (t === undefined) statics.set(craft, (t = engineTorque(craft, (2400 * Math.PI) / 30, 1, airAt(0)).torque))
  return t
}
