import {fuelled} from './power'
// Every placed build runs as one live engineering machine (createMachineRuntime), fed the weather
// where it stands. This is where the field's physics meets the pilot: the multimeter reads its
// probe, a stove or heater warms whoever stands near it by what it really radiates, and a shelter's
// air is as warm as its heat balance makes it. A member or joint the load check finds yielded or
// broken stays damaged until its part is replaced, whatever the weather does next; a temporary
// brace over it carries a third of the sound part's load until a storm asks for more. Headless and pure.

import {
  type CompiledAssembly, createMachineRuntime, type Env, type LoadReport, type MachineRuntime, type Probe, rotate, STANDARD_GRAVITY, type Vec3,
} from '../engineering'
import type { Lining } from '../audio/rooms'
import { type Roof, under } from '../weather/shelter'
import type { Season } from '../wilderness/seasons'
import type { Plant } from './plant'
import { equipment, machineType } from './equipment'
import { shopMachineId } from './shop'
import { type ElectricalCondition, type StructuralDamage, assemblyOf, isStructuralLocation, touches, type FieldState, FIREBOX_KG, halfExtents, type PlacedBuild, toWorld } from './state'

const SIGMA = 5.670374e-8
/** Longest interval one machine step advances, s (a frame hitch must not leap an hour of physics). */
export const MAX_STEP_S = 0.25
/** Sub-step the machines are integrated at, s. */
export const SUBSTEP_S = 0.05

export type Weather = Pick<Env, 'ambientTempC' | 'windSpeedMs' | 'sunIrradiance'> & Partial<Pick<Env, 'snowLoadPa'>>

// ── snow on what is built ──
/** Where lying snow starts in an ordinary autumn, m: the terrain's snow edge (src/env/alpine/material.ts), moved by the season. */
export const SNOWLINE_M = 900
/** Snow a storm at full strength lays on a flat roof or rack, m. */
const STORM_DEPTH_M = 1.2
/** The lying snowpack above the snowline: water equivalent per metre of height, and the most it holds, m. */
const PACK_SWE_PER_M = 0.00075, PACK_SWE_MAX_M = 0.5

/**
 * Density of newly fallen snow, kg/m³: about 70 for dry powder in hard cold, rising steeply near the
 * thaw to 300 for wet, heavy snow (the shape of Hedstrom & Pomeroy 1998, run up to wet-snow densities).
 */
export const freshSnowDensity = (tempC: number) => Math.min(300, 70 + 230 * Math.exp(Math.min(0, tempC) / 2.5))

/**
 * Snow load on a build, Pa: what the storm falling now lays on it (snowfall 0–1, as the weather
 * front gives it, at its density in the air temperature there), on top of the lying snowpack where
 * the build stands above the season's snowline.
 */
export function snowLoadPa(at: { snow?: number; tempC: number; y: number }, season: Pick<Season, 'snowlineShiftM'>) {
  const falling = Number.isFinite(at.snow) ? Math.min(1, Math.max(0, at.snow!)) : 0
  const storm = falling * STORM_DEPTH_M * freshSnowDensity(at.tempC)
  const above = Math.max(0, at.y - (SNOWLINE_M + season.snowlineShiftM))
  const pack = 1000 * Math.min(PACK_SWE_MAX_M, PACK_SWE_PER_M * above)
  return STANDARD_GRAVITY * (storm + pack)
}

/**
 * A temporary brace (raw stock clamped along a damaged member or over a damaged joint) carries this
 * share of what the sound part did: it holds while the load check leaves the sound part a safety
 * factor above 1 / BRACE_SHARE, and gives way below it.
 */
export const BRACE_SHARE = 1 / 3

/** What the handheld multimeter shows for the part under its probe. */
export type Reading = {
  readonly build: string
  readonly path: string
  readonly name: string
  readonly temperatureC: number
  readonly voltageV?: number
  readonly currentA?: number
  readonly powerW?: number
  readonly rpm?: number
  /** Heat the part gives off: a stove's fire or a load's dissipation, W. */
  readonly heatW?: number
  readonly stateOfCharge?: number
  readonly lumens?: number
  readonly fuelL?: number
  readonly fuelKg?: number
  readonly burning?: boolean
  readonly closed?: boolean
  /** The worst structural check on this part (or on the whole build, if it carries no load itself). */
  readonly safetyFactor: number
  readonly failure?: string
  /** True only for real electrical or structural damage on this part (not general design diagnostics). */
  readonly damaged?: boolean
  /** A temporary brace carries this part (or one of its joints): its safety factor is the brace's. */
  readonly braced?: boolean
}

