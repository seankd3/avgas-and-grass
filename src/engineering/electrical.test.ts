import { describe, expect, test } from 'vitest'
import {
  battery, blueprint, cabinPowerHeatingBlueprint, createMachineRuntime, halogenLamp, type MachineRuntime, type Probe, shuntRegulator,
  solarPanel,
} from './index'

/** The largest net current imbalance, A: what flows into each net from elements and wire runs. */
function kclResidual(rt: MachineRuntime) {
  const { model, state } = rt
  const r = new Float64Array(model.nets)
  model.elements.forEach((e, i) => ((r[e.pos] += state.current[i]), (r[e.neg] -= state.current[i])))
  model.wires.forEach((w, k) => ((r[w.a] += state.wireCurrent[k]), (r[w.b] -= state.wireCurrent[k])))
  return Math.max(...r.map(Math.abs))
}

const sunny = { ambientTempC: 25, sunIrradiance: 1000 }

describe('DC network solve', () => {
  test('a solar panel straight onto a stiff shunt regulator balances its currents exactly', () => {
    // 100 W, 12 V module (Isc 6.35 A) on a 14.1 V, 20 A shunt: the regulator holds the panel just above
    // its set point, taking all the panel gives. A capped mode-flipping iteration used to stop between
    // shunt-on and shunt-off states and report 6.1 A out of the panel and nanoamps into the regulator.
    const asm = blueprint('panel on regulator')
      .part('panel', solarPanel({ watts: 100, nominalV: 12 }))
      .part('regulator', shuntRegulator({ setV: 14.1, maxA: 20, nominalV: 12 }), [1, 0, 0])
      .wire('panel.pos', 'regulator.pos')
      .wire('panel.neg', 'regulator.neg')
      .assembly
    const rt = createMachineRuntime(asm, { maxSubstepS: 0.01, env: sunny })
    rt.step(0.01)
    const panel = rt.probe('panel') as Probe, reg = rt.probe('regulator') as Probe
    // Current out of the panel's + terminal is the current into the regulator's.
    expect(Math.abs(-panel.currentA! - reg.currentA!)).toBeLessThan(1e-3)
    expect(kclResidual(rt)).toBeLessThan(1e-4)
    expect(reg.currentA!).toBeGreaterThan(5.5)
    expect(reg.currentA!).toBeLessThan(6.4)
    // In the regulating band, between the set point and full shunt.
    expect(reg.voltageV!).toBeGreaterThan(14.1)
    expect(reg.voltageV!).toBeLessThan(14.1 + 20 / 40)
    expect(reg.voltageV!).toBeCloseTo(panel.voltageV!, 9)
  })

  test('panel, regulator, battery and lamp on real wire runs: every net balances, every step', () => {
    const asm = blueprint('solar bench')
      .part('panel', solarPanel({ watts: 100, nominalV: 12 }))
      .part('regulator', shuntRegulator({ setV: 14.1, maxA: 20, nominalV: 12 }), [1, 0, 0])
      .part('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), [2, 0, 0])
      .part('lamp', halogenLamp({ watts: 55, nominalV: 12 }), [3, 0, 0])
      .wire('panel.pos', 'regulator.pos', 12, 3)
      .wire('panel.neg', 'regulator.neg', 12, 3)
      .wire('regulator.pos', 'battery.pos', 10, 0.5)
      .wire('regulator.neg', 'battery.neg', 10, 0.5)
      .wire('battery.pos', 'lamp.in', 14, 2)
      .wire('lamp.out', 'battery.neg', 14, 2)
      .assembly
    const rt = createMachineRuntime(asm, { maxSubstepS: 0.5, env: sunny })
    for (let k = 0; k < 40; k++) {
      rt.step(0.5, { sunIrradiance: k < 20 ? 1000 : 0 })
      expect(kclResidual(rt)).toBeLessThan(1e-4)
    }
    expect((rt.probe('lamp') as Probe).lumens!).toBeGreaterThan(500)
  })

  test('the cabin and wind charger balance at every net through a cold windy hour', () => {
    const rt = createMachineRuntime(cabinPowerHeatingBlueprint(), { maxSubstepS: 1, env: { ambientTempC: -30, windSpeedMs: 10 } })
    for (let k = 0; k < 60; k++) {
      rt.step(60)
      expect(kclResidual(rt)).toBeLessThan(1e-4)
    }
  })

  test('400 parallel lamps with solar panel, shunt regulator and battery satisfy KCL on step 1', { timeout: 15_000 }, () => {
    const b = blueprint('400 parallel lamps')
      .part('panel', solarPanel({ watts: 100, nominalV: 12 }))
      .part('regulator', shuntRegulator({ setV: 14.1, maxA: 20, nominalV: 12 }), [1, 0, 0])
      .part('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), [2, 0, 0])
      .wire('panel.pos', 'regulator.pos', 10, 1)
      .wire('panel.neg', 'regulator.neg', 10, 1)
      .wire('regulator.pos', 'battery.pos', 10, 1)
      .wire('regulator.neg', 'battery.neg', 10, 1)
    const lampSpec = halogenLamp({ watts: 1, nominalV: 12 })
    for (let i = 0; i < 400; i++) {
      const id = `lamp_${i}`
      b.part(id, lampSpec, [3 + (i % 20) * 0.1, Math.floor(i / 20) * 0.1, 0])
        .wire('battery.pos', `${id}.in`, 16, 1)
        .wire(`${id}.out`, 'battery.neg', 16, 1)
    }
    const rt = createMachineRuntime(b.assembly, { maxSubstepS: 0.01, env: sunny })
    rt.step(0.01)
    expect(kclResidual(rt)).toBeLessThan(1e-4)
  })

  test('a hot solar panel keeps positive voltage and finite currents', () => {
    const asm = blueprint('hot panel')
      .part('panel', solarPanel({ watts: 100, nominalV: 12 }))
      .part('lamp', halogenLamp({ watts: 55, nominalV: 12 }), [1, 0, 0])
      .wire('panel.pos', 'lamp.in', 12, 1)
      .wire('lamp.out', 'panel.neg', 12, 1)
      .assembly
    const rt = createMachineRuntime(asm, { maxSubstepS: 0.01, env: { ambientTempC: 350, sunIrradiance: 1000 } })
    rt.step(0.01)
    const panel = rt.probe('panel') as Probe
    expect(Number.isFinite(panel.voltageV!)).toBe(true)
    expect(panel.voltageV!).toBeGreaterThan(0)
    expect(kclResidual(rt)).toBeLessThan(1e-4)
  })
})
