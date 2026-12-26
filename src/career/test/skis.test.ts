import { expect, it } from 'vitest'
import { at } from '../clock'
import { upgrades } from '../economy'
import { departure } from '../loadsheet'
import { Career, freshState } from '../model'
import { load, save } from '../save'
import { firm } from '../../sim/soft'
import { flat, places } from './fixtures'

it('Hank gives you skis when the season ends, once, and they stay in the save', () => {
  const kept = new Map<string, string>()
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
  const c = new Career(places, freshState(7), { altitude: flat })
  c.plot.set('opening')
  c.plot.set('winter-outfit')
  c.advance(at(2, 18) - c.state.minutes)
  expect(c.plot.has('season-one')).toBe(true)
  expect(c.state.upgrades).toEqual(['skis'])
  expect(c.state.ledger.some((e) => e.memo.includes(upgrades.skis.name))).toBe(false)
  expect(c.buy('skis')).toBe(false)
  expect(save(store, c.state)).toBe(true)
  expect(load(store, 7).state.upgrades).toEqual(['skis'])
})

it('sells them before that', () => {
  const c = new Career(places, freshState(7), { altitude: flat }), { money } = c
  expect(c.buy('skis')).toBe(true)
  expect(c.money).toBeCloseTo(money - upgrades.skis.price)
})

it('tells the pilot on the load sheet what skis do for the run', () => {
  const roll = (skis: boolean, fresh: number) =>
    departure(places[0], places[0].heading, 700, { pod: false, gross: false, longRange: false, vgs: false },
      { wx: 0, wz: 0, temperatureC: -10, wetness: 0, engine: 1, going: { ...firm(), fresh }, skis }).roll
  expect(roll(true, 0.4)).toBeLessThan(0.7 * roll(false, 0.4))
  expect(roll(true, 0)).toBeGreaterThan(3 * roll(false, 0))
})
