// The Lycoming O-320-A2B of the PA-18-150 (TCDS 1A2 and E-274: 150 hp at 2,700 rpm) turning a
// fixed-pitch 74 in propeller. A mean-value engine, one crank speed integrated against the
// propeller and the starter, after Vehicle Build Lab's `crates/engine-model/src/aviation.rs`:
// the throttle sets the charge, the carburettor meters fuel into it, the magnetos light it, and
// what is left after friction and pumping turns the propeller. Nothing is scripted: idle, the
// static rpm, the spool-up, the cold start, flooding and carburettor ice all come from the parts.

export const RATED_RPM = 2700
export const RATED_POWER = 111_855 // W, 150 hp
const P0 = 101_325, // Pa, ISA sea level
  T0 = 288.15, // K
  R = 287.05, // J/(kg K), dry air
  RHO0 = P0 / (R * T0)
const RAD = Math.PI / 30 // rad/s per rpm
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// Torques, N m. Indicated torque at full throttle in standard air at best power, so that
// friction leaves the rated 396 N m (150 hp at 2,700 rpm).
const INDICATED = 448
const FRICTION = 25, // rubbing at rest
  FRICTION_SLOPE = 0.09 // more per rad/s (Chen-Flynn's speed term)
const PUMPING = 30 // against a closed throttle; also the engine braking at idle
// Against its stop the throttle passes a fixed flow, so its charge falls as the engine speeds
// up. Set so the propeller idles the warm engine at 650 rpm.
const IDLE_RPM = 650,
  IDLE_CHARGE = 0.195
// The crank, rods and a 74 in metal propeller, kg m² (judgement: about 1.2 of it the blades).
const INERTIA = 1.6
// The propeller's torque is KQ ω² (1 - (J/J0)²), J = V/(nD). KQ holds a full-power static run
// to 2,300 rpm (a climb prop's); J0 lets a 75 % cruise turn 2,450 rpm at 100 mph.
const PROP_KQ = 0.00688,
  PROP_D = 1.88,
  PROP_J0 = 1.104
// Air through the engine at full throttle and 2,700 rpm in standard air, kg/s. With the full-rich
// mixture that burns 11.5 US gal/h, the O-320's take-off flow.
const AIR_FLOW = 0.1023
// Fuel-air ratios (aviation.rs, after Taylor vol. 1 and Lycoming 60297-30).
export const FULL_RICH = 0.085,
  BEST_POWER = 0.078,
  LEAN_LIMIT = 0.05,
  RICH_LIMIT = 0.17
const STOICH = 1 / 14.7
const LHV = 43.4e6 // J/kg, avgas
export const FUEL_DENSITY = 0.72 // kg/L, 100LL
// Carburettor heat warms the intake 50 K (14 CFR 23.1093(a): 90 °F at 75 % power).
const CARB_HEAT_RISE = 50
// The starter: a series-wound motor through its reduction gear, as torque at the crank. It
// turns a warm engine near 280 rpm.
const STARTER_STALL = 120, // N m
  STARTER_FREE = 45 // rad/s with nothing to turn
// The magnetos' impulse coupling sparks from about 80 rpm.
const FIRING_RPM = 80
// One primer stroke squirts 2 cm³ into the intake ports (aviation.rs). The air drawn past the
// ports carries it in: the puddle P (kg) makes a fuel-air ratio of P/PORT_AIR on its own.
export const PRIMER_STROKE = 2e-6 * FUEL_DENSITY * 1000 // kg
const PORT_AIR = 0.04 // kg
// Heads and oil (aviation.rs, after Heywood table 12.1): the heads take a fifth of the fuel's
// heat, the oil the friction and what it carries out of the heads; finned surfaces cool as the
// square root of the air speed through the cowling.
const HEAD_HEAT = 0.2,
  HEAD_CAPACITY = 60e3, // J/K
  OIL_CAPACITY = 44e3,
  HEAD_COOLING = 350, // W/K at COOLING_SPEED
  OIL_COOLING = 210,
  COOLING_SPEED = 37, // m/s
  HEAD_TO_OIL = 40, // W/K
  RACE = 0.00625, // m/s of propeller race per rpm
  STILL = 1 // m/s of drift past a stopped engine
