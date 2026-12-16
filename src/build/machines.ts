// Every placed build runs as one live engineering machine (createMachineRuntime), fed the weather
// where it stands. This is where the field's physics meets the pilot: the multimeter reads its
// probe, a stove or heater warms whoever stands near it by what it really radiates, and a shelter's
// air is as warm as its heat balance makes it. A member or joint the load check finds yielded or
// broken stays damaged until its part is replaced, whatever the weather does next. Headless and pure.

import { type CompiledAssembly, createMachineRuntime, type Env, type LoadReport, type MachineRuntime, type Probe, rotate, type Vec3 } from '../engineering'
import { equipment, machineType } from './equipment'
import { shopMachineId } from './shop'
import { type ElectricalCondition, type StructuralDamage, assemblyOf, touches, type FieldState, FIREBOX_KG, halfExtents, type PlacedBuild, toLocal, toWorld } from './state'

const SIGMA = 5.670374e-8
/** Longest interval one machine step advances, s (a frame hitch must not leap an hour of physics). */
export const MAX_STEP_S = 0.25
/** Sub-step the machines are integrated at, s. */
export const SUBSTEP_S = 0.05

export type Weather = Pick<Env, 'ambientTempC' | 'windSpeedMs' | 'sunIrradiance'> & Partial<Pick<Env, 'snowLoadPa'>>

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
  readonly fuelKg?: number
  readonly burning?: boolean
  readonly closed?: boolean
  /** The worst structural check on this part (or on the whole build, if it carries no load itself). */
  readonly safetyFactor: number
  readonly failure?: string
  /** True only for real electrical or structural damage on this part (not general design diagnostics). */
  readonly damaged?: boolean
}

/** A hot thing in the world: where it is and the heat it radiates, W. */
export type Emitter = { readonly build: string; readonly path: string; readonly at: Vec3; readonly radiantW: number; readonly surfaceC: number }

/** Inside a shelter: its air temperature, and the build. */
export type Shelter = { readonly build: string; readonly airTempC: number }

type Live = { readonly build: PlacedBuild; readonly rt: MachineRuntime; lag: number; env: Weather; readonly damage: Map<string, StructuralDamage> }

const present = (c: CompiledAssembly, where: string) => c.byPath.has(where) || c.connections.some((x) => x.id === where)
/** The structure check as the meter reads it: the build's own weather, wind to the half metre per second. */
const check = (m: Live) => m.rt.loads({ windSpeedMs: Math.round((m.env.windSpeedMs ?? 0) * 2) / 2 })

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

export function createMachines() {
  const live = new Map<string, Live>()
  let turn = 0

  function start(b: PlacedBuild, env: Weather, old?: Live): Live {
    const rt = createMachineRuntime(assemblyOf(b), { maxSubstepS: SUBSTEP_S, env })
    const damage = new Map<string, StructuralDamage>()
    for (const [where, d] of old ? old.damage : Object.entries(b.structural ?? {})) if (present(rt.compiled, where)) damage.set(where, d)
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
    return { build: b, rt, lag: 0, env, damage }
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

  /** Record what the load check finds yielded or broken now. True when something new gave way. */
  function audit(m: Live) {
    const r = check(m)
    let broke = false
    for (const f of structuralDamageOf(r)) {
      const had = m.damage.get(f.where)
      if (had && (had.status === 'failed' || f.status === 'yielded')) continue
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
        m.env = weather(m.build)
        m.rt.step(due, m.env)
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
      if (!m) return
      const tool = machineType(m.build.blueprint)
      if (tool && path === shopMachineId(tool)) {
        const loads = check(m)
        return {
          build: id,
          path,
          name: equipment[tool].name,
          temperatureC: m.env.ambientTempC,
          safetyFactor: loads.minSafetyFactor,
          failure: loads.failures[0]?.cause,
        }
      }
      if (!m.rt.compiled.byPath.has(path)) return
      const p = m.rt.probe(path) as Probe
      const spec = m.rt.compiled.byPath.get(path)!.spec
      const loads = check(m)
      const c = spec.combustion
      const heatW = c ? (p.burning ? ((c.burnRateKgPerHr / 3600) * c.heatValueJPerKg * c.efficiency) : 0) : p.powerW
      const near = (where: string) => touches(m.rt.compiled, where, path)
      const damaged = [...m.damage].find(([where]) => near(where))?.[1]
      const liveDamage = structuralDamageOf(loads).find((f) => near(f.where))
      const structural = loads.failures.find((f) => near(f.where))
      const electricalFailure = p.failed?.[0] ?? m.rt.failures.find((f) => f.part === path)?.cause
      const failure = electricalFailure ?? damaged?.cause ?? liveDamage?.cause ?? structural?.cause
      return {
        build: id, path, name: p.name, temperatureC: p.temperatureC,
        voltageV: p.voltageV, currentA: p.currentA, powerW: p.powerW, rpm: p.rpm, heatW,
        stateOfCharge: p.stateOfCharge, lumens: p.lumens, fuelKg: p.fuelKg, burning: p.burning, closed: p.closed,
        safetyFactor: Number.isFinite(p.safetyFactor ?? NaN) ? p.safetyFactor! : loads.minSafetyFactor,
        failure,
        damaged: Boolean(electricalFailure || damaged || liveDamage),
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
      if (!m || i === undefined) return
      const { state, model, compiled } = m.rt
      const spec = model.elements[i].spec
      if (
        !state.open[i] &&
        !state.welded[i] &&
        !(spec.kind === 'battery' && state.chargeAh[i] < spec.capacityAh * 0.99)
      )
        return
      const kg = Math.max(1, Math.ceil(compiled.byPath.get(path)!.massKg))
      return { kg, replace: () => machines.renew(id, path) }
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
      for (const m of live.values()) {
        if (Math.hypot(at[0] - m.build.pose.x, at[2] - m.build.pose.z) > 15) continue
        const local = toLocal(m.build.pose, at)
        for (let k = 0; k < m.rt.model.zones.length; k++) {
          const box = envelopeBox(m, k)
          if (!box) continue
          if (local[0] > box.min[0] && local[0] < box.max[0] && local[2] > box.min[2] && local[2] < box.max[2] && local[1] > box.min[1] - 0.3 && local[1] < box.max[1])
            return { build: m.build.id, airTempC: m.rt.state.zoneTemp[k] }
        }
      }
      return undefined
    },
    builds: () => [...live.values()].map((m) => m.build),
    clear() {
      live.clear()
    },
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
