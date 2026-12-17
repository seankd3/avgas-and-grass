import { expect, it } from 'vitest'
import { Career, freshState } from '../career/model'
import { migrate } from '../career/save'
import { flat, places } from '../career/test/fixtures'
import * as E from '../engineering'
import { fixture, toolId, type Tool } from './equipment'
import { type Outfit, issue, packed, parcels, packTool } from './outfit'
import { createPlant } from './plant'
import { mains, stage, type Lead } from './power'
import { emptyField, place, type FieldState } from './state'

const at = { x: 310, z: 0 },
  home = { x: 0, z: 0 }
const plate = E.sheetPlate({ material: 'al-6061-t6', widthM: 0.15, heightM: 0.1, thicknessMm: 4 })
const weld = {
  id: 'workshop:Frame',
  name: 'Frame',
  make: () =>
    E.blueprint('frame').part('a', plate).part('b', plate, [0, 0.004, 0]).join('a.top', 'b.bottom', 'fixed')
      .assembly,
}
const shaft = {
  id: 'workshop:Shaft',
  name: 'Shaft',
  make: () => E.blueprint('shaft').part('a', E.shaft({ diameterMm: 20, lengthM: 0.35 })).assembly,
}
function rig(list: Tool[]) {
  let m = new Career(places, freshState(32), { altitude: flat })
  const out: Outfit = { model: () => m, plane: () => home, held: () => undefined, home }
  issue(out, home, at, 'stock')
  let field: FieldState = emptyField()
  for (const [i, t] of list.entries())
    field = place(field, toolId(t), t, fixture(t), { ...at, x: at.x + i * 1.8, y: 0, yaw: 0 }).field
  m.state.builds = [...field.builds]
  let p = createPlant(out)
  p.sync(m.state.builds)
  const ids = field.builds.map((b) => b.id)
  const unit = (i: number) => p.devices.get(ids[i])!
  const connect = (i: number, kind: Lead = 'heavy', bench = 0) =>
    p.command(at, ids[i], { bench: ids[bench], kind })
  function run(seconds: number) {
    for (let n = 0; n < Math.round(seconds * 20); n++)
      p.update(
        0.05,
        () => 10,
        () => {},
      )
  }
  return {
    ids,
    run,
    connect,
    unit,
    out,
    get p() {
      return p
    },
    read: (i: number) => p.readings.get(ids[i])!,
    save() {
      m = new Career(places, migrate(JSON.parse(JSON.stringify(m.state)), 32), { altitude: flat })
      p = createPlant(out)
      p.sync(m.state.builds)
    },
    toggle: (i: number) => p.command(at, ids[i], 'operate'),
    kits: () => parcels(out).filter((c) => packed(c)),
  }
}
it('solves line losses and current sharing, trips one source, then resumes with a second inverter', () => {
  const r = rig(['bench', 'welder', 'generator', 'generator'])
  r.connect(1)
  r.connect(2)
  r.toggle(2)
  expect(r.p.start(at, r.ids[0], weld)).toMatch(/Queued/)
  r.run(1)
  expect(r.unit(0).drive.batch!.done).toBe(0)
  r.run(0.5)
  expect(r.read(1).volts).toBeLessThan(r.read(0).volts)
  expect(r.read(2).volts).toBeGreaterThan(r.read(0).volts)
  expect(r.read(2).watts).toBeCloseTo(r.read(1).watts + r.read(2).loss + r.read(1).loss, 6)
  r.run(2)
  expect(r.unit(2).drive.trip).toBe('Overload')
  expect(r.read(1).volts).toBe(0)
  const partial = r.unit(0).drive.batch!.done
  expect(partial).toBeGreaterThan(0)
  r.run(1)
  expect(r.unit(0).drive.batch!.done).toBe(partial)
  r.save()
  expect(r.unit(2).drive.trip).toBe('Overload')
  expect(r.unit(0).drive.batch!.done).toBe(partial)
  r.toggle(2)
  r.toggle(2)
  r.connect(3)
  r.toggle(3)
  r.run(1.5)
  expect(r.read(2).amps).toBeGreaterThan(8)
  expect(r.read(3).amps).toBeCloseTo(r.read(2).amps, 6)
  expect(r.read(3).amps + r.read(2).amps).toBeCloseTo(r.read(1).amps, 6)
  r.run(6)
  expect(r.kits()).toHaveLength(1)
  expect(r.unit(0).drive.batch).toBeUndefined()
  r.save()
  r.run(1)
  expect(r.kits()).toHaveLength(1)
})
it('limits the branch independently of supply, then allows a heavier lead to finish', () => {
  const r = rig(['bench', 'welder', 'generator', 'generator'])
  r.connect(1, 'light')
  r.connect(2)
  r.connect(3)
  r.toggle(2)
  r.toggle(3)
  r.p.start(at, r.ids[0], weld)
  r.run(4)
  expect(r.unit(1).drive.trip).toBe('Overload')
  expect(r.unit(2).drive.trip).toBeUndefined()
  expect(r.kits()).toHaveLength(0)
  r.p.command(at, r.ids[1], 'unplug')
  r.connect(1)
  r.toggle(1)
  r.run(5)
  expect(r.kits()).toHaveLength(1)
})
it('keeps buses isolated, coasts on disconnect and remembers fuel through a pack and reload', () => {
  const r = rig(['bench', 'lathe', 'generator', 'bench'])
  r.connect(1)
  r.connect(2, 'heavy', 3)
  r.toggle(2)
  r.run(2)
  expect(r.p.start(at, r.ids[0], shaft)).toMatch(/generator/)
  expect(r.read(0).volts).toBe(0)
  expect(r.read(3).volts).toBe(120)
  r.connect(2)
  expect(r.p.start(at, r.ids[0], shaft)).toMatch(/Queued/)
  r.run(1)
  expect(r.unit(1).drive.rpm).toBeGreaterThan(600)
  const before = r.unit(0).drive.batch!.done
  r.p.command(at, r.ids[1], 'unplug')
  r.run(1)
  expect(r.unit(1).drive.rpm).toBe(0)
  expect(r.unit(0).drive.batch!.done).toBe(before)
  r.connect(1)
  r.unit(2).drive.fuelL = 0.000001
  r.run(0.1)
  expect(r.unit(2).drive.on).toBe(false)
  expect(r.unit(2).drive.fuelL).toBe(0)
  expect(r.read(1).volts).toBe(0)
  expect(r.toggle(2)).toMatch(/empty/)
  // Out in the field the tank only fills from a can poured by hand.
  expect(r.p.command(at, r.ids[2], 'refuel')).toMatch(/fuel can/)
  r.unit(2).drive.fuelL = 1.5
  const c = packTool(r.out.model(), 'generator', at, r.unit(2).drive)
  expect(c.spec.kg).toBeCloseTo(27 - 0.5 * 0.72)
  r.save()
  expect(r.out.model().state.cargo[c.spec.id].drive).toMatchObject({ on: false, fuelL: 1.5, rpm: 0 })
  expect(r.out.model().state.cargo[c.spec.id].drive?.lead).toBeUndefined()
})
it('runs the same stages on permanent hangar mains and resumes after reload', () => {
  const r = rig([])
  issue(r.out, home, home, 'stock')
  expect(r.p.start(home, mains, shaft)).toMatch(/Queued/)
  r.run(1)
  const b = r.p.devices.get(mains)!.drive.batch!
  expect(stage(b).tool).toBe('lathe')
  expect(b.done).toBeGreaterThan(0)
  r.save()
  expect(r.p.devices.get(mains)!.drive.batch!.done).toBeCloseTo(b.done, 5)
  r.run(8)
  expect(r.kits()).toHaveLength(1)
})
it('uses real ram work and requires individual pump strokes without electrical power', () => {
  const r = rig(['bench', 'hoist', 'press'])
  issue(r.out, home, at, 'stock')
  const lift = {
    ...shaft,
    make: () =>
      E.blueprint('heavy').part(
        'p',
        E.sheetPlate({ material: 'steel-4130', widthM: 0.7, heightM: 0.7, thicknessMm: 8 }),
      ).assembly,
  }
  r.connect(1)
  expect(r.p.start(at, r.ids[0], lift)).toMatch(/Queued/)
  r.run(5)
  expect(r.kits()).toHaveLength(0)
  expect(r.toggle(2)).toMatch(/No workpiece/)
  expect(r.toggle(1)).toMatch(/kN/)
  expect(r.unit(0).drive.batch!.done).toBeCloseTo(20.4)
  r.toggle(1)
  r.run(0.1)
  expect(r.kits()).toHaveLength(1)
})