// Carburettor ice (FAA SAIB CE-09-35 via aviation.rs): a few hundred rpm in ten minutes in the
// worst of the band; carburettor heat clears it in a minute or two, and the melt water roughens
// the engine as it goes.
const ICE_GROWTH = 0.03 / 60,
  ICE_MELT = 0.4 / 60,
  VENTURI_COOLING = 25,
  WATER = 20

export type Air = {
  pressure: number // Pa
  temperature: number // K
  humidity: number // 0..1 relative
}
export const standardAir: Air = { pressure: P0, temperature: T0, humidity: 0.5 }

export type Engine = {
  rpm: number
  head: number // cylinder heads, K
  oil: number // K
  primer: number // fuel puddled in the intake ports, kg
  ice: number // share of the venturi blocked, 0..0.9
}

export type Settings = {
  throttle: number // 0 against the stop .. 1
  mixture: number // 0 idle cut-off .. 1 full rich
  sparks: 0 | 1 | 2 // plugs firing per cylinder: magnetos off, one, both
  carbHeat: boolean
  starter: number // share of the starter's power the bus grants, 0..1
  fuel: number // share of the metered fuel the float bowl can give, 0..1
  // Damage (src/sim/damage): the propeller's torque against a straight one's, a crank that will not
  // turn, mechanical power share from internal damage (0..1), and the share of cylinders' work lost to water.
  load?: number
  seized?: boolean
  power?: number
  water?: number
  // The share of each magneto's plugs that fire, 0 for a magneto switched off. Fouled plugs
  // misfire (`misfire`). Without it, `sparks` decides: every plug on the live magnetos fires.
  ignition?: { left: number; right: number }
}

export type Output = {
  torque: number // brake torque, N m
  power: number // brake power, W
  fuelFlow: number // fuel the carburettor takes from the bowl, kg/s
  fuelAir: number // in the cylinders
  burning: boolean
  roughness: number // 0 smooth .. 1 barely firing
  iceRisk: number // 0..1, how hard ice would build in this air at this throttle
  charge: number // share of full throttle's charge in the cylinders, 0..1
  metered: number // fuel-air ratio the carburettor meters, liquid and vapour
}

/** Warm and turning at idle, as after a run-up. */
export function warm(rpm = IDLE_RPM): Engine {
  return { rpm, head: 450, oil: 355, primer: 0, ice: 0 }
}

/** Stood long enough to take the air's temperature (K), intake dry. */
export function soaked(temperature: number): Engine {
  return { rpm: 0, head: temperature, oil: temperature, primer: 0, ice: 0 }
}

/** Share of best power's work a fuel-air ratio does (aviation.rs, fitted to Taylor's curve). */
export function mixturePower(fuelAir: number) {
  if (fuelAir < LEAN_LIMIT || fuelAir > RICH_LIMIT) return 0
  const off = fuelAir - BEST_POWER
  return Math.max(0, 1 - (off < 0 ? 400 : 103) * off * off)
}

/** One plug burns the charge slower than two: 3 % lost at full throttle, 13 % closed. */
export function sparkPower(sparks: number, charge: number) {
  return sparks >= 2 ? 1 : sparks === 1 ? 1 - (0.03 + 0.1 * (1 - clamp(charge))) : 0
}

/**
 * The work the plugs light, as a share of two good plugs per cylinder. With `left` and `right` the
 * share of each magneto's plugs that fire: a cylinder with both fires fully, with one burns slower
 * (`sparkPower(1)`), with neither does no work.
 */
export function ignitionWork(left: number, right: number, charge: number) {
  const a = clamp(left),
    b = clamp(right)
  return a * b + (a * (1 - b) + b * (1 - a)) * sparkPower(1, charge)
}

/** Relative humidity from a temperature and dew point, °C (Magnus, Alduchov and Eskridge 1996). */
export function humidity(temperature: number, dewPoint: number) {
  const e = (c: number) => Math.exp((17.625 * c) / (c + 243.04))
  return clamp(e(Math.min(dewPoint, temperature)) / e(temperature))
}

/**
 * How hard ice builds in the carburettor, 0..1, for the air reaching it: the FAA carburettor
 * icing chart read as bands, worse at glide power where the throttle plate is coldest.
 */
