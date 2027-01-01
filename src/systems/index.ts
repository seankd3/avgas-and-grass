// N72AK's systems in one step: the cockpit's switches and levers in, the engine,
// fuel, electrics, pitot and lights out. Each step follows Vehicle Build Lab's
// request, allocate, act (docs/systems.md): the bus grants watts before the
// starter cranks, and the float bowl grants fuel before the charge burns.
//
// The flight model reads `power`; gauges, audio and lights read `read`. Physics calls
// `update` at its fixed step, the frame calls `pose` for the lights.
import type * as T from 'three'
import type { CockpitState } from '../cockpit/interaction'
import * as engine from './engine'
import * as fuel from './fuel'
import * as electrics from './electrics'
import { exteriorLights } from './lights'
import { fuelSights } from './sight'
import type { SurfaceIce } from '../sim/icing'
import { airframeIce } from './ice'
import * as maintenance from './maintenance'

export { anchors } from '../airframe/lights'
export { RATED_RPM } from './engine'
export { UNUSABLE as UNUSABLE_FUEL } from './fuel'
export {
  contaminate,
  diagnoseSystems,
  healthy,
  readWear,
  SERVICE_TARGETS,
  serviceSystem,
  type Finding,
  type Remedy,
  type ServiceJob,
  type ServiceTarget,
  type SystemsDiagnosis,
  type SystemsWear,
} from './maintenance'

const P0 = 101_325
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/**
 * What the systems need from the airplane: where it is, its true airspeed (m/s) and throttle,
 * and optionally `indicated`, the calibrated airspeed its pitot sees (src/flight.ts).
 */
export type Flying = { x: number; y: number; z: number; speed: number; throttle: number; indicated?: number }

/**
 * What they need from the weather: temperature at altitude, moisture, the rate ice is building
 * and, optionally, the ice already on the airframe (0..1) to show on the struts.
 */
export type Weather = {
  sample(at: { x: number; y: number; z: number }): {
    temp: number
    liquid: number
    rain: number
    cloud: number
  }
  pressureAt?(y: number): number
  icingRate: number
  pitotRate?: number
  icing?: number
  surfaceIce?: SurfaceIce
}

/** Switch positions for each way a flight can begin. */
export const configurations = {
  running: {
    master: true,
    alternator: true,
    mags: 'BOTH',
    mixture: 1,
    fuelSelector: 'BOTH',
    primer: false,
    carbHeat: false,
    landingLight: true,
    navLights: true,
    strobe: true,
    pitotHeat: false,
  },
  cold: {
    master: false,
    alternator: false,
    mags: 'OFF',
    mixture: 0,
    fuelSelector: 'OFF',
    primer: false,
    carbHeat: false,
    cabinHeat: false,
    landingLight: false,
    navLights: false,
    strobe: false,
    pitotHeat: false,
    flaps: 0,
  },
} satisfies Record<string, Partial<CockpitState>>
export type Start = keyof typeof configurations

/** Litres in each wing tank at the start of a flight: about four hours. */
export const startFuel = 55

/** What the instruments, the sound and the flight model read. One object, updated in place. */
export function readout() {
  return {
    running: false, // burning and turning on its own
    cranking: false, // the starter is turning it
    clicking: false, // the starter solenoid chatters on a flat battery
    rpm: 0,
    power: 0, // brake power as a share of a full-throttle static run (~129 hp), 0..1.2
    roughness: 0, // 0 smooth .. 1 barely firing
    fuelFlow: 0, // L/h
    oilTemp: 0, // °C
    oilPressure: 0, // psi
    cht: 0, // cylinder heads, °C
    chtTrend: 0, // °C per minute
    carbIce: 0, // share of the venturi blocked
    carbIceRisk: 0, // 0..1 for this air at this throttle
    fuelLeft: 0, // L
    fuelRight: 0, // L
    fuelMass: 0, // kg aboard
    starved: false, // the bowl is dry
    battery: 0, // charge, 0..1
    ammeter: 0, // A, charging positive
    busVolts: 0, // V on the bus: 14.2 regulated, the battery's terminals when it carries the load
    busPowered: false,
    pitotBlocked: false,
    indicatedSpeed: 0, // m/s the airspeed indicator shows
    altimeter: 0, // m the altimeter shows, set to standard sea-level pressure (29.92 inHg)
    climb: 0, // m/s the vertical speed indicator shows
    defrost: 0, // 0..1 warm air on the windshield from cabin heat
    lamps: { nav: 0, strobe: 0, landing: 0 },
  }
}
export type Readout = ReturnType<typeof readout>

export type Snapshot = ReturnType<Systems['snapshot']>

