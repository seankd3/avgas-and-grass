import { describe, expect, test } from 'vitest'
import {
  addNode, type Assembly, battery, connect, emptyAssembly, evaluateLoads, exposePort, hardpoint, type MaterialId, partNode,
  type PartSpec, roundTube, solarPanel, squareTube, subAssemblyNode, windsockMastBlueprint, woodStove,
} from '../engineering'
import { attach, partKit, raycastBuild } from './attach'
import { createMachines, type Weather } from './machines'
import { fitPart, replacePart } from './repair'
import { blueprint, compiledOf, emptyField, fieldFromJSON, fieldToJSON, type FieldState, place, readBuild, remember, toWorld } from './state'
import { addWorkshopDrawing, workshopBlueprints } from './workshop'

const down: [number, number, number] = [0, -1, 0]
// Snow load is stated outright: a runtime keeps the last snow load it was given.
const calm: Weather = { ambientTempC: -10, windSpeedMs: 0, sunIrradiance: 0, snowLoadPa: 0 }
// Heavy wet snow, 5 kPa (about 50 cm of it), on the rack's two solar panels.
const wet: Weather = { ...calm, snowLoadPa: 5000 }
const snowOnRack = (b: { id: string }) => (b.id === 'rack-1' ? wet : calm)
const everywhere = () => true
/** Step once per build, so each has had its structure checked. True when anything gave way. */
function settle(m: ReturnType<typeof createMachines>, weather: (b: { id: string }) => Weather, seconds = 1) {
  let broke = false
  for (let i = 0; i < m.builds().length; i++) broke = m.step(seconds, weather, everywhere) || broke
  return broke
}

/** A cargo rack carrying a battery, a switched work lamp and two solar panels, and a stove shelter beside it. */
function loadedRack(): FieldState {
  let field = place(emptyField(), 'rack', 'Cargo rack', blueprint('rack')!.make(), { x: 0, y: 0, z: 0, yaw: 0 }).field
  const fit = (kit: string, x: number, z: number) => {
    const b = field.builds[0]
    const a = attach(field, raycastBuild(b, toWorld(b.pose, [x, 0.8, z]), down, 2)!, partKit(kit)!)
    expect(a.attachment.ok).toBe(true)
    field = a.field
  }
  fit('battery', 0.58, 0)
  fit('lamp', -0.58, 0.15)
  fit('solar', 0.1, 0.3)
  fit('solar', -0.1, -0.3)
  return place(field, 'shelter', 'Wood-stove shelter', blueprint('shelter')!.make(), { x: 40, y: 0, z: 0, yaw: 0 }).field
}

const rail = (material: MaterialId, wallMm: number, o: { lengthM?: number; holes?: number } = {}) =>
  squareTube({ sideMm: 25.4, wallMm, lengthM: o.lengthM ?? 1.2, material, holeMm: 6.35, holes: o.holes ?? 4 })
const single = (name: string, spec: PartSpec): Assembly =>
  addNode(emptyAssembly(name), partNode('rail', spec, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }))
/** A drawing as the Workshop file holds and hands it to the field. */
function drawn(name: string, asm: Assembly) {
  const r = addWorkshopDrawing(null, name, asm)
  if (!r.ok) throw Error(r.reason)
  return workshopBlueprints(r.text)[0]
}