export function icing(air: Air, throttle: number) {
  const c = air.temperature - 273.15
  const band = (serious: number, gone: number) =>
    clamp(Math.min((c + 10) / 5, (gone - c) / (gone - serious)))
  const glide = band(25, 32),
    cruise = band(13, 30)
  const humid = clamp((air.humidity - 0.35) / 0.45)
  return humid * (glide + (cruise - glide) * clamp(throttle / 0.5))
}

/** Oil pressure, psi: pump speed and oil viscosity, relief valve at 100 (aviation.rs). */
export function oilPressure(rpm: number, oil: number) {
  if (rpm <= 1) return 0
  const thick = Math.exp(4465 * (1 / oil - 1 / 355.15))
  return Math.min(100, 30 * (rpm / 600) ** 0.75 * thick ** 0.4)
}

const intakeOf = (air: Air, heat: boolean): Air =>
  heat ? { ...air, temperature: air.temperature + CARB_HEAT_RISE } : air

// Thick cold oil and tight clearances: up to 1.7 times the friction at -10 °C oil.
const viscous = (oil: number) => 1 + 0.7 * clamp((303 - oil) / 40)

function propeller(omega: number, airspeed: number) {
  const k = (2 * Math.PI * Math.max(0, airspeed)) / (PROP_D * PROP_J0)
  return PROP_KQ * (omega * omega - k * k)
}

function starterTorque(omega: number, share: number) {
  return share > 0 ? STARTER_STALL * share * Math.max(0, 1 - omega / STARTER_FREE) : 0
}

// The charge the throttle lets in, as a share of full throttle's, and the ice choking it.
function chargeOf(throttle: number, rpm: number, ice: number) {
  const closed = Math.min(1, (IDLE_CHARGE * IDLE_RPM) / Math.max(rpm, 1))
  return (closed + (1 - closed) * clamp(throttle)) * (1 - clamp(ice, 0, 0.9))
}

// The share of the carburettor's fuel that reaches the cylinders as vapour. Cold walls and a
// slow cranking airflow leave most of it on the intake; the spray at running speed atomises it.
function vaporised(oil: number, rpm: number) {
  const w = clamp((oil - 273.15) / 50)
  const spray = smooth(200, 800, rpm)
  return (0.15 + 0.6 * w) * (1 - spray) + (0.7 + 0.3 * w) * spray
}

/** The brake torque, N m, at a crank speed, without changing anything. */
function torqueAt(e: Engine, s: Settings, air: Air, rpm: number, wet = 0) {
  const intake = intakeOf(air, s.carbHeat)
  const charge = chargeOf(s.throttle, rpm, e.ice)
  const mass = (intake.pressure / P0) * Math.sqrt(T0 / intake.temperature)
  const flow = AIR_FLOW * charge * mass * (rpm / RATED_RPM)
  const density = intake.pressure / (R * intake.temperature)
  const open = 1 - clamp(e.ice, 0, 0.9)
  // At cranking speed the main jet barely draws with the throttle wide open: crack it.
  const venturi = 1 - 0.6 * smooth(0.3, 1, s.throttle) * (1 - smooth(200, 800, rpm))
  const metered =
    ((FULL_RICH * Math.sqrt(RHO0 / density)) / Math.sqrt(open)) * clamp(s.mixture) * venturi
  const fuelAir = metered * clamp(s.fuel) * vaporised(e.oil, rpm) + e.primer / PORT_AIR
  const lit = s.ignition ? ignitionWork(s.ignition.left, s.ignition.right, charge) : sparkPower(s.sparks, charge)
  const firing = lit > 0 && rpm >= FIRING_RPM
  const work = firing ? mixturePower(fuelAir) * lit * (1 - wet) : 0
  const omega = rpm * RAD
  const indicated = INDICATED * charge * mass * work * clamp(s.power ?? 1)
  const friction = (FRICTION + FRICTION_SLOPE * omega) * viscous(e.oil)
  const pumping = PUMPING * (1 - charge) * (air.pressure / P0)
  const torque = rpm > 0 ? indicated - friction - pumping : 0
  return { torque, flow, metered, fuelAir, work, charge, intake, firing }
}

