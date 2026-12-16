// Engine and propeller behavior for a Lycoming O-360 (four cylinders, four-stroke) turning a
// fixed-pitch two-blade prop, as fitted to the PA-18-150/180 Super Cub. Pure functions and a small
// state machine, so the sound worklet only has to follow rpm and the numbers can be tested.

export const cylinders = 4
export const blades = 2
export const propDiameter = 1.88 // m, 74 in climb prop
export const idleRpm = 650
export const staticRpm = 2300 // full throttle, standing still
export const redline = 2700

const knot = 0.514444 // m/s

/** Power strokes per second. A four-stroke cylinder fires once every two revolutions. */
export function firingHz(rpm: number, count = cylinders) {
  return (rpm / 60) * (count / 2)
}

/** Blade passes per second for a fixed-pitch prop bolted to the crankshaft. */
export function bladePassHz(rpm: number, count = blades) {
  return (rpm / 60) * count
}

/** Valve closures per second: two valves per cylinder, each closing once per cycle. */
export function valveHz(rpm: number, count = cylinders) {
  return (rpm / 60) * count
}

/** Prop tip speed as a Mach number at sea level. Prop noise climbs steeply with it. */
export function tipMach(rpm: number, airspeed = 0) {
  const tip = Math.PI * propDiameter * (rpm / 60)
  return Math.hypot(tip, airspeed) / 343
}

export type Mixture = {
  mixture?: number // 1 full rich, about 0.6 best power, below 0.1 idle cutoff
  carbHeat?: boolean
  icing?: number // carburetor ice, 0..1
  roughness?: number // any other cause (fouled plug, bad mag), 0..1
}

/**
 * Steady rpm for a throttle setting and airspeed. Power turns the prop against its drag, and
 * the airstream helps it round (windmilling) once the airplane is moving. The fit hits the
 * published Super Cub numbers: about 650 rpm idle, 2300 static, 2450 in the climb, 2700 at full
 * throttle level near 100 kt and around 1100 rpm idling in a 60 kt glide. With the engine dead
 * the prop windmills only above about 25 kt, against compression.
 */
export function targetRpm(throttle: number, airspeed: number, running = true, m: Mixture = {}) {
  const v = Math.max(0, airspeed)
  if (!running) return Math.max(0, 34 * (v - 12))
  const lean = leanness(m.mixture)
  // A cylinder that misfires gives up its share of the power: barely running is about a quarter.
  const loss = 1 - 0.32 * clamp01(m.icing ?? 0) - (m.carbHeat ? 0.065 : 0) - 0.25 * lean - 0.22 * clamp01(m.roughness ?? 0)
  const torque = (0.08 + 0.92 * clamp01(throttle)) * Math.max(0.05, loss)
  const power = Math.sqrt(torque) * staticRpm * (1 + 0.0032 * v)
  const wind = 34 * v
  return (power ** 6 + wind ** 6) ** (1 / 6)
}

// How far the mixture is from smooth running: lean of peak roughens and cuts power.
function leanness(mixture = 1) {
  return clamp01((0.5 - mixture) / 0.4)
}

/** Roughness from mixture, carb heat and ice: 0 smooth to 1 barely running. */
export function roughness(m: Mixture, rpm: number) {
  const lean = leanness(m.mixture)
  const ice = clamp01(m.icing ?? 0)
  // Carb heat richens the mixture: on its own it adds only a hint of stumble at high power.
  const heat = m.carbHeat ? 0.04 * clamp01(rpm / redline) : 0
  return clamp01(lean * 0.9 + ice * 0.8 + heat + clamp01(m.roughness ?? 0))
}

/**
 * Thrust loading of the prop, 0..1: high at low speed and full power (run-up, takeoff, climb),
 * low in cruise, near zero when windmilling. Blade loading noise follows it.
 */
export function propLoad(rpm: number, airspeed: number) {
  const n = rpm / 60
  if (n < 1) return 0
  const advance = Math.max(0, airspeed) / (n * propDiameter)
  return clamp01((rpm / redline) ** 2 * (1 - advance / 0.9))
}

/**
 * Stall warning, 0..1. The vane on the left wing trips about five knots above the stall,
 * around 43 kt clean, and is solid by 38 kt. It also chirps on the ground when the tail is down
 * and the wing is flying, as in a three-point landing. Given the wing's stall margin (the flight
 * model's `stallMargin`, rad past the stall, negative while flying), the vane reads the wing's
 * angle itself, as the real one does: it trips about 4° short of the stall and is solid by 1½°, so
 * it sounds at a lower airspeed with the flaps down, where the wing stalls slower.
 */
export function stallWarning(airspeed: number, ground: boolean, pitch = 0, vy = 0, margin?: number) {
  if (airspeed < 11) return 0
  if (margin !== undefined && !ground) return clamp01((margin + 0.07) / 0.045)
  const angle = pitch - Math.atan2(vy, Math.max(1, airspeed)) // wing angle of attack proxy
  const slow = clamp01((44 * knot - airspeed) / ((44 - 38) * knot))
  const high = clamp01((angle - 0.12) / 0.16) // the wing near its critical angle
  const warn = Math.max(slow, high * clamp01((55 * knot - airspeed) / (10 * knot)))
  return ground ? (pitch > 0.1 ? warn * 0.8 : 0) : warn
}

export type EnginePhase = 'off' | 'cranking' | 'running' | 'stopping'

export type EngineInput = Mixture & {
  on: boolean // ignition and fuel on; turning it on cranks and starts the engine
  throttle: number
  airspeed: number
  crash?: boolean // a prop strike stops it dead
}

