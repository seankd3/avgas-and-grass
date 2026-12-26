import { expect, it } from 'vitest'
import { aboard, changed } from '../aboard'
import { cargoJolt } from '../loadsheet'
import { freight } from '../freight'
import { departureStrip, planeSample } from '../index'
import { Career, freshState } from '../model'
import { loadRows } from '../paper'
import { migrate } from '../save'
import { flat, places } from './fixtures'

function setup() {
  const c = new Career(places, freshState(7), { altitude: flat, story: false })
  c.advance(1)
  const job = c.state.board.find(j => j.circuit)!
  expect(c.accept(job.id)).toBe(true)
  return { c, job, port: freight(() => c, () => {}) }
}
function restore(c: Career) {
  return new Career(places, migrate(JSON.parse(JSON.stringify(c.state)), 7), { altitude: flat, story: false })
}

it('slides loose cargo once, re-centres it under straps and treats older loads as secured', () => {
  const { c, job, port } = setup()
  const id = job.cargo[1].id
  expect(port.stations(id)).toEqual(['rear', 'baggage'])
  expect(port.load(id, 'rear')).toBe(true)
  expect(port.load(id, 'baggage')).toBe(true)
  const before = c.sheet()
  expect(before.stationKg.baggage).toBe(42)
  expect(c.straps('shift')).toBe(true)
  expect(c.sheet().cg).toBeGreaterThan(before.cg)
  expect(changed(aboard(before, [50, 50]), aboard(c.sheet(), [50, 50]))).toBe(true)
  expect(restore(c).sheet().cg).toBe(c.sheet().cg)
  expect(c.straps('shift')).toBe(false)
  expect(port.secure()).toBe(true)
  expect(c.sheet().cg).toBe(before.cg)
  expect(c.straps('shift')).toBe(false)
  delete c.state.cargo[id].secured
  expect(restore(c).straps('shift')).toBe(false)
})

it('keeps major work at the home shop and bills field supplies and shop time separately', () => {
  const { c } = setup()
  const damage = c.state.plane.damage.parts
  damage.tankLeft = damage.frame = 0.6
  const park = (at: typeof places[number], windSpeed = 0) => c.observe({
    ...at, mode: 'walk', ground: true, speed: windSpeed, groundSpeed: 0, throttle: 0, agl: 0, crash: '', touchdown: 0,
  }, 0)
  park(places[1])
  const money = c.money, time = c.state.minutes
  expect(c.repair('damage')).toBe(false)
  expect(c.repair('overhaul')).toBe(false)
  expect(c.money).toBe(money)
  expect(c.fieldRepair('seal')).toBe(true)
  expect(c.state.plane.damage.parts).toMatchObject({ tankLeft: 0.1, frame: 0.6 })
  expect(c.money).toBe(money - 12)
  expect(c.state.minutes).toBe(time + 30)
  // Headwind airspeed (3 m/s) while parked (groundSpeed 0) must still allow home shop repairs.
  park(places[0], 3)
  expect(c.repair('damage')).toBe(true)
  expect(c.state.plane.damage.parts.frame).toBe(0)
  expect(c.money).toBeLessThan(money - 12)
  expect(c.state.minutes).toBeGreaterThan(time + 30)
})

it('delivers in order, spawns one backhaul, pays once at home and posts again next Monday', () => {
  const { c, job, port } = setup()
  const [home, first, second] = places
  const [crate, food] = job.cargo
  expect(port.list().map(l => l.to)).toEqual([first.name, second.name])
  expect(port.load(crate.id, 'rear')).toBe(true)
  expect(port.load(food.id, 'baggage')).toBe(true)
  c.unload(food.id, first.x, first.z)
  expect(c.state.cargo[food.id].at).toBe('ground')
  c.load(food.id, 'baggage')
  c.unload(crate.id, first.x, first.z)
  const next = restore(c)
  expect(next.leg()).toEqual(second)
  expect(next.activeJob(job.id)?.job.from).toBe(first.id)
  expect(next.sheet().payloadKg).toBe(food.kg)
  next.unload(food.id, second.x, second.z)
  const back = restore(next)
  const pickup = back.cargoOf(job.id).filter(i => i.at === 'pad')
  expect(pickup).toHaveLength(1)
  expect(pickup[0].x).toBeCloseTo(back.pad(second, 2).x)
  expect(back.state.history).toHaveLength(0)
  back.load(pickup[0].spec.id)
  expect(back.leg()).toEqual(home)
  back.unload(pickup[0].spec.id, home.x, home.z)
  expect(back.activeJob(job.id)).toBeUndefined()
  expect(back.state.history.filter(h => h.job === job.id)).toMatchObject([{ pay: job.pay }])
  back.advance(7 * 1440)
  expect(back.state.board.filter(j => j.circuit)).toHaveLength(1)
  expect(back.state.board.find(j => j.circuit)?.id).not.toBe(job.id)
})