/** A hot thing in the world: where it is and the heat it radiates, W. */
export type Emitter = { readonly build: string; readonly path: string; readonly at: Vec3; readonly radiantW: number; readonly surfaceC: number }

/** Inside a shelter: its air temperature, and the build. */
export type Shelter = { readonly build: string; readonly airTempC: number }
export type ShelterRoof = Roof & Shelter

type Live = { readonly build: PlacedBuild; readonly rt: MachineRuntime; lag: number; env: Weather; readonly damage: Map<string, StructuralDamage> }

/** True iff the load solver actually evaluates `where` as a member or joint. */
const hasLoadCheck = (r: LoadReport, where: string) =>
  r.members.some((x) => x.part === where) || r.joints.some((x) => x.connection === where)
/** The weather as a machine runs in it: snow load to 50 Pa (none when left out), so a flicker does not redo its load check. */
const settled = (w: Weather): Weather => ({ ...w, snowLoadPa: Math.round((w.snowLoadPa ?? 0) / 50) * 50 })
/** The structure check as the meter reads it: the build's own weather, wind to the half metre per second. */
const check = (m: Live) => m.rt.loads({ windSpeedMs: Math.round((m.env.windSpeedMs ?? 0) * 2) / 2, snowLoadPa: m.env.snowLoadPa })
/** The safety factor the load check gives the sound member or joint at `where`. */
const safetyAt = (r: LoadReport, where: string) =>
  r.members.find((x) => x.part === where)?.safetyFactor ?? r.joints.find((x) => x.connection === where)?.safetyFactor ?? Infinity

/** The parts of a runtime that can be lifted onto a rebuilt one, by part path. */
function carry(from: MachineRuntime, to: MachineRuntime) {
  for (const [path, t] of from.state.temp) if (to.state.temp.has(path)) to.state.temp.set(path, t)
  for (const [path, kg] of from.state.fuelKg) if (to.state.fuelKg.has(path)) to.state.fuelKg.set(path, kg)
  for (const [path, lit] of from.state.lit) if (to.state.lit.has(path)) to.state.lit.set(path, lit)
  from.model.elements.forEach((e, i) => {
    const j = to.model.elementOf.get(e.part)
    if (j === undefined) return
    to.state.chargeAh[j] = from.state.chargeAh[i]
    to.state.closed[j] = from.state.closed[i]
    to.state.open[j] = from.state.open[i]
    to.state.welded[j] = from.state.welded[i]
    to.state.fuseHeat[j] = from.state.fuseHeat[i]
  })
  for (const fault of from.failures) if (to.model.elementOf.has(fault.part)) to.state.failures.push(fault)
  from.model.zones.forEach((z, i) => {
    const j = to.model.zones.findIndex((k) => k.part === z.part)
    if (j >= 0) to.state.zoneTemp[j] = from.state.zoneTemp[i]
  })
}

