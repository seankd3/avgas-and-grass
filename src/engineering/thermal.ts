// Heat. Every part is a lumped thermal mass m·c_p. Parts mounted inside a shelter exchange heat
// with its air; wall and roof panels sit between that air and the outside; everything else sees the
// ambient air and the wind. Shelters are solved implicitly as one small network (stable at long
// steps); free-standing parts take the exact exponential step.
//
// Films: inside surfaces h ≈ 8 W/m²K (ASHRAE Fundamentals, R_si = 0.12 m²K/W). Outside, the wind
// raises convection by Siple & Passel's wind-chill coefficient, h = 10.45 − v + 10√v W/m²K.
// Radiation is linearised, h_r = 4εσT̄³ with ε = 0.85. Infiltration ρ·c_p·V·ACH/3600.
// Wood fuel: about 15.5 MJ/kg at 20 % moisture, 60 % of it into the room (EPA Phase II stove).

import { airDensity } from './mechanical'
import { luFactor, luSolve } from './math'
import type { Env, MachineModel } from './model'
import { fail, type MachineState } from './state'

const SIGMA = 5.670374e-8
const H_INSIDE = 8
export const windFilm = (v: number) => {
  const w = Math.max(0, v)
  return 10.45 - Math.min(25, w) + 10 * Math.sqrt(w)
}
const radiative = (a: number, b: number) => 4 * 0.85 * SIGMA * ((a + b) / 2 + 273.15) ** 3

export function stepThermal(model: MachineModel, state: MachineState, dt: number, env: Env) {
  const parts = model.compiled.parts
  const amb = env.ambientTempC
  const hOut = windFilm(env.windSpeedMs)

  // Combustion.
  for (const p of parts) {
    const c = p.spec.combustion
    if (!c) continue
    const fuel = state.fuelKg.get(p.path) ?? 0
    if (!state.lit.get(p.path) || fuel <= 0) {
      state.lit.set(p.path, false)
      continue
    }
    const damper = state.signal.get(`${p.path}:damper`)
    const open = damper?.valid ? Math.max(0.25, Math.min(1, damper.value)) : 1
    const burn = Math.min(fuel, ((c.burnRateKgPerHr * open) / 3600) * dt)
    state.fuelKg.set(p.path, fuel - burn)
    state.heatIn.set(p.path, (state.heatIn.get(p.path) ?? 0) + (burn * c.heatValueJPerKg * c.efficiency) / dt)
  }

  const capacity = (path: string) => {
    const p = model.compiled.byPath.get(path)!
    return Math.max(p.massKg * p.spec.specificHeat, 1)
  }
  const sun = (path: string) => {
    const p = model.compiled.byPath.get(path)!
    return env.sunIrradiance > 0 ? 0.6 * env.sunIrradiance * (p.spec.surfaceAreaM2 / 4) : 0
  }

  // Shelters: zones, what is inside them and their walls, solved together.
  const coupled: string[] = []
  for (const p of parts) if (!p.spec.zone && (model.inZone.has(p.path) || model.envelopeOf.has(p.path))) coupled.push(p.path)
  const nz = model.zones.length
  const n = nz + coupled.length
  if (n > 0) {
    const idx = new Map(coupled.map((p, k) => [p, nz + k]))
    const A = new Float64Array(n * n)
    const b = new Float64Array(n)
    const T = (k: number) => (k < nz ? state.zoneTemp[k] : state.temp.get(coupled[k - nz])!)
    const link = (i: number, j: number, g: number) => {
      A[i * n + i] += g
      A[j * n + j] += g
      A[i * n + j] -= g
      A[j * n + i] -= g
    }
    const toAmbient = (i: number, g: number) => {
      A[i * n + i] += g
      b[i] += g * amb
    }
    model.zones.forEach((z, k) => {
      const air = airDensity(state.zoneTemp[k], env.pressurePa) * z.volumeM3
      const C = air * 1005
      A[k * n + k] += C / dt
      b[k] += (C / dt) * state.zoneTemp[k]
      toAmbient(k, (air * 1005 * z.ach) / 3600)
    })
    for (const path of coupled) {
      const i = idx.get(path)!
      const p = model.compiled.byPath.get(path)!
      const C = capacity(path)
      A[i * n + i] += C / dt
      b[i] += (C / dt) * T(i) + (state.heatIn.get(path) ?? 0)
      const env0 = p.spec.envelope
      const z = model.envelopeOf.get(path)
      if (env0 && z !== undefined) {
        const half = 2 * env0.conductanceWPerM2K
        const hi = H_INSIDE + radiative(T(i), state.zoneTemp[z])
        const ho = hOut + radiative(T(i), amb)
        link(i, z, env0.areaM2 / (1 / hi + 1 / half))
        toAmbient(i, env0.areaM2 / (1 / ho + 1 / half))
        b[i] += sun(path)
      } else {
        const z2 = model.inZone.get(path)!
        link(i, z2, p.spec.surfaceAreaM2 * (H_INSIDE + radiative(T(i), state.zoneTemp[z2])))
      }
    }
    const x = luSolve(luFactor(A, n), b)
    for (let k = 0; k < nz; k++) state.zoneTemp[k] = x[k]
    coupled.forEach((p, k) => state.temp.set(p, x[nz + k]))
    model.zones.forEach((z, k) => state.temp.set(z.part, state.zoneTemp[k]))
  }

  // Free-standing parts: exact first-order step toward their balance with the outside air.
  for (const p of parts) {
    if (p.spec.zone || model.inZone.has(p.path) || model.envelopeOf.has(p.path)) continue
    const t0 = state.temp.get(p.path) ?? amb
    const C = capacity(p.path)
    const q = (state.heatIn.get(p.path) ?? 0) + sun(p.path)
    const g = p.spec.surfaceAreaM2 * (hOut + radiative(t0, amb))
    if (g <= 0) state.temp.set(p.path, t0 + (q * dt) / C)
    else {
      const ss = amb + q / g
      state.temp.set(p.path, ss + (t0 - ss) * Math.exp((-g * dt) / C))
    }
  }

  // Over-temperature, by cause.
  for (const p of parts) {
    const max = p.spec.maxTempC
    const t = state.temp.get(p.path)!
    if (max === undefined || t <= max) continue
    const e = model.elementOf.get(p.path)
    if (e !== undefined && !state.open[e]) {
      state.open[e] = 1
      const what = p.spec.electrical?.kind === 'machine' ? 'winding insulation burned out' : p.spec.electrical?.kind === 'conductor' ? 'wire insulation melted and the conductor parted' : 'element burned out'
      fail(state, p.path, `${what} at ${t.toFixed(0)} °C (rated ${max} °C)`)
    }
    if (p.spec.combustion) fail(state, p.path, `over-fired: cast iron cracked at ${t.toFixed(0)} °C`)
  }
}
