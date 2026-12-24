import { describe, expect, it } from 'vitest'
import {
  balance, compact, equipment, fare, landingWear, delivered, outcomeDelta, reputation, settle, squawks, workOrder, repaired, giveUpAfter,
} from '../economy'

describe('ledger', () => {
  it('derives the balance from entries and keeps it when compacted', () => {
    const ledger = Array.from({ length: 1000 }, (_, i) => ({ at: i, amount: i % 2 ? -12.5 : 40, memo: 'x' }))
    const before = balance(ledger)
    const small = compact(ledger, 300)
    expect(small).toHaveLength(301)
    expect(small[0].memo).toBe('Balance brought forward')
    expect(balance(small)).toBeCloseTo(before)
  })
})

describe('fares', () => {
  const quote = { kg: 120, meters: 12000, trips: 1, urgent: false, difficulty: 1, weather: 1, standing: 50 }
  it('charges more for weight, distance, urgency, hard strips and bad weather', () => {
    const base = fare(quote)
    expect(base).toBeGreaterThan(100)
    expect(base).toBeLessThan(400)
    expect(fare({ ...quote, meters: 500 })).toBe(fare({ ...quote, meters: 3000 })) // the minimum charge
    expect(fare({ ...quote, meters: 500 })).toBeGreaterThan(80)
    expect(fare({ ...quote, kg: 200 })).toBeGreaterThan(base)
    expect(fare({ ...quote, meters: 25000 })).toBeGreaterThan(base)
    expect(fare({ ...quote, urgent: true })).toBeGreaterThan(base)
    expect(fare({ ...quote, difficulty: 1.4 })).toBeGreaterThan(base)
    expect(fare({ ...quote, weather: 1.4 })).toBeGreaterThan(base)
    expect(fare({ ...quote, standing: 90 })).toBeGreaterThan(fare({ ...quote, standing: 10 }))
  })
  it('pays in full on time, less when late, nothing for ruined goods', () => {
    expect(settle(300, 0, 600, 500, 0, false)).toBe(300)
    expect(settle(300, 0, 600, 700, 0, false)).toBeLessThan(225)
    expect(settle(300, 0, 600, 5000, 0, false)).toBe(0)
    expect(settle(300, 0, 600, 500, 1, false)).toBe(0)
    expect(settle(300, 0, 600, 100, 0, true)).toBe(330) // early on an urgent job
    expect(giveUpAfter(0, 600, true)).toBe(600)
    expect(giveUpAfter(0, 600, false)).toBeGreaterThan(600)
  })
})

describe('reputation', () => {
  it('folds outcomes per customer and stays within 0 to 100', () => {
    const h = [
      ...Array.from({ length: 30 }, () => ({ customer: 'mail' as const, place: 'a', delta: 4 })),
      { customer: 'store' as const, place: 'b', delta: -12 },
    ]
    expect(reputation(h, 'mail')).toBe(100)
    expect(reputation(h, 'store')).toBe(38)
    expect(reputation(h, 'guide')).toBe(50)
    expect(outcomeDelta({ late: false, damage: 0, failed: false, urgent: true })).toBeGreaterThan(outcomeDelta({ late: false, damage: 0, failed: false, urgent: false }))
    expect(outcomeDelta({ late: false, damage: 0, failed: true, urgent: true })).toBeLessThan(-12)
  })
})

describe('airplane condition', () => {
  it('wears the gear and airframe on hard landings and prices the repair', () => {
    const soft = landingWear(delivered, 1.2, 'strip')
    const hard = landingWear(delivered, 4, 'rough')
    expect(soft.gear).toBe(delivered.gear)
    expect(hard.gear).toBeLessThan(delivered.gear)
    expect(hard.airframe).toBeLessThan(delivered.airframe)
    expect(hard.tires).toBeLessThan(soft.tires)
    const order = workOrder(hard, 'gear')
    expect(order.cost).toBeGreaterThan(0)
    expect(repaired(hard, 'gear').gear).toBe(1)
    expect(squawks({ ...delivered, sinceInspection: 104 })).toContain('inspection')
    expect(equipment(['pod', 'vgs'])).toEqual({ pod: true, vgs: true, gross: false, longRange: false })
  })
})
