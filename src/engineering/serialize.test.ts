import { describe, expect, test } from 'vitest'
import {
  type Assembly, cabinBlueprint, cabinPowerHeatingBlueprint, cargoRackBlueprint, cargoWinchBlueprint, compileAssembly, createMachineRuntime,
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
  test('opens pre-rename drawings and writes the new format without changing parts', () => {
    const drawing = toDocument(cargoRackBlueprint())
    expect(drawing.format).toBe('avgas-and-grass/assembly')
    const old = { ...drawing, format: 'gravel-and-gasoline/assembly' }
    expect(toDocument(deserializeAssembly(old))).toEqual(drawing)
  })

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

  test('prototype keys are never materials, in any document', () => {
    const good = JSON.parse(serializeAssembly(cabinBlueprint()))
    for (const name of ['__proto__', 'constructor', 'toString']) {
      const d = structuredClone(good)
      d.assembly.nodes.find((n: { id: string }) => n.id === 'floor').part.params.core = name
      expect(() => deserializeAssembly(JSON.stringify(d)), name).toThrow(/unknown material/)
    }
  })

  test('a connection with impossible hardware is refused when built, loaded or compiled', () => {
    // Built: zero-length heater wire would give NaN battery voltage and charge.
    expect(() => cabinBlueprint({ heaterWireLengthM: 0 })).toThrow(/wire length must be a finite length > 0/)
    expect(() => cabinBlueprint({ heaterWireLengthM: -1 })).toThrow(/wire length/)
    expect(() => cabinBlueprint({ heaterWireAwg: 2.5 })).toThrow(/whole AWG/)
    expect(() => cabinBlueprint({ heaterWireAwg: 99 })).toThrow(/whole AWG/)

    // Loaded.
    const winch = JSON.parse(serializeAssembly(cargoWinchBlueprint()))
    const mutate = (f: (d: any) => void) => {
      const d = structuredClone(winch)
      f(d)
      return () => deserializeAssembly(JSON.stringify(d))
    }
    const wired = (d: any) => d.assembly.connections.find((c: { wire?: unknown }) => c.wire)
    const spaced = (d: any) => d.assembly.connections.find((c: { fastener?: { spacingM?: number } }) => c.fastener?.spacingM !== undefined)
    const bolted = (d: any) => d.assembly.connections.find((c: { fastener?: unknown }) => c.fastener)
    expect(mutate((d) => (wired(d).wire.lengthM = 0))).toThrow(/wire length/)
    expect(mutate((d) => (wired(d).wire.awg = 3.5))).toThrow(/whole AWG/)
    expect(mutate((d) => (spaced(d).fastener.spacingM = 0))).toThrow(/bolt spacing must be a finite length > 0/)
    expect(mutate((d) => (spaced(d).fastener.spacingM = -0.1))).toThrow(/bolt spacing/)
    expect(mutate((d) => (bolted(d).fastener.count = 0))).toThrow(/bolt count/)
    expect(mutate((d) => (bolted(d).fastener.count = 1.5))).toThrow(/bolt count/)
    expect(mutate((d) => (bolted(d).fastener.shearPlanes = 0))).toThrow(/shear planes/)
    expect(mutate((d) => (wired(d).belt = { pretensionN: 1, frictionCoeff: 0.5, wrapRad: 3 }))).toThrow(/only a belt/)

    // Assembled by hand and compiled.
    const built = cargoWinchBlueprint()
    const zeroWire = { ...built, connections: built.connections.map((c) => (c.wire ? { ...c, wire: { ...c.wire, lengthM: 0 } } : c)) }
    expect(() => compileAssembly(zeroWire)).toThrow(/compile: connection .*wire length/)
    const zeroSpacing = {
      ...built,
      connections: built.connections.map((c) => (c.fastener?.spacingM !== undefined ? { ...c, fastener: { ...c.fastener, spacingM: 0 } } : c)),
    }
    expect(() => compileAssembly(zeroSpacing)).toThrow(/bolt spacing/)
  })
})