describe('structural damage stays until the part is replaced', () => {
  test('snow breaks both rack rails; the damage outlasts the thaw, a save and reload, and a snap edit', () => {
    const m = createMachines()
    let f = loadedRack()
    m.sync(f, snowOnRack)
    expect(settle(m, () => calm)).toBe(false)
    expect(m.read('rack-1', 'rail-right')!.failure).toBeUndefined()
    expect(m.remembered('rack-1')!.structural).toEqual({})

    // 5 kPa on the panels bends the 6061 rails past their ultimate strength.
    expect(settle(m, snowOnRack)).toBe(true)
    const bent = m.read('rack-1', 'rail-right')!
    expect(bent.safetyFactor).toBeLessThan(1)
    expect(bent.failure).toMatch(/6061-T6 aluminium broke in bending/)
    expect(Object.keys(m.remembered('rack-1')!.structural!).sort()).toEqual(['rail-left', 'rail-right'])
    // Nothing new gives way while the snow stays the same.
    expect(settle(m, snowOnRack)).toBe(false)

    // The snow slides off: the rails would carry what is left, but a broken rail stays broken.
    settle(m, () => calm)
    const thawed = m.read('rack-1', 'rail-right')!
    expect(thawed.safetyFactor).toBeGreaterThan(1)
    expect(thawed.failure).toBe(bent.failure)

    // Saved and loaded: the record holds the damage, and a fresh machine starts from it.
    f = remember(f, 'rack-1', m.remembered('rack-1')!)
    const back = fieldFromJSON(fieldToJSON(f))
    expect(back.builds[0].structural).toEqual(f.builds[0].structural)
    expect(back.builds[0].structural!['rail-right'].status).toBe('failed')
    const reloaded = createMachines()
    reloaded.sync(back, () => calm)
    settle(reloaded, () => calm)
    expect(reloaded.read('rack-1', 'rail-right')!.failure).toBe(bent.failure)
    expect(reloaded.read('rack-1', 'rail-left')!.failure).toMatch(/broke in bending/)

    // Another lamp snapped on: the rebuilt machine carries the damage over.
    const b = back.builds[0]
    const edited = attach(back, raycastBuild(b, toWorld(b.pose, [0.58, 0.8, -0.27]), down, 2)!, partKit('lamp')!)
    expect(edited.attachment.ok).toBe(true)
    reloaded.sync(edited.field, () => calm)
    settle(reloaded, () => calm)
    expect(Object.keys(reloaded.remembered('rack-1')!.structural!).sort()).toEqual(['rail-left', 'rail-right'])
    expect(reloaded.read('rack-1', 'rail-right')!.failure).toBe(bent.failure)
  })

  test('a save from before structural damage loads clean, and a malformed record is dropped', () => {
    const f = loadedRack()
    const old = JSON.parse(fieldToJSON(f))
    expect(old.builds[0].structural).toBeUndefined()
    const back = fieldFromJSON(JSON.stringify(old))
    expect(back.builds).toHaveLength(2)
    expect(back.builds[0].structural).toBeUndefined()
    const odd = readBuild({ ...old.builds[0], structural: { 'rail-left': { status: 'melted', cause: 'x' }, 'rail-right': 'bent', 'bar-front': { status: 'yielded', cause: 'bent' } } })!
    expect(odd.structural).toEqual({ 'bar-front': { status: 'yielded', cause: 'bent' } })
  })
})

