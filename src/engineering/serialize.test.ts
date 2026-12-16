import { describe, expect, test } from 'vitest'
import {
  type Assembly, cabinPowerHeatingBlueprint, cargoRackBlueprint, cargoWinchBlueprint, compileAssembly, createMachineRuntime,
  deserializeAssembly, evaluateLoads, serializeAssembly, toDocument, wheelAssemblyBlueprint, windsockMastBlueprint,
  woodStoveShelterBlueprint,
} from './index'

const blueprints: [string, () => Assembly][] = [
  ['cargo rack', cargoRackBlueprint],
  ['wheel', wheelAssemblyBlueprint],
  ['windsock mast', windsockMastBlueprint],
  ['cargo winch', () => cargoWinchBlueprint()],
  ['cabin power and heating', () => cabinPowerHeatingBlueprint()],
  ['wood-stove shelter', () => woodStoveShelterBlueprint()],
]

describe('serialization', () => {
  test.each(blueprints)('%s round-trips to identical compiled physics', (_, make) => {
    const original = make()
    const text = serializeAssembly(original)
    const loaded = deserializeAssembly(text)
    expect(serializeAssembly(loaded)).toBe(text)
    const a = compileAssembly(original), b = compileAssembly(loaded)
    expect(b.massKg).toBe(a.massKg)
    expect(b.cg).toEqual(a.cg)
    expect(b.inertia).toEqual(a.inertia)
    expect(b.parts.map((p) => [p.path, p.pose, p.spec.params])).toEqual(a.parts.map((p) => [p.path, p.pose, p.spec.params]))
    expect(b.connections.map((c) => c.id)).toEqual(a.connections.map((c) => c.id))
    expect(evaluateLoads(b, { snowLoadPa: 1000 })).toEqual(evaluateLoads(a, { snowLoadPa: 1000 }))
  })

  test('a loaded machine runs exactly as the original', () => {
    const env = { ambientTempC: -30, windSpeedMs: 9 }
    const a = createMachineRuntime(cabinPowerHeatingBlueprint(), { maxSubstepS: 1, env })
    const b = createMachineRuntime(deserializeAssembly(serializeAssembly(cabinPowerHeatingBlueprint())), { maxSubstepS: 1, env })
    a.step(900)
    b.step(900)
    for (const path of ['tower/rotor', 'tower/generator', 'cabin/battery', 'cabin/heater', 'cabin/air']) expect(b.probe(path)).toEqual(a.probe(path))
  })

  test('only plain parameters are saved, never derived numbers', () => {
    const doc = toDocument(cargoRackBlueprint())
    const rail = doc.assembly.nodes.find((n) => n.id === 'rail-left')!
    expect(rail.kind === 'part' && rail.part).toEqual({
      type: 'square-tube',
      params: { sideMm: 25.4, wallMm: 1.65, lengthM: 1.2, material: 'al-6061-t6', holeMm: 6.35, holes: 4 },
    })
  })

  test('strict validation rejects malformed documents', () => {
    const good = JSON.parse(serializeAssembly(cargoRackBlueprint()))
    const mutate = (f: (d: any) => void) => {
      const d = structuredClone(good)
      f(d)
      return () => deserializeAssembly(JSON.stringify(d))
    }
    expect(() => deserializeAssembly('{not json')).toThrow(/not JSON/)
    expect(mutate((d) => (d.format = 'something-else'))).toThrow(/format/)
    expect(mutate((d) => (d.version = 99))).toThrow(/unsupported version 99/)
    expect(mutate((d) => (d.assembly.extra = 1))).toThrow(/unknown key "extra"/)
    expect(mutate((d) => (d.assembly.nodes[0].pose.quaternion = [0, 0, 0, 2]))).toThrow(/not a unit quaternion/)
    expect(mutate((d) => (d.assembly.nodes[0].pose.position = [0, 'x', 0]))).toThrow(/finite number/)
    expect(mutate((d) => (d.assembly.nodes[0].part.params.material = 'unobtainium'))).toThrow(/unknown material/)
    expect(mutate((d) => (d.assembly.nodes[0].part.params.wallMm = 50))).toThrow(/wall too thick/)
    expect(mutate((d) => (d.assembly.nodes[0].part.type = 'flux-capacitor'))).toThrow(/unknown part type/)
    expect(mutate((d) => (d.assembly.connections[0].b.port = 'hole-9'))).toThrow(/no port/)
    expect(mutate((d) => (d.assembly.connections[0].behavior = 'glue'))).toThrow(/unknown behaviour/)
    expect(mutate((d) => delete d.assembly.connections[0].fastener)).toThrow(/needs bolt hardware/)
    expect(mutate((d) => d.assembly.nodes.push(d.assembly.nodes[0]))).toThrow(/already exists/)
  })
})