export function createMachines(plant?: Plant) {
  const live = new Map<string, Live>()
  let turn = 0

  function start(b: PlacedBuild, weather: Weather, old?: Live): Live {
    const env = settled(weather)
    const rt = createMachineRuntime(assemblyOf(b), { maxSubstepS: b.drive && !machineType(b.blueprint) ? 0.01 : SUBSTEP_S, env })
    const damage = new Map<string, StructuralDamage>()
    const m: Live = { build: b, rt, lag: 0, env, damage }
    const saved = old ? [...old.damage] : Object.entries(b.structural ?? {})
    if (saved.length) {
      const loads = check(m)
      for (const [where, d] of saved)
        if (isStructuralLocation(rt.compiled, where) && hasLoadCheck(loads, where)) damage.set(where, d)
    }
    if (b.drive?.brokenGears) {
      const broken = new Set(b.drive.brokenGears)
      rt.model.couplings.forEach((link, i) => {
        if (link.kind !== 'gear' || !broken.has(link.partB)) return
        rt.state.broken[i] = 1
        rt.state.failures.push({ part: link.partB, cause: 'Broken gear tooth', t: 0 })
      })
    }
    if (old) carry(old.rt, rt)
    else {
      for (const [path, condition] of Object.entries(b.electrical ?? {})) {
        const i = rt.model.elementOf.get(path)
        if (i === undefined) continue
        const spec = rt.model.elements[i].spec
        if (spec.kind === 'battery' && condition.ah !== undefined)
          rt.state.chargeAh[i] = Math.min(spec.capacityAh, condition.ah)
        if (condition.open) rt.state.open[i] = 1
        if (condition.welded) rt.state.welded[i] = 1
        if (condition.cause) rt.state.failures.push({ part: path, cause: condition.cause, t: 0 })
      }
      for (const [path, s] of Object.entries(b.stoves)) if (rt.state.fuelKg.has(path)) rt.state.fuelKg.set(path, s.fuelKg), rt.state.lit.set(path, s.lit)
    }
    for (const [path, on] of Object.entries(b.switches)) {
      const i = rt.model.elementOf.get(path)
      if (i !== undefined && rt.model.elements[i].spec.kind === 'switch') rt.state.closed[i] = on ? 1 : 0
    }
    return m
  }

  /** Real yielded/broken member or joint results from the load solver, never unsupported/mechanism notes. */
  function structuralDamageOf(r: LoadReport) {
    const out: { where: string; status: 'yielded' | 'failed'; cause: string }[] = []
    for (const mem of r.members)
      if ((mem.status === 'yielded' || mem.status === 'failed') && mem.cause)
        out.push({ where: mem.part, status: mem.status, cause: mem.cause })
    for (const jnt of r.joints)
      if ((jnt.status === 'yielded' || jnt.status === 'failed') && jnt.cause)
        out.push({ where: jnt.connection, status: jnt.status, cause: jnt.cause })
    return out
  }

  /** Record what the load check finds yielded or broken now, braces that gave way included. True when something new gave way. */
  function audit(m: Live) {
    const r = check(m)
    let broke = false
    for (const [where, d] of m.damage) {
      if (d.status !== 'braced') continue
      const braced = safetyAt(r, where) * BRACE_SHARE
      if (braced >= 1) continue
      m.damage.set(where, { status: 'failed', cause: `the temporary brace gave way (braced SF ${braced.toFixed(2)})` })
      broke = true
    }
    for (const f of structuralDamageOf(r)) {
      const had = m.damage.get(f.where)
      if (had && (had.status !== 'yielded' || f.status === 'yielded')) continue
      m.damage.set(f.where, { status: f.status, cause: f.cause })
      broke = true
    }
    return broke
  }

  const machines = {
    /** Bring the runtimes in line with the field: new builds start, changed ones carry over, gone ones stop. */
    sync(field: FieldState, weather: (b: PlacedBuild) => Weather) {
      const ids = new Set(field.builds.map((b) => b.id))
      for (const id of [...live.keys()]) if (!ids.has(id)) live.delete(id)
      for (const b of field.builds) {
        const cur = live.get(b.id)
        if (cur && cur.build.document === b.document) {
          live.set(b.id, { ...cur, build: b })
          continue
        }
        live.set(b.id, start(b, weather(b), cur))
      }
    },
    /**
     * Advance every machine by dt in its own weather. Near ones step every call; far ones gather
     * their time and step once a second, in capped pieces, so a cabin left with its heater on keeps
     * burning charge while the pilot is away. One build a call has its structure checked, in turn:
     * a check costs a few milliseconds, so a field of builds never lands in one frame. True when a
     * member or joint newly gave way.
     */
    step(dt: number, weather: (b: PlacedBuild) => Weather, near: (b: PlacedBuild) => boolean) {
      if (!(dt > 0)) return false
      for (const m of live.values()) {
        m.lag += Math.min(dt, MAX_STEP_S)
        const due = near(m.build) || m.lag >= 1 - 1e-9 ? m.lag : 0
        if (!due) continue
        m.env = settled(weather(m.build))
        // Connected and unplugged custom drives advance on the panel clock.
        if (!plant?.devices.get(m.build.id)?.custom) m.rt.step(due, m.env)
        m.lag = 0
      }
      const all = [...live.values()]
      return all.length > 0 && audit(all[turn++ % all.length])
    },
    runtime: (id: string) => live.get(id)?.rt,
    /** The weather a build last ran in. */
    weather: (id: string): Weather | undefined => live.get(id)?.env,
    /** The multimeter on one part of one build. */
    read(id: string, path: string): Reading | undefined {
      const m = live.get(id)
      const station = plant?.devices.get(id)
      const tool = station?.tool ?? (m && machineType(m.build.blueprint))
      if (tool && (station?.custom ? path === station.custom.head.path : path === shopMachineId(tool))) {
        const loads = m && check(m)
        const drive = station?.drive ?? m?.build.drive
        const sample = plant?.readings.get(id)
        const electrical = equipment[tool].watts !== 0 || tool === 'bench'
        return {
          build: id,
          path,
          name: station?.name ?? equipment[tool].name,
          temperatureC: drive?.tempC ?? m?.env.ambientTempC ?? 15,
          voltageV: electrical ? sample?.volts ?? 0 : undefined,
          currentA: electrical ? sample?.amps ?? 0 : undefined,
          powerW: electrical ? sample?.watts ?? 0 : undefined,
          rpm: electrical && tool !== 'bench' && (tool !== 'welder' || station?.custom) ? drive?.rpm : undefined,
          heatW: sample?.heat,
          fuelL: station && fuelled(station) ? drive?.fuelL : undefined,
          safetyFactor: loads?.minSafetyFactor ?? Infinity,
          failure: drive?.trip ?? loads?.failures[0]?.cause,
        }
      }
      if (!m || !m.rt.compiled.byPath.has(path)) return
      const p = m.rt.probe(path) as Probe
      const spec = m.rt.compiled.byPath.get(path)!.spec
      const loads = check(m)
      const c = spec.combustion
      const heatW = c ? (p.burning ? ((c.burnRateKgPerHr / 3600) * c.heatValueJPerKg * c.efficiency) : 0) : p.powerW
      const near = (where: string) => touches(m.rt.compiled, where, path)
      const records = [...m.damage].filter(([where]) => near(where))
      const damaged = records.find(([, d]) => d.status !== 'braced')?.[1]
      const braces = records.filter(([, d]) => d.status === 'braced')
      const liveDamage = structuralDamageOf(loads).find((f) => near(f.where))
      const structural = loads.failures.find((f) => near(f.where))
      const electricalFailure = p.failed?.[0] ?? m.rt.failures.find((f) => f.part === path)?.cause
      const brace = braces.length ? 'Temporary brace over: ' + braces[0][1].cause : undefined
      const failure = electricalFailure ?? damaged?.cause ?? liveDamage?.cause ?? structural?.cause ?? brace
      const sound = Number.isFinite(p.safetyFactor ?? NaN) ? p.safetyFactor! : loads.minSafetyFactor
      return {
        build: id, path, name: p.name, temperatureC: p.temperatureC,
        voltageV: p.voltageV, currentA: p.currentA, powerW: p.powerW, rpm: p.rpm, heatW,
        stateOfCharge: p.stateOfCharge, lumens: p.lumens, fuelKg: p.fuelKg, burning: p.burning, closed: p.closed,
        safetyFactor: Math.min(sound, ...braces.map(([where]) => safetyAt(loads, where) * BRACE_SHARE)),
        failure,
        damaged: Boolean(electricalFailure || damaged || liveDamage),
        braced: braces.length > 0 || undefined,
      }
    },
    /** Throw a switch by path, or every toggle switch in the build if none is named. Returns what changed. */
    toggle(id: string, path?: string): { path: string; on: boolean }[] {
      const m = live.get(id)
      if (!m) return []
      const switches = m.rt.model.elements.filter((e) => e.spec.kind === 'switch').map((e) => e.part)
      const targets = path ? switches.filter((s) => s === path) : switches
      if (!targets.length) return []
      const first = m.rt.model.elementOf.get(targets[0])!
      const on = !m.rt.state.closed[first]
      for (const s of targets) m.rt.setSwitch(s, on)
      return targets.map((s) => ({ path: s, on }))
    },
    switches(id: string) {
      const m = live.get(id)
      return m ? m.rt.model.elements.filter((e) => e.spec.kind === 'switch').map((e) => e.part) : []
    },
    stoves(id: string) {
      const m = live.get(id)
      return m ? m.rt.compiled.parts.filter((p) => p.spec.combustion).map((p) => p.path) : []
    },
    /** Load wood into a stove, as much as its firebox has room for, and light it. Returns the kg that went in. */
    stoke(id: string, path: string, kg: number): number {
      const rt = live.get(id)?.rt
      if (!rt) return 0
      const room = Math.max(0, FIREBOX_KG - (rt.state.fuelKg.get(path) ?? 0))
      const add = Math.min(Math.max(0, kg), room)
      rt.stoke(path, add)
      return add
    },
    service(id: string, path: string) {
      const m = live.get(id)
      const i = m?.rt.model.elementOf.get(path)
      if (!m) return
      const { state, model, compiled } = m.rt
      if (i === undefined) {
        if (!m.build.drive || !model.couplings.some((c, k) => c.kind === 'gear' && c.partB === path && state.broken[k])) return
      } else {
        const spec = model.elements[i].spec
        if (!state.open[i] && !state.welded[i] && !(spec.kind === 'battery' && state.chargeAh[i] < spec.capacityAh * 0.99)) return
      }
      const kg = Math.max(1, Math.ceil(compiled.byPath.get(path)!.massKg))
      return { kg, replace: () => machines.renew(id, path) }
    },
    /**
     * Raw stock to brace the damaged member and joints of the part at `path` where they stand: the
     * stock it takes (about the part's own weight), the safety factor the brace would have in this
     * weather, and the bracing. Undefined when nothing there is damaged and unbraced.
     */
    brace(id: string, path: string) {
      const m = live.get(id)
      const part = m?.rt.compiled.byPath.get(path)
      if (!m || !part) return
      const loads = check(m)
      const under = [...m.damage].filter(
        ([where, d]) =>
          d.status !== 'braced' &&
          touches(m.rt.compiled, where, path) &&
          isStructuralLocation(m.rt.compiled, where) &&
          hasLoadCheck(loads, where),
      )
      if (!under.length) return
      const quote = under
        .map(([where, d]) => `${where}\0${d.status}\0${d.cause}`)
        .sort()
        .join('\n')
      return {
        kg: Math.max(1, Math.ceil(part.massKg)),
        safetyFactor: Math.min(...under.map(([where]) => safetyAt(loads, where) * BRACE_SHARE)),
        quote,
        fit() {
          for (const [where, d] of under) if (m.damage.get(where) === d) m.damage.set(where, { status: 'braced', cause: d.cause })
        },
      }
    },
    /**
     * A new part stands at this path: its own faults, damage, charge and temperature start fresh, and
     * the joints it was bolted into are fresh hardware. Everything else in the build is left as it is.
     */
    renew(id: string, path: string) {
      const m = live.get(id)
      if (!m || !m.rt.compiled.byPath.has(path)) return
      const { state, model, compiled } = m.rt
      for (const where of [...m.damage.keys()]) if (touches(compiled, where, path)) m.damage.delete(where)
      const i = model.elementOf.get(path)
      if (i !== undefined) {
        const spec = model.elements[i].spec
        state.open[i] = state.welded[i] = state.fuseHeat[i] = 0
        if (spec.kind === 'battery') state.chargeAh[i] = spec.capacityAh
      }
      if (m.build.drive?.brokenGears?.includes(path)) {
        m.build.drive.brokenGears = m.build.drive.brokenGears.filter(p => p !== path)
        model.couplings.forEach((c, k) => {
          if (c.kind === 'gear' && c.partB === path) state.broken[k] = 0
        })
      }
      state.failures = state.failures.filter((f) => f.part !== path)
      state.temp.set(path, m.env.ambientTempC)
    },
    /** What each build would save of itself: its stoves, switches, charge, electrical faults and structural damage. */
    remembered(id: string): Pick<PlacedBuild, 'stoves' | 'switches' | 'electrical' | 'structural'> | undefined {
      const m = live.get(id)
      if (!m) return
      const stoves: Record<string, { fuelKg: number; lit: boolean }> = {}
      for (const [path, kg] of m.rt.state.fuelKg)
        stoves[path] = { fuelKg: Math.round(kg * 1000) / 1000, lit: !!m.rt.state.lit.get(path) }
      const switches: Record<string, boolean> = {}
      const electrical: Record<string, ElectricalCondition> = Object.create(null)
      const state = m.rt.state
      m.rt.model.elements.forEach((e, i) => {
        if (state.open[i] || state.welded[i] || e.spec.kind === 'battery')
          electrical[e.part] = {
            ah: e.spec.kind === 'battery' ? state.chargeAh[i] : undefined,
            open: !!state.open[i] || undefined,
            welded: !!state.welded[i] || undefined,
            cause: state.failures.find((f) => f.part === e.part)?.cause,
          }
        if (e.spec.kind === 'switch') switches[e.part] = !!m.rt.state.closed[i]
      })
      const structural: Record<string, StructuralDamage> = Object.create(null)
      for (const [where, d] of m.damage) structural[where] = d
      return { stoves, switches, electrical, structural }
    },
    /** Hot surfaces (stoves, heaters, lamps) and the heat they radiate to their surroundings. */
    emitters(): Emitter[] {
      const out: Emitter[] = []
      for (const m of live.values()) {
        const amb = m.env.ambientTempC
        for (const p of m.rt.compiled.parts) {
          if (!p.spec.combustion && p.spec.electrical?.kind !== 'load') continue
          const t = m.rt.state.temp.get(p.path) ?? amb
          // The air around a heater inside a shelter is the shelter's, not the weather's.
          const zone = m.rt.model.inZone.get(p.path)
          const around = zone !== undefined ? m.rt.state.zoneTemp[zone] : amb
          if (t < around + 8) continue
          const tk = t + 273.15, ak = around + 273.15
          const radiantW = 0.85 * SIGMA * p.spec.surfaceAreaM2 * (tk ** 4 - ak ** 4)
          out.push({ build: m.build.id, path: p.path, at: toWorld(m.build.pose, p.pose.position), radiantW, surfaceC: t })
        }
      }
      return out
    },
    /** The shelter a point stands inside, if any: within a zone's walls and under its roof. */
    shelterAt(at: Vec3): Shelter | undefined {
      const point = { x: at[0], y: at[1], z: at[2] }
      return machines.roofs().find((roof) => under(roof, point))
    },
    /** Every enclosed air space that is standing, as the weather's roofed boxes. */
    roofs(): readonly ShelterRoof[] {
      roofs.length = 0
      for (const m of live.values())
        for (let k = 0; k < m.rt.model.zones.length; k++) {
          const roof = roofOf(m, k)
          if (roof) roofs.push(roof)
        }
      for (const m of live.values()) for (const tent of tentsOf(m)) roofs.push(tent)
      return roofs
    },
    /** What shows on a build: the state of each damaged member and joint, the parts an electrical fault burnt, and the stoves that have burned. */
    marks(id: string) {
      const m = live.get(id)
      if (!m) return
      const { model, state } = m.rt
      return {
        structural: new Map([...m.damage].map(([where, d]) => [where, d.status])),
        scorched: new Set(model.elements.flatMap((e, i) => (state.open[i] || state.welded[i] ? [e.part] : []))),
        fired: new Set([...state.fuelKg].flatMap(([path, fuelKg]) =>
          state.lit.get(path) || fuelKg < m.rt.compiled.byPath.get(path)!.spec.combustion!.fuelKg - 1e-3 ? [path] : [])),
      }
    },
    /** The inside of each of a build's closed air spaces, in its own frame. */
    rooms(id: string): { readonly min: Vec3; readonly max: Vec3 }[] {
      const m = live.get(id)
      return m ? m.rt.model.zones.flatMap((_, k) => envelopeBox(m, k) ?? []) : []
    },
    builds: () => [...live.values()].map((m) => m.build),
    clear() {
      live.clear()
    },
  }

  const roofs: ShelterRoof[] = []
  const covers = new WeakMap<Live, Map<number, ShelterRoof | null>>()
  function roofOf(m: Live, zone: number) {
    let cache = covers.get(m)
    if (!cache) covers.set(m, (cache = new Map()))
    const known = cache.get(zone)
    if (known !== undefined) return known
    const box = envelopeBox(m, zone), { pose } = m.build
    let roof: ShelterRoof | null = null
    if (box) {
      const [x, , z] = toWorld(pose, [(box.min[0] + box.max[0]) / 2, 0, (box.min[2] + box.max[2]) / 2])
      roof = {
        kind: 'shelter', build: m.build.id, x, z, yaw: pose.yaw,
        halfX: (box.max[0] - box.min[0]) / 2, halfZ: (box.max[2] - box.min[2]) / 2,
        floor: pose.y + box.min[1] - 0.3, top: pose.y + box.max[1],
        get airTempC() { return m.rt.state.zoneTemp[zone] },
        lining: liningOf(m, zone, (box.min[1] + box.max[1]) / 2),
      }
    }
    cache.set(zone, roof)
    return roof
  }

  // What a zone's panels are made of, by which way they face.
  function liningOf(m: Live, zone: number, middle: number) {
    const lined: Record<'walls' | 'roof' | 'floor', Lining> = { walls: 'plywood', roof: 'plywood', floor: 'earth' }
    for (const [path, z] of m.rt.model.envelopeOf) {
      if (z !== zone) continue
      const { spec, pose } = m.rt.compiled.byPath.get(path)!
      // Panels lie flat in their own frame, so one still level is a roof or a floor.
      const level = Math.abs(rotate(pose.quaternion, [0, 1, 0])[1]) > 0.7
      lined[!level ? 'walls' : pose.position[1] > middle ? 'roof' : 'floor'] =
        /steel|al-/.test(spec.material) ? 'steel' : halfExtents(spec.shape)[1] > 0.04 ? 'panel' : 'plywood'
    }
    return lined
  }

  // A wall tent is a room in one part: its shape runs [length, ridge, width] and stands on its floor.
  const tents = new WeakMap<Live, ShelterRoof[]>()
  function tentsOf(m: Live) {
    let known = tents.get(m)
    if (known) return known
    known = m.rt.compiled.parts.filter((p) => p.spec.envelope && p.spec.material === 'cotton-canvas').map((p) => {
      const [halfX, ridge, halfZ] = halfExtents(p.spec.shape), [x, y, z] = toWorld(m.build.pose, p.pose.position), q = p.pose.quaternion
      return {
        kind: 'shelter' as const, build: m.build.id, x, z, yaw: m.build.pose.yaw + 2 * Math.atan2(q[1], q[3]), halfX, halfZ,
        floor: y - 0.3, top: y + 2 * ridge, pitch: (0.8 * ridge) / halfZ,
        get airTempC() { return m.env.ambientTempC },
        lining: { walls: 'canvas' as const, roof: 'canvas' as const, floor: 'earth' as const },
      }
    })
    tents.set(m, known)
    return known
  }

  // The inside of a zone: the box spanned by the centres of its wall and roof panels.
  const boxes = new WeakMap<MachineRuntime, Map<number, { min: Vec3; max: Vec3 } | null>>()
  function envelopeBox(m: Live, zone: number) {
    let cache = boxes.get(m.rt)
    if (!cache) boxes.set(m.rt, (cache = new Map()))
    if (cache.has(zone)) return cache.get(zone)
    // Across: between the panels' centres. Up: from the lowest panel edge to the highest.
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const [path, z] of m.rt.model.envelopeOf) {
      if (z !== zone) continue
      const p = m.rt.compiled.byPath.get(path)!
      const h = halfExtents(p.spec.shape)
      for (const i of [0, 2]) {
        min[i] = Math.min(min[i], p.pose.position[i])
        max[i] = Math.max(max[i], p.pose.position[i])
      }
      for (let k = 0; k < 8; k++) {
        const r = rotate(p.pose.quaternion, [k & 1 ? h[0] : -h[0], k & 2 ? h[1] : -h[1], k & 4 ? h[2] : -h[2]])
        min[1] = Math.min(min[1], p.pose.position[1] + r[1])
        max[1] = Math.max(max[1], p.pose.position[1] + r[1])
      }
    }
    const box = min[0] < Infinity && max[0] - min[0] > 0.5 && max[2] - min[2] > 0.5 ? { min, max } : null
    cache.set(zone, box)
    return box
  }
  return machines
}

export type Machines = ReturnType<typeof createMachines>
