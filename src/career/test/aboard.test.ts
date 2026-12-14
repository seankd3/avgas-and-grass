import { expect, it } from 'vitest'
import { Plane } from '../../flight'
import { aboard, changed } from '../aboard'

it('puts career cargo at the airplane stations and moves the centre of gravity aft', () => {
  const sheet = {
    stowed: [
      { id: 'Dale', kg: 95, m3: 0, passenger: true, station: 'rear' as const },
      { id: 'mail', kg: 30, m3: 0.1, station: 'baggage' as const },
    ],
  }
  const load = aboard(sheet, [60, 60])
  expect(load.cargo).toEqual([
    { name: 'Dale', kg: 95, at: [37, 0, 0] },
    { name: 'mail', kg: 30, at: [57, -4, 0] },
  ])
  const p = new Plane()
  p.setLoad(aboard({ stowed: [] }, [60, 60]))
  const light = { mass: p.mass, arm: p.balance.arm }
  p.setLoad(load)
  expect(p.mass - light.mass).toBeCloseTo(125, 0)
  expect(p.balance.arm).toBeGreaterThan(light.arm)
})

it('ignores fuel burn under a litre but not new cargo', () => {
  const a = aboard({ stowed: [] }, [60, 60])
  expect(changed(a, aboard({ stowed: [] }, [59.5, 60]))).toBe(false)
  expect(changed(a, aboard({ stowed: [] }, [58, 60]))).toBe(true)
  expect(changed(a, aboard({ stowed: [{ id: 'x', kg: 5, m3: 0, station: 'pod' }] }, [60, 60]))).toBe(true)
})
