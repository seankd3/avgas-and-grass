// Wear by cause, what it shows and what fixes it. Nothing here rolls dice: plugs foul from rich,
// cold idling (engine.ts `foul`), the alternator belt glazes when it slips under load and the
// battery sulfates standing flat (electrics.ts `balance`), and water and sediment come aboard
// with the fuel (`contaminate`). This file holds the one serialisable record of that wear, reads
// it back from a save, diagnoses it through the same physics the flight runs, and services it.
import * as engine from './engine'
import * as electrics from './electrics'
import { FEED, TRAP, type Fuel } from './fuel'

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/** Everything worn on the airplane's systems. Plain numbers, so it saves as JSON. */
export type SystemsWear = {
  plugs: { left: engine.Plugs; right: engine.Plugs } // deposits on each magneto's plugs
  belt: number // alternator belt glazing, 0 new .. 1 slipping at any load
  battery: number // sulfation, 0 new .. 1 holding 30 % of its charge
  water: number // L of free water in the tank sumps and gascolator
  filter: number // gascolator screen blocked, 0 clean .. 1 shut
  hours: number // engine running time, h
}

/** A machine fresh from its annual. */
export function healthy(): SystemsWear {
  return {
    plugs: { left: { carbon: 0, lead: 0 }, right: { carbon: 0, lead: 0 } },
    belt: 0,
    battery: 0,
    water: 0,
    filter: 0,
    hours: 0,
  }
}

const field = (v: unknown, hi = 1) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, hi) : 0)
const plugsOf = (v: unknown): engine.Plugs => {
  const p = (v ?? {}) as Partial<engine.Plugs>
  return { carbon: field(p.carbon), lead: field(p.lead) }
}

/** Reads wear back from a save: a fresh copy, anything missing or malformed as new. */
export function readWear(raw: unknown): SystemsWear {
  const w = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof SystemsWear, unknown>>
  const plugs = (w.plugs ?? {}) as { left?: unknown; right?: unknown }
  return {
    plugs: { left: plugsOf(plugs.left), right: plugsOf(plugs.right) },
    belt: field(w.belt),
    battery: field(w.battery),
    water: field(w.water, 100),
    filter: field(w.filter),
    hours: field(w.hours, 1e6),
  }
}

/**
 * Fuel from a doubtful source: `water` litres of free water and `sediment`, the share of the
 * gascolator screen its dirt will block. Mutates `wear`.
 */
export function contaminate(wear: SystemsWear, dose: { water?: number; sediment?: number }) {
  wear.water = clamp(wear.water + Math.max(0, dose.water ?? 0), 0, 100)
  wear.filter = clamp(wear.filter + Math.max(0, dose.sediment ?? 0))
}

/** The jobs a mechanic can do. `all` is an annual: every one of them. */
export const SERVICE_TARGETS = ['plugs', 'alternator', 'battery', 'fuel-sump', 'fuel-filter', 'all'] as const
export type ServiceTarget = (typeof SERVICE_TARGETS)[number]
export type ServiceJob = Exclude<ServiceTarget, 'all'>

/**
 * What a job can reach besides the wear: the battery's charge, which the hangar's charger fills,
 * and the fuel in the line, whose water sumping drains.
 */
export type Machine = { electrics?: electrics.Electrics; fuel?: Fuel }

type Job = { worn: (w: SystemsWear, m: Machine) => boolean; fix: (w: SystemsWear, m: Machine) => void }
const jobs: Record<ServiceJob, Job> = {
  // Pull, clean, gap and rotate the plugs (top to bottom, as Lycoming SI 1042 has it).
  plugs: {
    worn: (w) => w.plugs.left.carbon + w.plugs.left.lead + w.plugs.right.carbon + w.plugs.right.lead > 0,
    fix: (w) => {
      w.plugs = healthy().plugs
    },
  },
  // A new belt, tensioned.
  alternator: { worn: (w) => w.belt > 0, fix: (w) => void (w.belt = 0) },
  // A sulfated battery is replaced, and whatever is fitted goes on the charger until full.
  battery: {
    worn: (w, m) => w.battery > 0 || (!!m.electrics && m.electrics.charge < electrics.capacity(w)),
    fix: (w, m) => {
      w.battery = 0
      if (m.electrics) m.electrics.charge = electrics.capacity(w)
    },
  },
  // Drain the wing sumps, the gascolator and the line until the fuel runs clear.
  'fuel-sump': {
    worn: (w, m) => w.water > 0 || (m.fuel?.water ?? 0) > 0,
    fix: (w, m) => {
      w.water = 0
      if (m.fuel) m.fuel.water = 0
    },
  },
  // Clean the gascolator screen; the bowl comes off, so its water goes too.
  'fuel-filter': {
    worn: (w) => w.filter > 0,
    fix: (w) => {
      w.filter = 0
      w.water = Math.max(0, w.water - TRAP)
    },
  },
}

