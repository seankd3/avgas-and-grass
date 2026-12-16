import { describe, expect, test } from 'vitest'
import * as E from '../engineering'
import { presets } from '../workshop/design'
import { bounds } from './state'
import { addWorkshopDrawing, workshopBlueprints, type WorkshopFile } from './workshop'

// Two plates bolted far past the bolt's yield: a drawing with a drawing error.
function yielded() {
  const plate = E.sheetPlate({ widthM: 0.16, heightM: 0.06, thicknessMm: 4, material: 'al-6061-t6', holeMm: 8.5 })
  return E.blueprint('Overtorqued')
    .part('plate-a', plate)
    .part('plate-b', plate, [0.11, 0.01, 0.02], E.quatFromAxisAngle([0, 1, 0], 0.42))
    .snap('plate-b.hole-1', 'plate-a.hole-2', 'coaxial-bolts')
    .bolt('plate-b.hole-1', 'plate-a.hole-2', E.hexBolt({ diameterMm: 8, lengthMm: 25, torqueNm: 400 }))
    .assembly
}

const file = (slots: [string, unknown][]) =>
  JSON.stringify({ draft: E.toDocument(presets['Trail buggy']()), slots, course: 'runway' })

describe('the Workshop drawing file', () => {
  test('only named drawings that compile cleanly are buildable, in the order they were saved', () => {
    expect(E.compileAssembly(yielded()).issues.some((i) => i.severity === 'error')).toBe(true)
    const list = workshopBlueprints(
      file([
        ['Tower', E.toDocument(E.windTowerBlueprint())],
        ['Empty', E.toDocument(E.emptyAssembly('Empty'))],
        ['Torn', { format: 'gravel-and-gasoline/assembly', version: 1, assembly: { name: 'x', nodes: 'no' } }],
        ['Yielded', E.toDocument(yielded())],
        ['', E.toDocument(E.cargoRackBlueprint())],
        [7 as unknown as string, E.toDocument(E.cargoRackBlueprint())],
        ['Buggy', E.toDocument(presets['Trail buggy']())],
      ]),
    )
    expect(list.map((b) => [b.id, b.name])).toEqual([
      ['workshop:Tower', 'Tower'],
      ['workshop:Buggy', 'Buggy'],
    ])
    // Each stands on its lowest part, wherever the bench centred it.
    for (const b of list) expect(bounds(E.compileAssembly(b.make())).min[1]).toBeCloseTo(0, 9)
    expect(bounds(E.compileAssembly(presets['Trail buggy']())).min[1]).toBeLessThan(-0.4)
  })

  test('no file, or one that cannot be read, gives no drawings and never throws', () => {
    for (const raw of [null, '', '{', 'null', '[]', '"text"', '{"slots":7}', '{"slots":[7,[1],["a"]]}']) expect(workshopBlueprints(raw)).toEqual([])
  })

  test('a drawing saved again is a new version of the same id', () => {
    const before = workshopBlueprints(file([['Rack', E.toDocument(E.cargoRackBlueprint())]]))[0]
    const same = workshopBlueprints(file([['Rack', E.toDocument(E.cargoRackBlueprint())]]))[0]
    const after = workshopBlueprints(file([['Rack', E.toDocument(E.windTowerBlueprint())]]))[0]
    expect(same.version).toBe(before.version)
    expect(after.id).toBe(before.id)
    expect(after.version).not.toBe(before.version)
  })

  test('saving from the field adds a named drawing under a free name and keeps the rest of the file', () => {
    const raw = file([['Rack', E.toDocument(E.cargoRackBlueprint())]])
    const first = addWorkshopDrawing(raw, 'Rack', E.windTowerBlueprint())
    if (!first.ok) throw Error(first.reason)
    expect(first.name).toBe('Rack 2')
    const second = addWorkshopDrawing(first.text, 'Rack', E.windTowerBlueprint())
    if (!second.ok) throw Error(second.reason)
    expect(second.name).toBe('Rack 3')
    const saved = JSON.parse(second.text) as WorkshopFile
    const was = JSON.parse(raw) as WorkshopFile
    expect(saved.draft).toEqual(was.draft)
    expect(saved.course).toBe('runway')
    expect(saved.slots.map(([k]) => k)).toEqual(['Rack', 'Rack 2', 'Rack 3'])
    expect(saved.slots[0]).toEqual(was.slots[0])
    // The drawing carries its new name, and the Workshop's own loader reads it back.
    expect(E.deserializeAssembly(saved.slots[2][1]).name).toBe('Rack 3')
    expect(workshopBlueprints(second.text).map((b) => b.name)).toEqual(['Rack', 'Rack 2', 'Rack 3'])
  })

  test('with no file yet a save starts one; an unreadable file is left alone', () => {
    const fresh = addWorkshopDrawing(null, '  ', E.cargoRackBlueprint())
    expect(fresh).toMatchObject({ ok: true, name: 'cargo rack' })
    for (const raw of ['{', '[]', '{"slots":"x"}']) expect(addWorkshopDrawing(raw, 'Rack', E.cargoRackBlueprint())).toEqual({ ok: false, reason: 'the Workshop file is unreadable' })
  })

  test('skips air-space-only drawings, grounds rotated cylinders accurately, and enforces Workshop 300-part cap', () => {
    const airOnly = E.addNode(E.emptyAssembly('Air'), E.partNode('z', E.airSpace({ volumeM3: 8, airChangesPerHour: 0.5 }), E.identityPose()))
    expect(workshopBlueprints(file([['Air', E.toDocument(airOnly)]]))).toEqual([])

    // A tire rotated 45° about its axle must sit flush on y = 0 (not float by sqrt(2) box-corner inflation).
    const tireSpec = E.tire({ outerDiameterM: 0.7, rimDiameterM: 0.25, widthM: 0.28 })
    const tilted = E.addNode(
      E.emptyAssembly('TiltedTire'),
      E.partNode('t', tireSpec, { position: [0, 0, 0], quaternion: E.quatFromAxisAngle([1, 0, 0], Math.PI / 4) }),
    )
    const bp = workshopBlueprints(file([['TiltedTire', E.toDocument(tilted)]]))[0]
    const compiled = E.compileAssembly(bp.make())
    expect(compiled.parts[0].pose.position[1]).toBeCloseTo(0.35, 6)
    expect(bounds(compiled).min[1]).toBeCloseTo(0, 6)

    // Saving a 301-part assembly back to Workshop must be rejected cleanly instead of creating an unopenable file.
    let huge = E.emptyAssembly('Huge')
    const boltTube = E.roundTube({ odMm: 20, wallMm: 2, lengthM: 0.2, material: 'al-6061-t6' })
    for (let i = 0; i < 301; i++) huge = E.addNode(huge, E.partNode(`p-${i}`, boltTube, { position: [i * 0.25, 0.05, 0], quaternion: [0, 0, 0, 1] }))
    const denied = addWorkshopDrawing(null, 'Huge', huge)
    expect(denied.ok).toBe(false)
  })
})