function nextIce(e: Engine, s: Settings, air: Air, dt: number) {
  const intake = intakeOf(air, s.carbHeat)
  const iceRisk = icing(intake, s.throttle)
  const turning = e.rpm >= 1
  // Ice grows only with air moving through the venturi; warm intake air melts it.
  const melt = ICE_MELT * Math.max(0, (intake.temperature - 273.15 - VENTURI_COOLING) / 40)
  const melted = Math.min(melt * dt, e.ice)
  const wet = Math.min(0.6, (melted / dt) * WATER)
  const ice = clamp(e.ice - melted + (turning ? ICE_GROWTH * iceRisk * dt : 0), 0, 0.9)
  return { iceRisk, wet, ice }
}

/**
 * The fuel the carburettor would meter now from a full bowl, kg/s: what the engine asks of the
 * fuel system before it fires. Pass `dt` so metering uses the same post-step carb ice as `step()`.
 * Pass back the share it got as `Settings.fuel`.
 */
export function demand(e: Engine, s: Settings, air: Air, dt = 0) {
  if (e.rpm < 1) return 0
  const state = Number.isFinite(dt) && dt > 0 ? { ...e, ice: nextIce(e, s, air, dt).ice } : e
  const now = torqueAt(state, { ...s, fuel: 1 }, air, e.rpm)
  return now.flow * now.metered
}

/**
 * One step of `dt` s: the charge burns or doesn't, the crank speeds or slows against the
 * propeller and the starter, the primer puddle is drawn in, ice builds or melts, and the
 * heads and oil warm and cool. Mutates `e`.
 */
export function step(e: Engine, s: Settings, air: Air, airspeed: number, dt: number): Output {
  if (!Number.isFinite(dt) || dt <= 0)
    return { torque: 0, power: 0, fuelFlow: 0, fuelAir: 0, burning: false, roughness: 0, iceRisk: 0, charge: 0, metered: 0 }
  const turning = e.rpm >= 1
  const { iceRisk, wet, ice } = nextIce(e, s, air, dt)
  e.ice = ice

  const now = torqueAt(e, s, air, e.rpm, Math.max(wet, clamp(s.water ?? 0)))
  const brake = now.torque
  const omega = e.rpm * RAD
  const net = brake + starterTorque(omega, s.starter) - propeller(omega, airspeed) * (s.load ?? 1)
  let next = omega + (net / INERTIA) * dt
  // Friction stops a slow crank rather than turning it backwards.
  if ((next < 0.5 && net <= 0) || s.seized) next = 0
  e.rpm = next / RAD

  // Each kg of air drawn past the ports carries its share of the primer puddle in. Standing,
  // the puddle evaporates or drains in a couple of minutes, faster when warm.
  const drawn = Math.min(e.primer, (e.primer * now.flow * dt) / PORT_AIR)
  const drain = e.primer * (1 - Math.exp(-dt / (20 + 100 * clamp((330 - e.oil) / 60))))
  e.primer = Math.max(0, e.primer - drawn - drain)

  const fuelFlow = turning ? now.flow * now.metered * clamp(s.fuel) : 0
  const burning = now.work > 0
  // Heat: what burns of the fuel in the cylinders (rich, the air runs out first).
  const burnt = burning ? now.flow * Math.min(now.fuelAir, STOICH) : 0
  const race = RACE * e.rpm
  const flow = Math.sqrt(Math.max(Math.hypot(airspeed, race), STILL) / COOLING_SPEED)
  const toOil = HEAD_TO_OIL * (e.head - e.oil)
  const rubbing = turning ? (FRICTION + FRICTION_SLOPE * omega) * viscous(e.oil) * omega : 0
  e.head += ((HEAD_HEAT * burnt * LHV - HEAD_COOLING * flow * (e.head - air.temperature) - toOil) / HEAD_CAPACITY) * dt
  e.oil += ((rubbing + toOil - OIL_COOLING * flow * (e.oil - air.temperature)) / OIL_CAPACITY) * dt

  return {
    torque: brake,
    power: brake * next,
    fuelFlow,
    fuelAir: now.fuelAir,
    burning,
    roughness: burning ? clamp(1 - now.work / 0.97) : 0,
    iceRisk,
    charge: now.charge,
    metered: now.metered * clamp(s.fuel),
  }
}

/** Primes one stroke of `kg` into the intake ports. */
export function prime(e: Engine, kg = PRIMER_STROKE) {
  e.primer += Math.max(0, kg)
}