it('honours physical sockets and cord length, and meters simultaneous branches separately', () => {
  const r = rig(['bench', 'generator', 'generator', 'generator', 'drill', 'lathe'])
  r.connect(1)
  r.connect(2)
  expect(r.connect(3)).toMatch(/inlets occupied/)
  expect(r.connect(4)).toMatch(/Out of reach/)
  expect(r.connect(4, 'light')).toMatch(/Connected/)
  r.connect(5, 'light')
  r.toggle(1)
  r.toggle(4)
  r.toggle(5)
  r.run(4)
  expect(r.read(4).amps).toBeGreaterThan(0)
  expect(r.read(5).amps).toBeGreaterThan(0)
  expect(r.read(1).amps).toBeCloseTo(r.read(4).amps + r.read(5).amps, 6)
  expect(r.read(1).amps).toBeCloseTo(r.read(0).amps, 6)
  expect(r.read(2)).toBeDefined()
  expect(r.read(2).amps).toBe(0)
  r.p.command(at, r.ids[1], 'unplug')
  expect(r.connect(3)).toMatch(/Connected/)
})

it('upgrades legacy fixtures and discards bad work orders and dangling leads on restore', () => {
  const r = rig(['bench', 'generator', 'drill'])
  const [bench, generator, drill] = r.out.model().state.builds!
  Object.assign(bench.drive!, { batch: { name: 'Stale', document: {}, stage: 0, done: 1 } })
  Reflect.deleteProperty(generator, 'drive')
  Object.assign(drill.drive!, { lead: { panel: 'outfit:bench-99', kind: 'heavy' }, on: true })
  r.save()
  expect(r.unit(0).drive.batch).toBeUndefined()
  expect(r.unit(1).drive.fuelL).toBe(2)
  expect(r.unit(2).drive.lead).toBeUndefined()
  expect(r.unit(2).drive.on).toBe(false)
})

