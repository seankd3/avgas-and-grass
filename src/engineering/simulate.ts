// One shared, multi-domain simulation of an assembly. Each sub-step runs the domains in causal
// order (controls read the last state and command actuators; electrics solve with the present
// shaft speeds; drivetrains take the motor and generator torques; heat takes every loss), so every
// domain sees the same parts, materials and connections. Nothing here is random.

import { compileAssembly, type CompiledAssembly } from './compile'
import { stepControls } from './controls'
import { stepElectrical, usableSoc } from './electrical'
import { type Engine, fireEngines, turnCranks } from './engine'
import type { Assembly } from './graph'
import { stepMechanical, type ShaftLoad } from './mechanical'
import { buildModel, defaultEnv, type Env, type MachineModel } from './model'
import { createState, type FailureEvent, type MachineState } from './state'
import { evaluateLoads, type LoadReport } from './structure'
import { stepThermal } from './thermal'

export { stepControls } from './controls'
export { stepElectrical } from './electrical'
export { stepMechanical } from './mechanical'
export { stepThermal } from './thermal'

export type Probe = {
  readonly path: string
  readonly name: string
  readonly temperatureC: number
  /** Multimeter: volts across its terminals, amps through it, watts it turns to heat. */
  readonly voltageV?: number
  readonly currentA?: number
  readonly powerW?: number
  readonly stateOfCharge?: number
  readonly rpm?: number
  readonly torqueNm?: number
  readonly signal?: { readonly value: number; readonly valid: boolean }
  readonly closed?: boolean
  readonly lumens?: number
  readonly fuelKg?: number
  readonly burning?: boolean
  readonly cableTensionN?: number
  readonly payloadSpeedMs?: number
  /** The worst stress check on this part or its joints in the present weather. */
  readonly safetyFactor?: number
  readonly stressMPa?: number
  readonly failed?: readonly string[]
}

export type AssemblyProbe = { readonly path: string; readonly name: string; readonly parts: readonly Probe[] }

export type MachineRuntime = {
  readonly compiled: CompiledAssembly
  readonly model: MachineModel
  readonly state: MachineState
  readonly time: number
  readonly failures: readonly FailureEvent[]
  /** Parts-built engines; their controls and readings are state.engines[i]. */
  readonly engines: readonly Engine[]
  /** What keeps any of them from running. */
  readonly engineIssues: readonly string[]
  step(dt: number, env?: Partial<Env>, loads?: readonly ShaftLoad[]): void
  probe(path: string): Probe | AssemblyProbe
  /** Flip a toggle switch. */
  setSwitch(path: string, on: boolean): void
  /** Load wood into a stove and (re)light it. */
  stoke(path: string, kg: number): void
  /** Static check of the structure under the present (or given) weather. */
  loads(env?: Partial<Env>): LoadReport
}

/** Most sub-steps one `step` call may take; a longer interval has to be advanced in parts. */
export const MAX_SUBSTEPS_PER_STEP = 1_000_000

/** Engines take finer sub-steps: a light crank gains a lot of speed in one firing stroke. */
export const ENGINE_SUBSTEP_S = 0.002