/**
 * Services `target` on `wear` (and the battery and fuel line in `machine`, when given) and returns
 * the jobs that found something to fix. Deterministic, and repeatable: servicing a healthy system
 * does nothing. Mutates `wear` and `machine`.
 */
export function serviceSystem(wear: SystemsWear, target: ServiceTarget, machine: Machine = {}): ServiceJob[] {
  const todo = target === 'all' ? (Object.keys(jobs) as ServiceJob[]) : [target]
  const done: ServiceJob[] = []
  for (const job of todo) {
    if (!jobs[job].worn(wear, machine)) continue
    jobs[job].fix(wear, machine)
    done.push(job)
  }
  return done
}

/**
 * Where a fault can be put right. `run-up`: by flying it, leaned at power. `field`: with hand tools
 * and spares at a strip. `hangar`: needs parts or a bench a strip won't have.
 */
export type Remedy = 'run-up' | 'field' | 'hangar'

export type Finding = {
  job: ServiceJob
  cause: string
  symptom: string
  severity: number // 0 just found .. 1 grounds the airplane
  remedy: Remedy
}

export type SystemsDiagnosis = {
  findings: Finding[]
  // A run-up at RUNUP_THROTTLE, warm, in this air: rpm on both magnetos and the drop on each.
  magCheck: { both: number; left: number; right: number; dropLeft: number; dropRight: number }
  // A multimeter across the battery, then the key turned to START with the radio on: the bus
  // volts the starter pulls it to (0 dead) and whether the pinion turns the crank or only clicks.
  // `charge` is the state of charge of what it holds now, `capacity` what it holds against new.
  battery: {
    charge: number
    capacity: number
    restingVolts: number
    crankingVolts: number
    cranks: boolean
  }
  // At CHECK_RPM: what the alternator's belt can carry up to its rating, W, and, with the lights
  // and radio on (LIGHTS), whether it slips and what the ammeter and bus show.
  charging: { watts: number; rated: number; slipping: boolean; ammeter: number; volts: number }
  // L of free water in the sumps and gascolator and of it past them in the line (`line`), the
  // screen's blockage 0..1, and the L/h the line can pass.
  fuel: { water: number; line: number; filter: number; feed: number }
}

/** The air, battery and fuel line a diagnosis is made in. Missing: standard air, a full battery, a dry line. */
export type Conditions = {
  celsius?: number // °C
  pressure?: number // Pa, the static pressure where it stands
  charge?: number // Wh in the battery
  line?: number // L of water past the gascolator (`Fuel.water`)
}

/** The throttle of a run-up: about 1,800 rpm on a warm engine standing in standard air. */
export const RUNUP_THROTTLE = 0.64
const CHECK_RPM = 2000
// The loads on the charging check: the lights and radio of a night's taxi.
const LIGHTS = { nav: true, strobe: true, landing: true, pitot: false, radio: true, starter: false }
// The bus is balanced over one physics step (120 Hz), matching flight.ts.
const STEP = 1 / 120

/** Ignition for a magneto switch position on these plugs. */
export function ignition(plugs: SystemsWear['plugs'], left: boolean, right: boolean) {
  return {
    left: left ? 1 - engine.misfire(plugs.left) : 0,
    right: right ? 1 - engine.misfire(plugs.right) : 0,
  }
}

/**
 * What a mechanic would find: the mag check, the battery and charging, the fuel. Each check runs
 * the flight's own engine and bus on copies, in `conditions`, so what it predicts is what the
 * airplane does there.
 */