it('distinguishes taxi and cruise from a steep climb, braking or a vertical jolt', () => {
  expect(cargoJolt(2, 0.2, 6, 0)).toBe(false)
  expect(cargoJolt(40, 0.1, 1, -1)).toBe(false)
  expect(cargoJolt(26, 0.4, 0, 0)).toBe(true)
  expect(cargoJolt(14, 0, 5, 0)).toBe(true)
  expect(cargoJolt(40, 0, 0, -9)).toBe(true)
})

it('writes the live aircraft figures and strip margin on the paper sheet', () => {
  const { c, job, port } = setup()
  port.load(job.cargo[1].id, 'baggage')
  const live = {
    grossKg: 750, arm: 21, forward: 13, aft: 20, baggageKg: 6,
    roll: { roll: 112, length: 140, surface: 'tundra' as const, wet: true, snowy: false },
  }
  const rows = loadRows(c.sheet(), 70, live)
  expect(rows[0]).toEqual([expect.stringContaining('LOOSE'), true])
  expect(rows[1]).toEqual([expect.stringMatching(/750 .*21.0" AFT/), true])
  expect(rows[2]).toEqual([expect.stringContaining('Bags 48'), true])
  expect(rows[3][0]).toContain('wet tundra')
  expect(rows[4]).toEqual(['Est. roll 112 / 140 m', true])
  port.secure()
  expect(loadRows(c.sheet(), 70, live)[0]).toEqual([expect.stringContaining('SECURED'), false])
})

it('points GPS at staged circuit freight where it sits and enforces leg-1 pickup before leg 2', () => {
  const { c, job, port } = setup()
  const [home, first, second] = places
  const [crate, food] = job.cargo
  // Loading only second-leg food while first-leg crate is still at home must not send GPS to stop 2.
  expect(port.load(food.id, 'baggage')).toBe(true)
  expect(c.leg(first.x, first.z)).toEqual(home)
  expect(c.leg(home.x, home.z)).toBeUndefined()
  // Now load crate too, fly to Otter Bar, and unload food BEFORE delivering crate.
  expect(port.load(crate.id, 'rear')).toBe(true)
  expect(c.leg(home.x, home.z)).toEqual(first)
  c.unload(food.id, first.x, first.z)
  c.unload(crate.id, first.x, first.z)
  // From elsewhere (e.g. airborne or at home), GPS must direct back to Otter Bar where food sits.
  expect(c.leg(home.x, home.z)).toEqual(first)
  expect(c.activeJob(job.id)?.job.from).toBe(first.id)
  expect(c.activeJob(job.id)?.job.to).toBe(second.id)
  // Reloading food at Otter Bar switches GPS immediately to the second destination.
  expect(c.load(food.id, 'baggage')).toBe(true)
  expect(c.leg(first.x, first.z)).toEqual(second)
})

it('suppresses runway takeoff estimates when off-strip, on the exact boundary edge or on water', () => {
  const spruce = places[0]
  const dry = () => 12
  const sea = () => 0
  // Inside Spruce Creek runway rectangle -> returns Spruce Creek.
  expect(departureStrip(places, { x: spruce.x, z: spruce.z, ground: true }, dry)).toEqual(spruce)
  // Exact boundary edge (width/2) matches land.ts runway() strict '<' exclusion -> undefined.
  expect(departureStrip(places, { x: spruce.x + spruce.width / 2, z: spruce.z, ground: true }, dry)).toBeUndefined()
  // 48 m beyond Spruce Creek's runway edge -> off-strip, no runway estimate.
  expect(departureStrip(places, { x: spruce.x + spruce.width / 2 + 48, z: spruce.z, ground: true }, dry)).toBeUndefined()
  // Submerged wheels or water altitude -> suppressed even inside bounds.
  expect(departureStrip(places, { x: spruce.x, z: spruce.z, ground: true, wheelContacts: [{ water: 0.2 }] }, dry)).toBeUndefined()
  expect(departureStrip(places, { x: spruce.x, z: spruce.z, ground: true }, sea)).toBeUndefined()
})

it('reads prototype groundSpeed getter from Plane into career observe() in headwind', async () => {
  const { Plane } = await import('../../flight')
  const { c } = setup()
  const p = new Plane()
  p.place(places[0].x, places[0].z, places[0].heading)
  p.speed = 3 // 3 m/s headwind airspeed while parked (vx=vz=0 => prototype getter groundSpeed===0)
  expect(p.groundSpeed).toBe(0)
  const sample = planeSample({ mode: 'walk', plane: p })
  expect(sample.groundSpeed).toBe(0)
  c.state.plane.damage.parts.frame = 0.6
  c.observe(sample, 0)
  expect(c.repair('damage')).toBe(true)
})

it('shows seated passengers in the rear cabin when aboard and hides them on the ground', async () => {
  const T = await import('three')
  const { builtinCargo } = await import('../props')
  const { createPeople } = await import('../people')
  const scene = new T.Scene()
  const aircraft = new T.Group()
  const people = createPeople(scene, () => ({ height: flat, depth: () => 0, clear: () => true }))
  const port = builtinCargo(people)
  port.attachAircraft?.(aircraft)
  const cargo = {
    spec: { id: 'pax-1', job: 'j1', label: 'Ada', name: 'Ada', kind: 'passenger' as const, passenger: true, kg: 72, m3: 0.25 },
    at: 'pad' as const,
    x: 4,
    z: 6,
  }
  port.spawn(cargo, 'Otter Bar', 1)
  people.ready()
  const body = people.get('pax-1')!.body!.mesh
  const cabin = aircraft.getObjectByName('career-passengers')!
  expect(body.parent).toBe(scene)
  expect(port.targets()).toHaveLength(1)

  port.move({ ...cargo, at: 'aboard' })
  expect(body.parent).toBe(cabin)
  expect(port.targets()).toHaveLength(0)

  port.move({ ...cargo, at: 'ground', x: 10, z: 12 })
  expect(body.parent).toBe(scene)
  expect(people.get('pax-1')!.walk).toMatchObject({ x: 10, z: 12 })
  port.dispose()
  people.dispose()
})

it('refuses passenger boarding through a closed cabin door and allows it once opened', async () => {
  const T = await import('three')
  const { createCareer } = await import('../index')
  const prevDoc = (globalThis as any).document
  const prevAdd = (globalThis as any).addEventListener
  const prevRem = (globalThis as any).removeEventListener
  const ctx = new Proxy({}, { get: () => () => ({ addColorStop() {} }) })
  ;(globalThis as any).document = { createElement: () => ({ width: 256, height: 128, getContext: () => ctx }) }
  ;(globalThis as any).addEventListener = () => {}
  ;(globalThis as any).removeEventListener = () => {}
  try {
    const scene = new T.Scene()
    const aircraft = new T.Group()
    let open = false
    const api = createCareer(scene, {
      strips: places.map((p) => ({ ...p, cos: 1, sin: 0 })),
      altitude: flat,
      doorOpen: () => open,
      legs: false,
    })
    api.attachCockpit(aircraft)
    const m = api.model()
    const id = 'pax-door-test'
    m.state.cargo[id] = {
      spec: { id, job: 'j1', label: 'Ada', name: 'Ada', kind: 'passenger', passenger: true, kg: 72, m3: 0.25 },
      at: 'following',
      x: places[0].x + 1,
      z: places[0].z + 1,
    }
    const cam = new T.PerspectiveCamera(70, 1, 0.1, 100)
    // Door box is at (0.55, 0.55, 0.15) on aircraft at origin (world = aircraft local).
    aircraft.position.set(places[0].x, places[0].y, places[0].z)
    aircraft.updateMatrixWorld(true)
    const doorPos = new T.Vector3(places[0].x + 0.55, places[0].y + 0.55, places[0].z + 0.15)
    cam.position.set(doorPos.x + 1.2, doorPos.y, doorPos.z)
    cam.lookAt(doorPos)
    cam.updateMatrixWorld(true)
    const world = {
      mode: 'walk' as const,
      plane: { x: places[0].x, y: places[0].y, z: places[0].z, heading: 0, speed: 0, ground: true, crash: '', touchdown: 0, throttle: 0, agl: 0 },
      camera: cam,
      eye: cam.position.clone(),
    }
    api.update(0.05, world)
    api.update(0.05, world)
    expect(api.hovered()?.kind).toBe('door')
    expect(api.interact()).toBe('Open the door first')
    expect(m.state.cargo[id].at).toBe('following')

    open = true
    expect(api.interact()).toBeNull()
    expect(m.state.cargo[id].at).toBe('aboard')
    api.dispose()
  } finally {
    ;(globalThis as any).document = prevDoc
    ;(globalThis as any).addEventListener = prevAdd
    ;(globalThis as any).removeEventListener = prevRem
  }
})
