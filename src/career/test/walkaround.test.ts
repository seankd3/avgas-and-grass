import { expect, it } from 'vitest'
import { aboard, changed } from '../aboard'
import { cargoJolt } from '../loadsheet'
import { freight } from '../freight'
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
  const park = (at: typeof places[number]) => c.observe({
    ...at, mode: 'walk', ground: true, speed: 0, throttle: 0, agl: 0, crash: '', touchdown: 0,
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
  park(places[0])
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
    roll: { roll: 112, length: 140, surface: 'tundra' as const, wet: true },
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
