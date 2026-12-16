import { describe, expect, test } from 'vitest'
import {
  type Assembly, cabinBlueprint, cabinPowerHeatingBlueprint, connect, createMachineRuntime, type Probe, unpackSubAssembly,
} from './index'

const cold = { ambientTempC: -30, windSpeedMs: 10 }
const probe = (rt: ReturnType<typeof createMachineRuntime>, path: string) => rt.probe(path) as Probe

describe('cabin power and heating at −30 °C', () => {
  test('the wind charger spins, charges the bank, and the thermostat holds the cabin near 15 °C', () => {
    const rt = createMachineRuntime(cabinPowerHeatingBlueprint(), { maxSubstepS: 2, env: cold })
    rt.step(600)
    const rotor = probe(rt, 'tower/rotor')
    const gen = probe(rt, 'tower/generator')
    // λ = ωR/v near the rotor's design tip-speed ratio of 6.
    expect((rotor.rpm! * Math.PI / 30) * 1.2 / 10).toBeGreaterThan(4.5)
    expect((rotor.rpm! * Math.PI / 30) * 1.2 / 10).toBeLessThan(7)
    expect(gen.currentA!).toBeLessThan(-25) // out of its positive terminal: generating
    expect(probe(rt, 'tower/rotor').torqueNm!).toBeGreaterThan(15)
    // The heater is on hard while the cabin is cold.
    expect(probe(rt, 'cabin/heater').powerW!).toBeGreaterThan(1000)

    rt.step(6 * 3600)
    let lo = Infinity, hi = -Infinity, sum = 0
    for (let k = 0; k < 120; k++) {
      rt.step(30)
      const t = probe(rt, 'cabin/air').temperatureC
      lo = Math.min(lo, t), hi = Math.max(hi, t), sum += t
    }
    expect(sum / 120).toBeGreaterThan(13.5)
    expect(sum / 120).toBeLessThan(16.5)
    expect(hi - lo).toBeLessThan(2)
    // 45 K above the weather outside, through 140 mm of mineral wool.
    expect(probe(rt, 'cabin/wall-south').temperatureC).toBeGreaterThan(-30)
    const bank = probe(rt, 'cabin/battery')
    expect(bank.stateOfCharge!).toBeGreaterThan(0.85)
    expect(bank.temperatureC).toBeGreaterThan(5)
    expect(probe(rt, 'cabin/lamp').lumens!).toBeGreaterThan(900)
    expect(probe(rt, 'cabin/thermostat').signal).toMatchObject({ valid: true })
    expect(rt.failures).toEqual([])
  })

  test('with the heater off the surplus charges a run-down bank; in a calm the bank carries the load', () => {
    const windy = createMachineRuntime(cabinPowerHeatingBlueprint({ setpointC: -60 }), { maxSubstepS: 1, env: cold })
    const bank = windy.model.elementOf.get('cabin/battery')!
    windy.state.chargeAh[bank] = 140
    windy.step(600)
    expect(probe(windy, 'cabin/battery').currentA!).toBeGreaterThan(10)
    expect(windy.state.chargeAh[bank]).toBeGreaterThan(141)
    expect(windy.failures).toEqual([])

    // Left at 45 % in a −30 °C cabin, the dilute electrolyte freezes (BCI: about −24 °C at half charge).
    const neglected = createMachineRuntime(cabinPowerHeatingBlueprint({ setpointC: -60 }), { maxSubstepS: 1, env: cold })
    neglected.state.chargeAh[bank] = 90
    neglected.step(10)
    expect(neglected.failures.find((f) => f.part === 'cabin/battery')?.cause).toMatch(/^electrolyte froze at -30 °C/)

    const calm = createMachineRuntime(cabinPowerHeatingBlueprint(), { maxSubstepS: 1, env: { ambientTempC: -30, windSpeedMs: 0 } })
    calm.step(600)
    expect(probe(calm, 'tower/rotor').rpm!).toBeCloseTo(0, 6)
    expect(probe(calm, 'tower/generator').currentA!).toBeCloseTo(0, 3) // the blocking diode holds
    expect(probe(calm, 'cabin/battery').currentA!).toBeLessThan(-40)
  })

  test('an undersized heater wire drops the voltage and cooks its insulation', () => {
    const good = createMachineRuntime(cabinPowerHeatingBlueprint(), { maxSubstepS: 1, env: cold })
    const thin = createMachineRuntime(cabinPowerHeatingBlueprint({ heaterWireAwg: 22, heaterWireLengthM: 10 }), { maxSubstepS: 1, env: cold })
    good.step(30)
    thin.step(30)
    const vGood = probe(good, 'cabin/heater').voltageV!, vThin = probe(thin, 'cabin/heater').voltageV!
    const bus = probe(thin, 'cabin/battery').voltageV!
    expect(vGood).toBeGreaterThan(0.95 * probe(good, 'cabin/battery').voltageV!)
    // 20 m of 22 AWG is about 1.06 Ω in series with a 0.5 Ω element.
    expect(vThin).toBeLessThan(0.45 * bus)
    expect(probe(thin, 'cabin/heater').powerW!).toBeLessThan(0.25 * probe(good, 'cabin/heater').powerW!)
    thin.step(600)
    expect(thin.failures.some((f) => f.cause.startsWith('wire insulation melted') && /22 AWG/.test(f.cause))).toBe(true)
  })

  test('a short circuit or an overload blows the fuse that protects it', () => {
    // Short: the heater fuse's output straight to the negative bus.
    let flat: Assembly = unpackSubAssembly(cabinPowerHeatingBlueprint(), 'cabin')
    flat = connect(flat, { a: { node: 'heater-fuse', port: 'out' }, b: { node: 'battery', port: 'neg' }, behavior: 'wire', wire: { awg: 10, lengthM: 0.3 } })
    const shorted = createMachineRuntime(flat, { maxSubstepS: 0.01, env: cold })
    shorted.step(0.5)
    const blown = shorted.failures.find((f) => f.part === 'heater-fuse')
    expect(blown?.cause).toMatch(/^fuse blew: \d+(\.\d)? A through a 60 A fuse/)
    expect(blown!.t).toBeLessThan(0.3)
    shorted.step(1)
    expect(Math.abs(probe(shorted, 'heater-fuse').currentA!)).toBeLessThan(1e-3)

    // Overload: a 0.2 Ω element (about 125 A) on the same 60 A fuse goes in a few seconds.
    const over = createMachineRuntime(cabinPowerHeatingBlueprint({ heaterOhms: 0.2 }), { maxSubstepS: 0.05, env: cold })
    over.step(20)
    const f = over.failures.find((x) => x.part === 'cabin/heater-fuse')
    expect(f).toBeDefined()
    expect(f!.t).toBeGreaterThan(0.5)
    expect(f!.t).toBeLessThan(10)
    expect(probe(over, 'cabin/heater').powerW!).toBeLessThan(1)
  })

  test('a pure-integral thermostat saturates to full heat at once, and never winds up past it', () => {
    // kp = 0, ki = 1 at −30 °C: 45 K of error integrates past full output in the first second. Clamping
    // used to throw the whole increment away and leave the output at 0 for ever.
    const rt = createMachineRuntime(cabinBlueprint({ kp: 0, ki: 1 }), { maxSubstepS: 1, env: { ambientTempC: -30 } })
    rt.step(2)
    expect(probe(rt, 'thermostat').signal).toEqual({ value: 1, valid: true })
    expect(rt.state.integral.get('thermostat')).toBe(1)
    expect(probe(rt, 'heater').powerW!).toBeGreaterThan(1000)
    let warmest = -Infinity
    for (let k = 0; k < 60; k++) {
      rt.step(60)
      expect(rt.state.integral.get('thermostat')!).toBeLessThanOrEqual(1)
      expect(rt.state.integral.get('thermostat')!).toBeGreaterThanOrEqual(0)
      warmest = Math.max(warmest, probe(rt, 'air').temperatureC)
    }
    expect(warmest).toBeGreaterThan(10)
    // Once past the set point, the clamped integral unwinds at once and the heater backs off.
    rt.step(4 * 3600)
    expect(probe(rt, 'air').temperatureC).toBeLessThan(20)
  })
})