export function diagnoseSystems(wear: SystemsWear, conditions: Conditions = {}) {
  const celsius = conditions.celsius ?? 15
  const line = Math.max(0, conditions.line ?? 0)
  const air: engine.Air = {
    ...engine.standardAir,
    temperature: celsius + 273.15,
    pressure: conditions.pressure ?? engine.standardAir.pressure,
  }
  const runup = (left: boolean, right: boolean) =>
    engine.steadyRpm(
      engine.warm(),
      {
        throttle: RUNUP_THROTTLE,
        mixture: 1,
        sparks: left && right ? 2 : 1,
        carbHeat: false,
        starter: 0,
        fuel: 1,
        ignition: ignition(wear.plugs, left, right),
      },
      air,
      0,
    )
  const both = runup(true, true),
    left = runup(true, false),
    right = runup(false, true)
  const full = electrics.capacity(wear)
  const charge = clamp(conditions.charge ?? full, 0, full)
  const bench = (on: Record<electrics.Load, boolean>, rpm: number) =>
    electrics.balance({ charge }, { master: true, alternator: true, on }, rpm, celsius, STEP, undefined, {
      belt: wear.belt,
      battery: wear.battery,
    })
  const crank = bench({ ...LIGHTS, nav: false, strobe: false, landing: false, starter: true }, 0)
  const lit = bench(LIGHTS, CHECK_RPM)
  const rated = electrics.alternatorWatts(CHECK_RPM)
  const carried = electrics.beltWatts(CHECK_RPM, celsius, wear)
  const diagnosis: SystemsDiagnosis = {
    findings: [],
    magCheck: { both, left, right, dropLeft: both - left, dropRight: both - right },
    battery: {
      charge: full > 0 ? charge / full : 0,
      capacity: full / electrics.BATTERY,
      restingVolts: electrics.restingVolts({ charge }, wear),
      crankingVolts: crank.volts,
      cranks: crank.powered && crank.granted >= electrics.STARTER_ENGAGE,
    },
    charging: {
      watts: Math.min(rated, carried),
      rated,
      slipping: lit.slip > 0,
      ammeter: lit.ammeter,
      volts: lit.volts,
    },
    fuel: { water: wear.water, line, filter: wear.filter, feed: FEED * (1 - wear.filter) * 3600 },
  }
  const f = diagnosis.findings
  for (const side of ['left', 'right'] as const) {
    const p = wear.plugs[side]
    if (p.carbon + p.lead < 0.1) continue
    const drop = Math.round(side === 'left' ? diagnosis.magCheck.dropLeft : diagnosis.magCheck.dropRight)
    f.push({
      job: 'plugs',
      cause: p.lead > p.carbon ? 'lead fouling under heavy carbon' : 'carbon fouling from rich, cold idling',
      symptom: `${side} magneto drops ${drop} rpm at run-up; rough on it alone`,
      severity: engine.misfire(p),
      // Light carbon burns off in a leaned run-up; lead has to be cleaned off with the plugs out.
      remedy: p.lead >= 0.05 ? 'field' : 'run-up',
    })
  }
  const c = diagnosis.charging
  if (wear.belt >= 0.05)
    f.push({
      job: 'alternator',
      cause: 'belt glazed by slipping under load',
      symptom: !c.slipping
        ? 'belt shiny at the pulley; charging still holds'
        : c.ammeter < 0
          ? `belt carries ${Math.round(c.watts)} of ${Math.round(rated)} W at ${CHECK_RPM} rpm; ammeter shows discharge with the lights on`
          : `belt carries ${Math.round(c.watts)} of ${Math.round(rated)} W at ${CHECK_RPM} rpm; the battery charges slowly`,
      severity: wear.belt,
      remedy: 'field',
    })
  const b = diagnosis.battery
  const starter = b.cranks ? `${b.crankingVolts.toFixed(1)} V cranking` : 'the starter only clicks'
  if (wear.battery >= 0.05)
    f.push({
      job: 'battery',
      cause: 'plates sulfated standing discharged',
      symptom: `holds ${Math.round(b.capacity * 100)} % of a new battery's charge; ${starter}`,
      severity: wear.battery,
      remedy: 'hangar',
    })
  if (b.charge < 0.5)
    f.push({
      job: 'battery',
      cause: 'discharged',
      symptom: `${b.restingVolts.toFixed(1)} V resting; ${starter}`,
      severity: clamp(1 - 2 * b.charge),
      remedy: 'field',
    })
  const water = wear.water + line
  if (water >= 0.01)
    f.push({
      job: 'fuel-sump',
      cause: 'water in the fuel',
      symptom:
        wear.water > TRAP || line > 0 ? 'water past the gascolator: the engine will cough and quit' : 'water in the sump drains',
      severity: clamp(water / (2 * TRAP)),
      remedy: 'field',
    })
  if (wear.filter >= 0.05)
    f.push({
      job: 'fuel-filter',
      cause: 'sediment on the gascolator screen',
      symptom: `the line passes ${Math.round(diagnosis.fuel.feed)} L/h`,
      severity: wear.filter,
      remedy: 'field',
    })
  return diagnosis
}