/** The steady crank speed for these settings, by halving net torque (rpm). */
export function steadyRpm(e: Engine, s: Settings, air: Air, airspeed: number) {
  if (s.seized) return 0
  const wet = clamp(s.water ?? 0)
  let lo = 0,
    hi = 3400
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    const omega = mid * RAD
    const net = torqueAt(e, s, air, mid, wet).torque + starterTorque(omega, s.starter) - propeller(omega, airspeed) * (s.load ?? 1)
    if (net > 0) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** Brake power of a warm, healthy engine at full throttle, standing, in standard air, W. */
export const STATIC_POWER = (() => {
  const e = warm()
  const s: Settings = { throttle: 1, mixture: 1, sparks: 2, carbHeat: false, starter: 0, fuel: 1 }
  const rpm = steadyRpm(e, s, standardAir, 0)
  return torqueAt(e, s, standardAir, rpm).torque * rpm * RAD
})()

// Plug fouling (Champion AV-6R "Check-a-plug" and Lycoming SI 1042 / SSP-400 read as rates).
// Soft carbon builds on a plug nose too cool to burn it off: a rich charge at idle, a cold engine,
// fuel the cold intake left unvaporised. Above the nose's self-cleaning heat, at power and leaned,
// the carbon burns off in a minute or two. Lead salts deposit with heavy carbon and stay until the
// plugs are pulled and cleaned. The burning charge, more than the head, heats the nose: it is the
// head plus a rise with the charge, about 120 °C at a cold idle and 400 at a warm run-up.
const NOSE_RISE = 500, // °C at full charge
  NOSE_CLEAN = 300, // °C, where the nose begins to burn deposits off
  SOOT_BAND = 200, // °C below it to the worst of the fouling
  SOOT_LEAN = 0.065, // carburettor fuel-air below which no soot forms
  DEPOSIT = 2.3e-4, // carbon per second at the worst: a rough mag check after 25 min of cold idle
  BURN_TIME = 40, // s for hot, lean running to burn off 63 % of the carbon (more when rich)
  LEAD = 1.7e-4 // lead per second, at the worst with heavy carbon on the nose
// Each magneto fires the top plugs of one bank and the bottom plugs of the other. Bottom plugs
// collect the oil and lead and foul faster, and the right-bank cylinders sit nearer the sump
// carburettor's richer side (judgement). So the left magneto's plugs foul first.
export const PLUG_BIAS = { left: 1.25, right: 0.8 } as const

/** Deposits on one magneto's set of plugs: carbon that burns off and lead that does not, 0..1 each. */
export type Plugs = { carbon: number; lead: number }

/** The share of a magneto's plugs that misfire with these deposits on them, 0..1. */
export function misfire(p: Plugs) {
  return smooth(0.15, 1.1, p.carbon + p.lead)
}

/** The plug nose's temperature, °C, from the heads and the charge burning against it. */
export function plugNose(e: Engine, charge: number) {
  return e.head - 273.15 + NOSE_RISE * clamp(charge)
}

/**
 * One step of the plugs' deposits for the engine's state and its last step's output. Soot forms
 * on a cool nose in a rich charge, more with the intake's unvaporised fuel; a hot nose burns it
 * off, faster leaned. Mutates `plugs`.
 */
export function foul(plugs: { left: Plugs; right: Plugs }, e: Engine, out: Output, dt: number) {
  if (!out.burning || !Number.isFinite(dt) || dt <= 0) return
  const nose = plugNose(e, out.charge)
  const rich = clamp((out.metered - SOOT_LEAN) / (FULL_RICH - SOOT_LEAN), 0, 1.5)
  const wet = 1 + 2 * (1 - vaporised(e.oil, e.rpm))
  const soot = clamp((NOSE_CLEAN - nose) / SOOT_BAND) * rich * wet
  const hot = clamp((nose - NOSE_CLEAN) / 100)
  const burn = 1 - Math.exp(-(hot * (1 - 0.6 * clamp(rich))) * (dt / BURN_TIME))
  for (const side of ['left', 'right'] as const) {
    const p = plugs[side]
    const bias = PLUG_BIAS[side]
    p.lead = clamp(p.lead + LEAD * bias * clamp(soot) * smooth(0.3, 0.7, p.carbon) * dt)
    p.carbon = clamp(p.carbon + DEPOSIT * bias * soot * dt - p.carbon * burn)
  }
}