/** The air's pressure at the airplane (weather sea-level barometric pressure, or standard atmosphere), Pa. */
const staticPressure = (plane: Flying, weather?: Weather) =>
  weather?.pressureAt ? weather.pressureAt(plane.y) : P0 * (1 - 2.25577e-5 * Math.max(0, plane.y)) ** 5.25588
/** The altitude of a static pressure in the standard atmosphere, m: what the altimeter reads. */
export function pressureAltitude(pressure: number) {
  return (1 - (pressure / P0) ** (1 / 5.25588)) / 2.25577e-5
}

export class Systems {
  engine = engine.warm()
  fuel = fuel.fuel(startFuel)
  electrics: electrics.Electrics = { charge: electrics.BATTERY }
  pitotIce = 0
  // Wear by cause (maintenance.ts). It belongs to the machine, so `reset` keeps it: only service
  // or a restored snapshot changes it.
  wear = maintenance.healthy()
  private reported = false
  // The air the airplane last stood in, °C and Pa, for the diagnosis.
  private celsius = 15
  private pressure = P0
  time = 0
  // What damage does to the engine and tanks (src/sim/damage's effects): set each frame.
  faults = { load: 1, seized: false, power: 1, water: 0, leak: [0, 0] as [number, number] }
  tape = false // the cassette player's motor is turning (src/cockpit/tape.ts)
  private primerOut?: boolean
  private staticAltitude?: number // the last step's pressure altitude, for the VSI
  private bus = electrics.dead()
  readonly read = readout()
  private lights?: ReturnType<typeof exteriorLights>
  private sights?: ReturnType<typeof fuelSights>
  private ice?: ReturnType<typeof airframeIce>

  constructor(
    private weather?: Weather,
    model?: { root: T.Object3D; scene: T.Object3D },
  ) {
    if (model) {
      this.lights = exteriorLights(model.root, model.scene)
      this.sights = fuelSights(model.root)
      this.ice = airframeIce(model.root)
    }
  }

  /** The share of full static power the engine delivers: multiply the propeller's thrust by it. */
  get power() {
    return this.read.power
  }
  get rpm() {
    return this.read.rpm
  }
  get running() {
    return this.read.running
  }
  get pitotBlocked() {
    return this.read.pitotBlocked
  }

  /** Puts every system in the state a flight starts from. */
  reset(start: Start, plane?: Flying) {
    const air = this.air(plane)
    this.engine = start === 'running' ? engine.warm() : engine.soaked(air.temperature)
    const lineWater = this.fuel.water
    this.fuel = fuel.fuel(startFuel)
    this.fuel.water = lineWater
    this.fuel.bowl = Math.max(0, this.fuel.bowl - lineWater)
    this.electrics.charge = electrics.capacity(this.wear)
    this.pitotIce = 0
    this.celsius = air.temperature - 273.15
    this.pressure = air.pressure
    this.primerOut = undefined
    if (start === 'running' && plane && plane.throttle > 0) {
      const settings = this.settings(configurations.running as CockpitState, plane.throttle, 0)
      this.engine.rpm = engine.steadyRpm(this.engine, settings, air, plane.speed)
    }
    this.read.indicatedSpeed = plane?.indicated ?? plane?.speed ?? 0
    this.read.altimeter = plane ? pressureAltitude(staticPressure(plane, this.weather)) : 0
    this.read.climb = 0
    this.staticAltitude = undefined
  }

  private air(plane?: Flying): engine.Air {
    if (!plane || !this.weather) return engine.standardAir
    const s = this.weather.sample(plane)
    return {
      temperature: s.temp + 273.15,
      pressure: staticPressure(plane, this.weather),
      // No dew point in the weather yet: cloud, rain and mist mean saturated air.
      humidity: clamp(0.45 + 0.55 * Math.max(s.liquid, s.rain, s.cloud)),
    }
  }

  private settings(c: CockpitState, throttle: number, starter: number): engine.Settings {
    const sparks = c.mags === 'OFF' ? 0 : c.mags === 'L' || c.mags === 'R' ? 1 : 2
    const left = sparks === 2 || c.mags === 'L',
      right = sparks === 2 || c.mags === 'R'
    return {
      throttle,
      mixture: c.mixture,
      sparks,
      carbHeat: c.carbHeat,
      starter,
      fuel: 1,
      load: this.faults.load,
      seized: this.faults.seized,
      power: this.faults.power,
      water: this.faults.water,
      ignition: maintenance.ignition(this.wear.plugs, left, right),
    }
  }