export function createMachineRuntime(assembly: Assembly, opts: { maxSubstepS?: number; env?: Partial<Env> } = {}): MachineRuntime {
  if (opts.maxSubstepS !== undefined && (!Number.isFinite(opts.maxSubstepS) || opts.maxSubstepS <= 0))
    throw new RangeError(`createMachineRuntime: maxSubstepS must be a finite time > 0 s, not ${opts.maxSubstepS}`)
  const compiled = compileAssembly(assembly)
  const model = buildModel(compiled)
  const maxSub = opts.maxSubstepS ?? (model.engines.length ? ENGINE_SUBSTEP_S : 0.01)
  let env: Env = { ...defaultEnv(), ...opts.env }
  const state = createState(model, env)
  let loadCache: { key: string; report: LoadReport } | undefined

  const loads = (e: Partial<Env> = {}) => {
    const full = { ...env, ...e }
    const key = JSON.stringify([full.gravity, full.snowLoadPa, full.windSpeedMs, full.ambientTempC])
    if (loadCache?.key === key) return loadCache.report
    const report = evaluateLoads(compiled, { gravity: full.gravity, snowLoadPa: full.snowLoadPa, windSpeedMs: full.windSpeedMs, tempC: full.ambientTempC })
    loadCache = { key, report }
    return report
  }

  const probePart = (path: string): Probe => {
    const p = compiled.byPath.get(path)!
    const out: { -readonly [K in keyof Probe]: Probe[K] } = { path, name: p.spec.name, temperatureC: state.temp.get(path) ?? env.ambientTempC }
    const ei = model.elementOf.get(path)
    if (ei !== undefined) {
      const e = model.elements[ei]
      out.voltageV = state.netV[e.pos] - state.netV[e.neg]
      out.currentA = state.current[ei]
      out.powerW = state.heatW[ei]
      if (e.spec.kind === 'battery') out.stateOfCharge = usableSoc(e.spec, state.chargeAh[ei], out.temperatureC)
      if (e.spec.kind === 'switch' || e.spec.kind === 'relay') out.closed = !!(state.closed[ei] || state.welded[ei])
      if (e.spec.kind === 'load' && e.spec.role === 'lamp') out.lumens = state.lumens[ei]
    }
    const g = model.groupOf.get(path)
    if (g !== undefined) {
      const m = model.groups[g].members.find((x) => x.part === path)!
      out.rpm = (m.sign * state.omega[g] * 30) / Math.PI
      out.torqueNm = state.partTorque.get(path) ?? 0
      model.couplings.forEach((c, k) => {
        if (c.partB === path) out.torqueNm = state.couplingTorque[k]
      })
    }
    const sig = state.signal.get(path)
    if (sig) out.signal = { ...sig }
    if (p.spec.combustion) (out.fuelKg = state.fuelKg.get(path)), (out.burning = state.lit.get(path))
    model.payloads.forEach((pl, k) => {
      if (pl.drum === path || pl.sled === path) (out.cableTensionN = state.cableTension[k]), (out.payloadSpeedMs = state.payloadSpeed[k])
      if (pl.drum === path) out.torqueNm = state.cableTension[k] * pl.radiusM
    })
    if (p.spec.section || compiled.connections.some((c) => c.behavior === 'fastened' && (c.a.part === path || c.b.part === path))) {
      const r = loads()
      const member = r.members.find((m) => m.part === path)
      const joints = r.joints.filter((j) => {
        const c = compiled.connections.find((x) => x.id === j.connection)!
        return c.a.part === path || c.b.part === path
      })
      const factors = [member?.safetyFactor ?? Infinity, ...joints.map((j) => j.safetyFactor)]
      out.safetyFactor = Math.min(...factors)
      if (member) out.stressMPa = member.maxStressMPa
    }
    const failed = state.failures.filter((f) => f.part === path).map((f) => f.cause)
    if (failed.length) out.failed = failed
    return out
  }

  const runtime: MachineRuntime = {
    compiled,
    model,
    state,
    get time() {
      return state.t
    },
    get failures() {
      return state.failures
    },
    engines: model.engines,
    engineIssues: model.engineIssues,
    step(dt, e = {}, shaftLoads) {
      if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) throw new RangeError(`step: dt must be a finite time ≥ 0 s, not ${dt}`)
      const steps = Math.max(1, Math.ceil(dt / maxSub - 1e-9))
      if (steps > MAX_SUBSTEPS_PER_STEP)
        throw new RangeError(`step: ${dt} s at ${maxSub} s sub-steps is ${steps} sub-steps, over the ${MAX_SUBSTEPS_PER_STEP} limit; advance it in parts`)
      env = { ...env, ...e }
      if (dt === 0) return
      const h = dt / steps
      for (let k = 0; k < steps; k++) {
        state.heatIn.clear()
        stepControls(model, state, h, env)
        stepElectrical(model, state, h, env)
        if (model.engines.length) {
          const before = Float64Array.from(state.omega)
          const fired = fireEngines(model, state, h, env)
          stepMechanical(model, state, h, env, shaftLoads ? [...shaftLoads, ...fired] : fired)
          turnCranks(model, state, h, before)
        } else stepMechanical(model, state, h, env, shaftLoads)
        stepThermal(model, state, h, env)
        state.t += h
      }
    },
    probe(path) {
      if (compiled.byPath.has(path)) return probePart(path)
      const prefix = path + '/'
      const parts = compiled.parts.filter((p) => p.path.startsWith(prefix))
      if (!parts.length) throw new Error(`probe: nothing at "${path}"`)
      return { path, name: path, parts: parts.map((p) => probePart(p.path)) }
    },
    setSwitch(path, on) {
      const i = model.elementOf.get(path)
      if (i === undefined || model.elements[i].spec.kind !== 'switch') throw new Error(`setSwitch: "${path}" is not a switch`)
      state.closed[i] = on ? 1 : 0
    },
    stoke(path, kg) {
      const p = compiled.byPath.get(path)
      if (!p?.spec.combustion) throw new Error(`stoke: "${path}" is not a stove`)
      state.fuelKg.set(path, (state.fuelKg.get(path) ?? 0) + kg)
      state.lit.set(path, true)
    },
    loads,
  }
  return runtime
}