export type EngineOutput = {
  phase: EnginePhase
  rpm: number
  combustion: number // strength of each power stroke, 0 when not firing
  rough: number // 0 smooth to 1: uneven strokes, misfires, hunting
  starter: number // starter motor engaged, 0..1
  warm: number // 0 cold to 1 at operating temperature
  cooling: number // cooling ticks per second after shutdown
}

/**
 * Start, run and shutdown. Cranking turns the engine at about 150 rpm until it catches after a
 * second or two (longer when cold); it flares to around 1100 rpm and settles to a lumpy idle that
 * smooths as it warms. Shutting down cuts combustion: on the ground the prop winds down and stops
 * against compression in a few seconds; in the air it keeps windmilling. Hot metal ticks as it
 * cools.
 */
export class Engine {
  phase: EnginePhase = 'off'
  rpm = 0
  warm = 0
  heat = 0 // cylinder and exhaust temperature, drives cooling ticks
  starter = 0
  private cranked = 0
  private catchAt = 0
  private flare = 0
  private sinceOff = 1e3
  private hunt = 0
  constructor(private random = Math.random) {}

  /** Puts the engine straight into a state, e.g. already running and warm on a live reload. */
  set(phase: 'off' | 'running', rpm = phase === 'running' ? idleRpm : 0, warm = phase === 'running' ? 1 : 0) {
    this.phase = phase
    this.rpm = rpm
    this.warm = warm
    this.heat = phase === 'running' ? 0.5 : 0
    this.starter = this.flare = 0
  }

  step(dt: number, input: EngineInput): EngineOutput {
    const { throttle, airspeed } = input
    const cutoff = (input.mixture ?? 1) < 0.08
    const want = input.on && !input.crash && !cutoff
    if (want && (this.phase === 'off' || this.phase === 'stopping')) {
      if (this.rpm > 450) this.phase = 'running' // windmilling fast enough to fire straight away
      else {
        this.phase = 'cranking'
        this.cranked = 0
        this.catchAt = 1 + this.random() * 1.2 + (1 - this.warm) * 1.1
      }
    } else if (!want && (this.phase === 'running' || this.phase === 'cranking')) {
      this.phase = 'stopping'
      this.sinceOff = 0
    }
    let combustion = 0,
      rough = roughness(input, this.rpm)
    const cold = (1 - this.warm) ** 2
    switch (this.phase) {
      case 'cranking': {
        this.cranked += dt
        this.starter = approach(this.starter, 1, dt, 0.03)
        this.rpm = approach(this.rpm, 150, dt, 0.35)
        // Coughs as the first cylinders begin to fire.
        const catching = clamp01((this.cranked - this.catchAt * 0.55) / (this.catchAt * 0.45))
        combustion = catching * 0.45
        rough = Math.max(rough, 1 - catching * 0.35)
        if (this.cranked >= this.catchAt) {
          this.phase = 'running'
          this.flare = 1
        }
        break
      }
      case 'running': {
        this.starter = approach(this.starter, 0, dt, 0.12)
        this.flare = Math.max(0, this.flare - dt / 2.5)
        this.warm = Math.min(1, this.warm + (dt / 240) * (0.6 + throttle))
        this.hunt += dt
        const idle = 1 - clamp01((throttle - 0.05) / 0.25)
        // A cold engine idles low and lumpy; roughness makes rpm hunt.
        rough = clamp01(rough + cold * 0.45 * (0.4 + 0.6 * idle) + this.flare * 0.2)
        let target = targetRpm(throttle, airspeed, true, input) * (1 - 0.09 * cold * idle)
        target += 650 * this.flare * idle + rough * 70 * Math.sin(this.hunt * 4.3) * Math.sin(this.hunt * 1.1)
        const tau = target > this.rpm ? (this.flare > 0 ? 0.3 : 0.45) : 0.8
        this.rpm = approach(this.rpm, target, dt, tau)
        combustion = clamp01(0.22 + 0.78 * throttle) * (1 - 0.6 * clamp01(input.icing ?? 0))
        this.heat = approach(this.heat, 0.35 + 0.65 * throttle, dt, 90)
        break
      }
      case 'stopping':
      case 'off': {
        this.starter = approach(this.starter, 0, dt, 0.08)
        this.sinceOff += dt
        const target = input.crash ? 0 : targetRpm(0, airspeed, false)
        if (this.rpm > target) {
          // Prop inertia against friction and compression, then a stop on a compression stroke.
          const drag = input.crash ? 2500 : 160 + this.rpm * 0.55
          this.rpm = Math.max(target, this.rpm - drag * dt)
          if (target === 0 && this.rpm < 70) this.rpm = 0
        } else this.rpm = approach(this.rpm, target, dt, 1.5)
        if (this.rpm === 0 && this.phase === 'stopping') this.phase = 'off'
        this.heat = approach(this.heat, 0, dt, 150)
        this.warm = Math.max(0, this.warm - dt / 1800)
        break
      }
    }
    const cooling = this.phase === 'off' || this.phase === 'stopping'
      ? 9 * this.heat * Math.exp(-this.sinceOff / 45) * clamp01(this.sinceOff / 2)
      : 0
    return { phase: this.phase, rpm: this.rpm, combustion, rough, starter: this.starter, warm: this.warm, cooling }
  }
}

function approach(value: number, target: number, dt: number, tau: number) {
  return target + (value - target) * Math.exp(-dt / tau)
}

/** Clamps to 0..1; NaN reads as 0. */
export function clamp01(x: number) {
  return x > 0 ? (x < 1 ? x : 1) : 0
}
