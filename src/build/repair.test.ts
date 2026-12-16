import { describe, expect, test } from 'vitest'
import { addNode, type Assembly, emptyAssembly, type MaterialId, partNode, type PartSpec, roundTube, squareTube } from '../engineering'
import { attach, partKit, raycastBuild } from './attach'
import { createMachines, type Weather } from './machines'
import { fitPart, replacePart } from './repair'
import { blueprint, emptyField, fieldFromJSON, fieldToJSON, type FieldState, place, readBuild, remember, toWorld } from './state'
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
})