describe('a damaged part takes a single replacement from a Workshop drawing', () => {
  test('a thicker 4130 rail fits where the broken one was, holds the same snow, and nothing else changes', () => {
    const m = createMachines()
    let f = loadedRack()
    // A lamp with a burned-out filament: another part's own fault, which the swap must leave alone.
    f = remember(f, 'rack-1', { electrical: { 'lamp-1': { open: true, cause: 'filament burned out' } } })
    m.sync(f, snowOnRack)
    m.stoke('shelter-2', 'stove', 6)
    m.toggle('rack-1', 'lamp-1-switch-1')
    settle(m, snowOnRack)
    settle(m, snowOnRack, 30)
    f = remember(remember(f, 'rack-1', m.remembered('rack-1')!), 'shelter-2', m.remembered('shelter-2')!)
    const rack = m.remembered('rack-1')!, shelter = m.remembered('shelter-2')!
    expect(rack.structural!['rail-right'].status).toBe('failed')
    expect(rack.switches['lamp-1-switch-1']).toBe(false)
    expect(rack.electrical!['lamp-1'].open).toBe(true)
    expect(rack.electrical!['battery-1'].ah).toBeGreaterThan(0)
    expect(shelter.stoves.stove.lit).toBe(true)

    const steel = drawn('4130 rail', single('4130 rail', rail('steel-4130', 2.1)))
    const fit = fitPart(f.builds[0], 'rail-right', steel.make())
    if (!fit.ok) throw Error(fit.reason)
    expect(fit.part.material).toBe('steel-4130')
    const beside = f.builds[1]
    f = replacePart(f, 'rack-1', 'rail-right', fit.assembly)
    // The record forgets the old rail and the joints it was bolted into, and nothing else.
    expect(f.builds[0].structural).toEqual({ 'rail-left': rack.structural!['rail-left'] })
    expect(f.builds[0].electrical).toEqual(rack.electrical)
    expect(f.builds[0].switches).toEqual(rack.switches)
    expect(f.builds[1]).toBe(beside)

    m.sync(f, snowOnRack)
    m.renew('rack-1', 'rail-right')
    const after = m.remembered('rack-1')!
    expect(after.structural).toEqual({ 'rail-left': rack.structural!['rail-left'] })
    expect(after.electrical).toEqual(rack.electrical)
    expect(after.switches).toEqual(rack.switches)
    expect(after.stoves).toEqual(rack.stoves)
    expect(m.remembered('shelter-2')).toEqual(shelter)
    expect(m.runtime('rack-1')!.compiled.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(m.runtime('rack-1')!.compiled.byPath.get('rail-right')!.spec.material).toBe('steel-4130')

    // Still under 5 kPa: the stronger rail carries it, and does not break again.
    expect(settle(m, snowOnRack)).toBe(false)
    const fixed = m.read('rack-1', 'rail-right')!
    expect(fixed.safetyFactor).toBeGreaterThanOrEqual(1)
    expect(fixed.failure).toBeUndefined()
    expect(m.read('rack-1', 'rail-left')!.failure).toMatch(/broke in bending/)
    expect(m.remembered('rack-1')!.structural).toEqual({ 'rail-left': rack.structural!['rail-left'] })
  })

  test('the rack drawn again with a heavier rail offers that rail by its path', () => {
    const f = loadedRack()
    const heavier = { ...blueprint('rack')!.make() }
    const nodes = heavier.nodes.map((n) => (n.id === 'rail-right' && n.kind === 'part' ? { ...n, part: rail('al-6061-t6', 3.2) } : n))
    const fit = fitPart(f.builds[0], 'rail-right', drawn('Heavy rack', { ...heavier, nodes }).make())
    if (!fit.ok) throw Error(fit.reason)
    expect(fit.part.params.wallMm).toBe(3.2)
    // Only the one rail is made or carried, not the whole drawing.
    expect(fit.alone.nodes).toHaveLength(1)
  })

  test('a drawing that will not bolt in is refused with a plain reason, and the build is untouched', () => {
    const f = loadedRack()
    const b = f.builds[0]
    const doc = b.document
    const text = fieldToJSON(f)
    const tube = single('round', roundTube({ odMm: 25.4, wallMm: 1.65, lengthM: 1.2, material: 'steel-4130' }))
    const refusals: [Assembly, RegExp][] = [
      [tube, /round-tube cannot stand in for a square-tube/],
      [single('short', rail('steel-4130', 2.1, { lengthM: 0.9 })), /not the size/],
      [single('three holes', rail('steel-4130', 2.1, { holes: 3 })), /hole-\d (is not where|faces)|no bolt-hole/],
      [blueprint('winch')!.make(), /single part, or keep the name/],
      [{ name: 'broken', nodes: [partNode('a', rail('steel-4130', 2.1), { position: [0, 0, 0], quaternion: [0, 0, 0, 1] })], ports: [], connections: [{ id: 'x', a: { node: 'a', port: 'nope' }, b: { node: 'a', port: 'top' }, behavior: 'fixed' }] }, /does not compile/],
      [emptyAssembly('nothing'), /single part/],
    ]
    for (const [drawing, why] of refusals) {
      const fit = fitPart(b, 'rail-right', drawing)
      expect(fit.ok).toBe(false)
      expect(fit.ok ? '' : fit.reason).toMatch(why)
    }
    expect(fitPart(b, 'no-such-part', single('r', rail('steel-4130', 2.1)))).toEqual({ ok: false, reason: 'nothing to replace there' })
    expect(b.document).toBe(doc)
    expect(fieldToJSON(f)).toBe(text)
  })

  test('enforces exposed ports in nested assemblies and full 2 mm diameter/width tolerances', () => {
    // 1. Nested sub-assembly exposing rail-right.hole-4 must refuse a 2-hole rail that would fail deserialization.
    let sub = addNode(emptyAssembly('sub'), partNode('rail-right', rail('al-6061-t6', 1.5, { holes: 4 }), { position: [0, 0.5, 0], quaternion: [0, 0, 0, 1] }))
    sub = exposePort(sub, 'ext-4', 'rail-right', 'hole-4')
    const nested = addNode(emptyAssembly('nested'), subAssemblyNode('mod', sub, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }))
    const nf = place(emptyField(), 'nested', 'Nested', nested, { x: 0, y: 0, z: 0, yaw: 0 }).field
    const twoHole = single('two-hole', rail('steel-4130', 2.1, { holes: 2 }))
    const badExposed = fitPart(nf.builds[0], 'mod/rail-right', twoHole)
    expect(badExposed.ok).toBe(false)

    // 2. Cylinder compares outside diameter (50.8 -> 54.7 mm OD is +3.9 mm -> refused; 50.8 -> 52.8 mm -> accepted).
    const mastField = place(emptyField(), 'windsock', 'Windsock mast', windsockMastBlueprint(), { x: 0, y: 0, z: 0, yaw: 0 }).field
    const mast = mastField.builds[0]
    const mastPart = compiledOf(mast).parts.find((p) => p.spec.shape.kind === 'cylinder' && p.spec.type === 'round-tube')!
    const mastLen = mastPart.spec.shape.kind === 'cylinder' ? mastPart.spec.shape.length : 4
    const mastOdMm = mastPart.spec.shape.kind === 'cylinder' ? mastPart.spec.shape.radius * 2000 : 50.8
    const wideMast = single('wide-mast', roundTube({ odMm: mastOdMm + 3.9, wallMm: 2.1, lengthM: mastLen, material: 'steel-4130' }))
    expect(fitPart(mast, mastPart.path, wideMast).ok).toBe(false)
    const okMast = single('ok-mast', roundTube({ odMm: mastOdMm + 2.0, wallMm: 2.1, lengthM: mastLen, material: 'steel-4130' }))
    expect(fitPart(mast, mastPart.path, okMast).ok).toBe(true)

    // 3. Exact +2 mm square tube (25.4 -> 27.4 mm, IEEE-754 0.0020000000000000018) is accepted.
    const f = loadedRack()
    const rail274 = single('27.4', squareTube({ sideMm: 27.4, wallMm: 2.1, lengthM: 1.2, material: 'steel-4130', holeMm: 6.35, holes: 4 }))
    expect(fitPart(f.builds[0], 'rail-right', rail274).ok).toBe(true)
  })

  test('records genuine bending failure on a hinged mechanism member and preserves same-build stove state on swap', () => {
    // 1. Hinged 17 mm aluminium beam carrying a solar panel breaks in bending at 25 m/s wind even though it is also a mechanism.
    const anchor = hardpoint({ widthMm: 50, thicknessMm: 6, holeMm: 6.35, material: 'steel-4130' })
    const arm = squareTube({ sideMm: 17, wallMm: 1.0, lengthM: 1.2, material: 'al-6061-t6', holeMm: 6.35, holes: 2 })
    const panel = solarPanel({ watts: 100, nominalV: 12 })
    let hinged = emptyAssembly('hinged-panel')
    hinged = addNode(hinged, partNode('anchor', anchor, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }))
    hinged = addNode(hinged, partNode('arm', arm, { position: [0, 0.02, 0.55], quaternion: [0, -Math.SQRT1_2, 0, Math.SQRT1_2] }))
    hinged = addNode(hinged, partNode('panel', panel, { position: [0, 0.05, 1.1], quaternion: [0, 0, 0, 1] }))
    hinged = connect(hinged, { id: 'hinge-1', a: { node: 'anchor', port: 'hole' }, b: { node: 'arm', port: 'hole-1' }, behavior: 'hinge' })
    hinged = connect(hinged, { id: 'mount-1', a: { node: 'arm', port: 'hole-2' }, b: { node: 'panel', port: 'mount' }, behavior: 'fixed' })
    const hf = place(emptyField(), 'hinged', 'Hinged panel', hinged, { x: 0, y: 0, z: 0, yaw: 0 }).field
    const hm = createMachines()
    const stormy: Weather = { ...calm, windSpeedMs: 25, snowLoadPa: 5000 }
    hm.sync(hf, () => stormy)
    expect(evaluateLoads(hm.runtime('hinged-1')!.compiled, { windSpeedMs: 25, snowLoadPa: 5000, tempC: -10 }).mechanisms).toContain('arm')
    expect(settle(hm, () => stormy)).toBe(true)
    expect(hm.remembered('hinged-1')!.structural!.arm?.status).toBe('failed')
    // Persists after load drops back to calm.
    settle(hm, () => calm)
    expect(hm.read('hinged-1', 'arm')!.damaged).toBe(true)
    expect(hm.read('hinged-1', 'arm')!.failure).toMatch(/bending/)

    // 2. Same-runtime stove carry-over when swapping another part in the same build.
    let combo = emptyAssembly('stove-and-rail')
    combo = addNode(combo, partNode('stove', woodStove(), { position: [0, 0.4, 0], quaternion: [0, 0, 0, 1] }))
    combo = addNode(combo, partNode('rail', rail('al-6061-t6', 1.5), { position: [1.2, 0.5, 0], quaternion: [0, 0, 0, 1] }))
    let cf = place(emptyField(), 'combo', 'Stove & rail', combo, { x: 0, y: 0, z: 0, yaw: 0 }).field
    const cm = createMachines()
    cm.sync(cf, () => calm)
    cm.stoke('combo-1', 'stove', 8)
    settle(cm, () => calm, 5)
    const beforeStove = cm.remembered('combo-1')!.stoves.stove
    expect(beforeStove.lit).toBe(true)
    expect(beforeStove.fuelKg).toBeGreaterThan(7)
    cf = remember(cf, 'combo-1', cm.remembered('combo-1')!)
    const fit = fitPart(cf.builds[0], 'rail', single('steel-rail', rail('steel-4130', 2.1)))
    if (!fit.ok) throw Error(fit.reason)
    cf = replacePart(cf, 'combo-1', 'rail', fit.assembly)
    cm.sync(cf, () => calm)
    cm.renew('combo-1', 'rail')
    expect(cm.remembered('combo-1')!.stoves.stove).toEqual(beforeStove)

    // 3. Standalone unanchored battery has diagnostic failure string but damaged === false.
    const lone = addNode(emptyAssembly('lone-batt'), partNode('batt', battery({ capacityAh: 50, nominalV: 12 }), { position: [0, 0.15, 0], quaternion: [0, 0, 0, 1] }))
    const bf = place(emptyField(), 'lone', 'Lone battery', lone, { x: 0, y: 0, z: 0, yaw: 0 }).field
    const bm = createMachines()
    bm.sync(bf, () => calm)
    settle(bm, () => calm)
    const read = bm.read('lone-1', 'batt')!
    expect(read.damaged).toBe(false)
  })
})