  update(dt: number, plane: Flying, c: CockpitState) {
    // A NaN or infinite step would write itself into the tanks, battery and wear for good.
    if (!Number.isFinite(dt) || dt <= 0) return
    this.time += dt
    const air = this.air(plane)
    const celsius = air.temperature - 273.15
    this.celsius = celsius
    this.pressure = air.pressure

    // The primer squirts a stroke as its plunger goes back in, from the fuel in the line.
    if (this.primerOut && !c.primer) {
      const litres = engine.PRIMER_STROKE / engine.FUEL_DENSITY
      engine.prime(this.engine, engine.PRIMER_STROKE * fuel.take(this.fuel, litres))
    }
    this.primerOut = c.primer

    // Request and allocate watts. The starter solenoid sits on the bus with the key at START.
    const wantStarter = c.mags === 'START'
    const bus = electrics.balance(
      this.electrics,
      {
        master: c.master,
        alternator: c.alternator,
        on: {
          nav: c.navLights,
          strobe: c.strobe,
          landing: c.landingLight,
          pitot: c.pitotHeat,
          radio: true,
          tape: this.tape,
          starter: wantStarter,
        },
      },
      this.engine.rpm,
      celsius,
      dt,
      this.bus,
      this.wear,
    )
    const powered = bus.powered ? bus.granted : 0
    const starter = wantStarter && powered >= electrics.STARTER_ENGAGE ? powered : 0

    // Request and allocate fuel: the carburettor asks what it would meter, the bowl refills from
    // the selected tanks and gives what it holds, water first. Act: the engine burns only that.
    const settings = this.settings(c, plane.throttle, starter)
    const want = engine.demand(this.engine, settings, air, dt) / engine.FUEL_DENSITY
    const given = fuel.supply(this.fuel, c.fuelSelector, want, dt, this.wear)
    settings.fuel = given.share
    settings.water = Math.max(this.faults.water, given.water)
    const before = this.engine.head
    const out = engine.step(this.engine, settings, air, plane.speed, dt)
    engine.foul(this.wear.plugs, this.engine, out, dt)
    if (out.burning && this.engine.rpm > 350) this.wear.hours += dt / 3600
    // A split tank seam drains overboard whatever the selector says.
    this.fuel.left = Math.max(0, this.fuel.left - this.faults.leak[0] * dt)
    this.fuel.right = Math.max(0, this.fuel.right - this.faults.leak[1] * dt)

    // The pitot tube ices only in supercooled cloud or rain (the weather's icing rate is zero in
    // clear or above-freezing air) unless its heater has the watts to keep it clear. Above
    // freezing it melts, faster the warmer; the heater clears a blocked tube in about ten seconds.
    const heated = c.pitotHeat && powered > 0.5
    const iceRate = this.weather?.pitotRate ?? this.weather?.icingRate ?? 0
    const melt = (heated ? 0.08 : 0) + 0.02 * clamp(celsius / 5)
    this.pitotIce = clamp(this.pitotIce + (heated ? 0 : iceRate * 6 - 0.0005) * dt - melt * dt)

    const r = this.read
    r.running = out.burning && this.engine.rpm > 350
    r.cranking = starter > 0 && this.engine.rpm > 1
    r.clicking = wantStarter && c.master && !starter
    r.rpm = this.engine.rpm
    r.power = clamp(out.power / engine.STATIC_POWER, 0, 1.2)
    r.roughness = out.roughness
    r.fuelFlow = (given.litres / dt) * 3600
    r.oilTemp = this.engine.oil - 273.15
    r.oilPressure = engine.oilPressure(this.engine.rpm, this.engine.oil)
    r.cht = this.engine.head - 273.15
    r.chtTrend += (((this.engine.head - before) / dt) * 60 - r.chtTrend) * Math.min(1, dt / 5)
    r.carbIce = this.engine.ice
    r.carbIceRisk = out.iceRisk
    r.fuelLeft = this.fuel.left
    r.fuelRight = this.fuel.right
    r.fuelMass = fuel.total(this.fuel) * engine.FUEL_DENSITY
    r.starved = this.fuel.bowl <= 0
    r.battery = this.electrics.charge / electrics.BATTERY
    r.ammeter = bus.ammeter
    r.busVolts = bus.volts
    r.busPowered = bus.powered
    r.pitotBlocked = this.pitotIce > 0.5
    // Blocked, the pitot's trapped pressure leaks out of its drain hole and the needle sinks.
    const sigma = air.pressure / P0 / (air.temperature / 288.15)
    const target = r.pitotBlocked ? 0 : (plane.indicated ?? plane.speed * Math.sqrt(sigma))
    r.indicatedSpeed += (target - r.indicatedSpeed) * Math.min(1, dt / (r.pitotBlocked ? 5 : 0.15))
    // One bad air sample must not jam a needle for the rest of the flight: NaN never decays.
    if (!Number.isFinite(r.indicatedSpeed) || !Number.isFinite(r.rpm)) {
      if (!this.reported)
        console.error(
          `GaugeError ias=${r.indicatedSpeed} rpm=${r.rpm} engineRpm=${this.engine.rpm} speed=${plane.speed} ` +
            `T=${air.temperature} p=${air.pressure} ice=${this.pitotIce}`,
        )
      this.reported = true
      r.indicatedSpeed = Number.isFinite(target) ? target : plane.speed
      if (!Number.isFinite(this.engine.rpm)) this.engine.rpm = 0
      r.rpm = this.engine.rpm
    }
    // The static port: the altimeter's capsule follows within a fraction of a second; the VSI
    // reads the rate through its calibrated leak, so it shows a trend at once and settles in a
    // few seconds (time constant 2 s).
    const altitude = pressureAltitude(staticPressure(plane, this.weather))
    const rate = this.staticAltitude === undefined ? 0 : (altitude - this.staticAltitude) / dt
    this.staticAltitude = altitude
    r.altimeter += (altitude - r.altimeter) * Math.min(1, dt / 0.3)
    r.climb += (rate - r.climb) * Math.min(1, dt / 2)
    // Cabin heat comes off the exhaust shroud, so it is warm only with the engine running warm.
    r.defrost = c.cabinHeat ? clamp((this.engine.head - 320) / 80) * (r.running ? 1 : 0.3) : 0
    // Lamps glow with the share of their watts they get; the strobes double-flash each 1.2 s.
    const phase = this.time % 1.2
    const flash = phase < 0.05 || (phase > 0.12 && phase < 0.17) ? 1 : 0
    r.lamps.nav = c.navLights ? powered : 0
    r.lamps.landing = c.landingLight ? powered : 0
    r.lamps.strobe = c.strobe && powered > 0.6 ? flash : 0
  }

