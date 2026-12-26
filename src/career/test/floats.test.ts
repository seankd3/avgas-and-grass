import { expect, it } from 'vitest'
import { upgrades } from '../economy'
import { Career, freshState } from '../model'
import { load, save } from '../save'
import { flat, places } from './fixtures'

it('buys a set of floats once, keeps them in the save, and reads saves without them', () => {
  const kept = new Map<string, string>()
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
  const old = load(store, 7)
  expect(save(store, old.state, old.slot)).toBe(true)
  const state = load(store, 7).state
  expect(state.upgrades).toEqual([])
  expect(state.plane.damage.parts.floatLeft).toBe(0)

  const c = new Career(places, freshState(7), { altitude: flat })
  const money = c.money, minutes = c.state.minutes
  expect(c.buy('floats')).toBe(true)
  expect(c.buy('floats')).toBe(false)
  expect(c.money).toBeCloseTo(money - upgrades.floats.price)
  expect(c.state.minutes).toBeGreaterThan(minutes)
  kept.clear()
  expect(save(store, c.state)).toBe(true)
  expect(load(store, 7).state.upgrades).toEqual(['floats'])
})
