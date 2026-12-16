import { describe, expect, test } from 'vitest'
import { compileAssembly, serializeAssembly } from '../engineering'
import {
  addStrip, assemblyOf, blueprint, BLUEPRINTS, bounds, compiledOf, dismantle, emptyField, fieldFromJSON, fieldToJSON, FIREBOX_KG, footprintRadius,
  place, readBuild, readBuilds, readStrips, remember, toLocal, toWorld,
} from './state'

const shelter = () => blueprint('shelter')!.make()

describe('placed builds', () => {
  test('every starter blueprint is a real assembly that compiles clean', () => {
    for (const b of BLUEPRINTS) expect(compileAssembly(b.make()).issues.filter((i) => i.severity === 'error')).toEqual([])
  })

  test('a build stands at a free world pose and turns about its own origin', () => {
    const { field, build } = place(emptyField(), 'shelter', 'Wood-stove shelter', shelter(), { x: 1234.5, y: 41.2, z: -876.25, yaw: 0.7 })
    expect(field.builds).toHaveLength(1)
    expect(build.pose).toEqual({ x: 1234.5, y: 41.2, z: -876.25, yaw: 0.7 })
    // A post 1.5 m out on +X and +Z lands where a 0.7 rad turn about +Y puts it, not on any grid.
    const w = toWorld(build.pose, [1.5, 0, 1.5])
    expect(w[0]).toBeCloseTo(1234.5 + 1.5 * Math.cos(0.7) + 1.5 * Math.sin(0.7), 9)
    expect(w[2]).toBeCloseTo(-876.25 - 1.5 * Math.sin(0.7) + 1.5 * Math.cos(0.7), 9)
    const back = toLocal(build.pose, w)
    expect(back[0]).toBeCloseTo(1.5, 9)
    expect(back[2]).toBeCloseTo(1.5, 9)
    // Its footprint holds the 3 m shelter and its roof overhang.
    const r = footprintRadius(compiledOf(build))
    expect(r).toBeGreaterThan(2.1)
    expect(r).toBeLessThan(3.5)
    expect(bounds(compiledOf(build)).min[1]).toBeLessThan(0.01)
  })

  test('the saved document is the engineering serializer’s, and the field round-trips as JSON', () => {
    let f = place(emptyField(), 'shelter', 'Wood-stove shelter', shelter(), { x: 10, y: 2, z: 20, yaw: 1 }).field
    f = place(f, 'winch', 'Electric cargo winch', blueprint('winch')!.make(), { x: -40, y: 3, z: 5, yaw: -2 }).field
    f = remember(f, 'shelter-1', { stoves: { stove: { fuelKg: 4.5, lit: true } }, switches: {} })
    f = remember(f, 'winch-2', { stoves: {}, switches: { switch: true } })
    f = addStrip(f, { name: 'Bush Strip 1', x: 900, z: -300, y: 12, heading: 0.4, lengthM: 120, widthM: 18, surface: 'grass' }).field
    expect(JSON.stringify(f.builds[0].document)).toBe(serializeAssembly(assemblyOf(f.builds[0])))
    const back = fieldFromJSON(fieldToJSON(f))
    expect(JSON.parse(JSON.stringify(back))).toEqual(JSON.parse(JSON.stringify(f)))
    expect(compileAssembly(assemblyOf(back.builds[1])).parts.length).toBe(compileAssembly(blueprint('winch')!.make()).parts.length)
  })

  test('dismantling removes only that build', () => {
    let f = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: 0, y: 0, z: 0, yaw: 0 }).field
    f = place(f, 'windsock', 'Windsock mast', blueprint('windsock')!.make(), { x: 8, y: 0, z: 0, yaw: 0 }).field
    f = dismantle(f, 'rack-1')
    expect(f.builds.map((b) => b.id)).toEqual(['windsock-2'])
    expect(() => dismantle(f, 'rack-1')).toThrow(/no build/)
    // A new build never reuses a live id.
    f = place(f, 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: 0, y: 0, z: 0, yaw: 0 }).field
    expect(new Set(f.builds.map((b) => b.id)).size).toBe(2)
  })

  test('malformed builds and strips are dropped; the good ones survive', () => {
    const good = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: 3, y: 1, z: 4, yaw: 0 }).build
    const json = JSON.parse(JSON.stringify(good))
    const bad = [
      { ...json, pose: { x: 'a', y: 0, z: 0, yaw: 0 } },
      { ...json, id: 'x', document: { ...json.document, version: 99 } },
      { ...json, id: 'y', document: { ...json.document, assembly: { ...json.document.assembly, nodes: [{ kind: 'part', id: 'p', pose: json.document.assembly.nodes[0].pose, part: { type: 'unobtainium', params: {} } }] } } },
      { ...json, id: 'z', stoves: { stove: { fuelKg: -1, lit: true } } },
      { ...json, id: 'w', switches: { s: 'on' } },
      null,
      42,
    ]
    expect(readBuilds([json, ...bad, json]).map((b) => b.id)).toEqual([good.id])
    expect(readBuild(bad[2])).toBeUndefined()
    // A save from before the firebox had a size (212 kg after 50 stokes) keeps the build, with a full firebox.
    expect(readBuild({ ...json, stoves: { stove: { fuelKg: 212, lit: true } } })!.stoves).toEqual({ stove: { fuelKg: FIREBOX_KG, lit: true } })
    expect(readBuilds('nope')).toEqual([])
    const strip = { id: 'strip-1', name: 'Bush Strip 1', x: 1, z: 2, y: 3, heading: 0, lengthM: 120, widthM: 18, surface: 'grass' }
    expect(readStrips([strip, { ...strip, id: 'strip-2', surface: 'lava' }, { ...strip, id: 'strip-3', lengthM: Infinity }, { ...strip, id: 'strip-4', widthM: 2 }])).toEqual([strip])
  })
})