  /** Moves and lights the lamps, the fuel sight columns and the ice. Call once a frame. */
  pose() {
    this.lights?.update(this.read.lamps)
    this.sights?.update(this.fuel.left, this.fuel.right)
    this.ice?.update(this.weather?.icing ?? 0, this.pitotIce, this.weather?.surfaceIce)
  }

  snapshot() {
    return {
      engine: { ...this.engine },
      fuel: { ...this.fuel },
      charge: this.electrics.charge,
      pitotIce: this.pitotIce,
      time: this.time,
      primerOut: this.primerOut,
      indicatedSpeed: this.read.indicatedSpeed,
      altimeter: this.read.altimeter,
      climb: this.read.climb,
      staticAltitude: this.staticAltitude,
      wear: maintenance.readWear(this.wear),
      celsius: this.celsius,
      pressure: this.pressure,
    }
  }

  restore(s?: Partial<Snapshot> | null) {
    if (!s) return
    if (s.engine) Object.assign(this.engine, s.engine)
    // Saves from before the line's water was tracked hold a dry line.
    if (s.fuel) Object.assign(this.fuel, { water: 0 }, s.fuel)
    if (s.charge !== undefined) this.electrics.charge = s.charge
    this.pitotIce = s.pitotIce ?? 0
    this.time = s.time ?? 0
    this.primerOut = s.primerOut
    this.read.indicatedSpeed = s.indicatedSpeed ?? 0
    this.read.altimeter = s.altimeter ?? this.read.altimeter
    this.read.climb = s.climb ?? 0
    this.staticAltitude = finite(s.staticAltitude)
    // Snapshots from before wear was tracked restore a healthy machine.
    this.wear = maintenance.readWear(s.wear)
    // Saves from before the air was kept stood in standard air.
    this.celsius = finite(s.celsius) ?? 15
    this.pressure = finite(s.pressure) ?? P0
  }

  /** What a mechanic would find now: the mag check, battery and charging in this air, the fuel. */
  diagnose(): maintenance.SystemsDiagnosis {
    return maintenance.diagnoseSystems(this.wear, {
      celsius: this.celsius,
      pressure: this.pressure,
      charge: this.electrics.charge,
      line: this.fuel.water,
    })
  }

  /**
   * Services `target` and returns the jobs that found something to fix. Servicing the battery
   * also charges it, as a hangar's charger would; sumping drains the water in the line too.
   */
  serviceSystem(target: maintenance.ServiceTarget) {
    return maintenance.serviceSystem(this.wear, target, { electrics: this.electrics, fuel: this.fuel })
  }

  /** Removes the lamps and sight columns this instance added to the airframe and scene. */
  dispose() {
    this.lights?.dispose()
    this.sights?.dispose()
    this.ice?.dispose()
    this.lights = this.sights = this.ice = undefined
  }
}

/**
 * The airplane's systems. Pass the weather (`world.weather`) for temperature,
 * moisture and icing, and the aircraft model to hang its lights and fuel sights on.
 */
export function createSystems(options: {
  weather?: Weather
  root?: T.Object3D
  scene?: T.Object3D
} = {}) {
  const { weather, root, scene } = options
  return new Systems(weather, root && scene ? { root, scene } : undefined)
}
