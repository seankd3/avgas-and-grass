import { describe, expect, test } from 'vitest'
import { compileAssembly, createMachineRuntime, type Probe, woodStoveShelterBlueprint } from './index'
import { windFilm } from './thermal'

describe('wood-stove shelter', () => {
  test('wind convection stays monotonic past 25 m/s', () => {
    expect(windFilm(60)).toBeGreaterThan(windFilm(25))
    expect(windFilm(100)).toBeGreaterThan(windFilm(60))
  })
  test('it compiles clean and stands on its four posts', () => {
    const c = compileAssembly(woodStoveShelterBlueprint())
    expect(c.issues).toEqual([])
    const rt = createMachineRuntime(woodStoveShelterBlueprint())
    expect(rt.loads().ok).toBe(true)
  })

  test('the stove burns its wood and warms the shelter well above the weather until the wood runs out', () => {
    const rt = createMachineRuntime(woodStoveShelterBlueprint({ fuelKg: 10, burnRateKgPerHr: 2.5 }), { maxSubstepS: 5, env: { ambientTempC: -30, windSpeedMs: 5 } })
    rt.step(3 * 3600)
    const stove = rt.probe('stove') as Probe
    const air = rt.probe('air') as Probe
    // 2.5 kg/h × 15.5 MJ/kg × 60 % ≈ 6.5 kW into a draughty ply-and-tin shelter.
    expect(stove.burning).toBe(true)
    expect(stove.fuelKg!).toBeCloseTo(10 - 2.5 * 3, 1)
    expect(stove.temperatureC).toBeGreaterThan(100)
    expect(air.temperatureC).toBeGreaterThan(-30 + 20) // uninsulated: about 29 K above the weather
    expect(rt.failures).toEqual([])

    rt.step(3 * 3600)
    expect((rt.probe('stove') as Probe).burning).toBe(false)
    expect((rt.probe('air') as Probe).temperatureC).toBeLessThan(air.temperatureC - 10)

    rt.stoke('stove', 5)
    rt.step(1800)
    expect((rt.probe('stove') as Probe).burning).toBe(true)
  })
})