it('keeps a single workpiece through a feed hold, a tool change and a second machining stage', () => {
  const r = rig(['bench', 'lathe', 'lathe', 'welder', 'generator', 'generator'])
  for (let i = 1; i <= 5; i++) r.connect(i, i < 3 ? 'heavy' : 'light')
  r.toggle(4)
  r.toggle(5)
  const drawing = {
    ...shaft,
    make: () =>
      E.blueprint('Axle and frame')
        .part('shaft', E.shaft({ diameterMm: 20, lengthM: 0.35 }))
        .part('a', plate, [1, 0, 0])
        .part('b', plate, [1, 0.004, 0])
        .join('a.top', 'b.bottom', 'fixed').assembly,
  }
  expect(r.p.start(at, r.ids[0], drawing)).toMatch(/Queued/)
  r.run(3)
  const batch = r.unit(0).drive.batch!
  expect(r.p.workpiece(r.unit(1))).toBe(batch)
  expect(r.p.workpiece(r.unit(2))).toBeUndefined()
  expect(r.read(2).amps).toBe(0)
  const partial = batch.done
  expect(partial).toBeGreaterThan(0)
  r.toggle(1)
  r.run(3)
  expect(batch.done).toBe(partial)
  r.p.command(at, r.ids[1], 'unplug')
  expect(r.p.workpiece(r.unit(2))).toBe(batch)
  r.toggle(2)
  r.run(10)
  expect(stage(batch).tool).toBe('welder')
  expect(r.unit(3).drive.trip).toBe('Overload')
  expect(r.kits()).toHaveLength(0)
  // The welder is near enough to switch to its short lead.
  r.connect(3, 'heavy')
  r.toggle(3)
  r.run(8)
  expect(r.kits()).toHaveLength(1)
})

it('charges the Spruce Creek base fuel price when refuelling a generator in the hangar', () => {
  const r = rig([])
  const gen = place(emptyField(), toolId('generator'), 'generator', fixture('generator'), { ...home, y: 0, yaw: 0 })
  r.out.model().state.builds = [...gen.field.builds]
  r.p.sync(r.out.model().state.builds)
  r.p.devices.get(gen.build.id)!.drive.fuelL = 1
  const before = r.out.model().money
  const rate = r.out.model().fuelPrice(r.out.model().base.id)!
  expect(r.p.command(home, gen.build.id, 'refuel')).toMatch(/4\.00 L/)
  expect(before - r.out.model().money).toBeCloseTo(Math.round(3 * rate * 100) / 100, 2)
})

it('sells hangar fuel only inside the hangar, standing at the tank', () => {
  const r = rig([])
  // The runway, 40 m from the bay: close enough for the old 65 m aura, but outside the hangar.
  const runway = { x: home.x + 40, z: home.z }
  const gen = place(emptyField(), toolId('generator'), 'generator', fixture('generator'), { ...runway, y: 0, yaw: 0 })
  r.out.model().state.builds = [...gen.field.builds]
  r.p.sync(r.out.model().state.builds)
  r.p.devices.get(gen.build.id)!.drive.fuelL = 1
  const before = r.out.model().money
  expect(r.p.command(runway, gen.build.id, 'refuel')).toMatch(/fuel can/)
  expect(r.out.model().money).toBe(before)
  // Fixed hangar machines are worked only from the hangar floor, not from the runway.
  expect(r.p.local(runway).some((s) => s.fixed)).toBe(false)
  expect(r.p.local(home).some((s) => s.fixed)).toBe(true)
  // The fixed hangar generator is registered, persists its tank on reload, and stays off hangar mains.
  const hgen = r.p.devices.get('hangar:generator')!
  expect(hgen).toBeDefined()
  expect(hgen.fixed).toBe(true)
  expect(hgen.drive.lead).toBeUndefined()
  expect(r.p.panels.get('hangar:bench')!.includes(hgen)).toBe(false)
  hgen.drive.fuelL = 3.75
  expect(r.p.command(home, hgen.id, 'operate')).toMatch(/Started/)
  expect(hgen.drive.on).toBe(true)
  expect(r.p.command(home, hgen.id, 'operate')).toMatch(/Stopped/)
  r.save()
  expect(r.p.devices.get('hangar:generator')!.drive.fuelL).toBeCloseTo(3.75, 6)
})

it('mounts one constant welding arc PointLight at startup and lights it only during an active weld', async () => {
  const T = await import('three')
  const { shopEffects } = await import('./shopEffects')
  const r = rig(['bench', 'generator', 'generator', 'welder'])
  const scene = new T.Scene()
  let lightsAtMount = 0
  scene.addEventListener('childadded', (e) => {
    ;(e as unknown as { child: InstanceType<typeof T.Object3D> }).child.traverse((o) => {
      if (o instanceof T.PointLight) lightsAtMount++
    })
  })
  const fx = shopEffects(scene, r.p, () => 0)
  expect(lightsAtMount).toBe(1)
  const lights = () => {
    const out: InstanceType<typeof T.PointLight>[] = []
    scene.traverse((o) => {
      if (o instanceof T.PointLight) out.push(o)
    })
    return out
  }
  expect(lights()).toHaveLength(1)
  expect(lights()[0].intensity).toBe(0)

  // Connect generators + welder and start a weld so the arc strikes.
  for (const i of [1, 2, 3]) r.connect(i, 'heavy')
  r.toggle(1)
  r.toggle(2)
  r.run(2)
  r.p.start(at, r.unit(0).id, weld)
  r.run(1)
  fx.sync()
  fx.update(0.05, new T.Vector3(at.x, 1.5, at.z))
  // Still exactly one PointLight (never dynamically added/removed), now illuminated during welding.
  expect(lights()).toHaveLength(1)
  expect(lights()[0].visible).toBe(true)
  expect(lights()[0].intensity).toBeGreaterThan(0)

  // Finish the weld: intensity returns to 0 while the light stays mounted and visible.
  r.run(15)
  fx.update(0.05, new T.Vector3(at.x, 1.5, at.z))
  expect(lights()).toHaveLength(1)
  expect(lights()[0].visible).toBe(true)
  expect(lights()[0].intensity).toBe(0)
  fx.dispose()
})
