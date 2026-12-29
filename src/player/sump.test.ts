import { expect, it } from 'vitest'
import { createSystems, diagnoseSystems } from '../systems'
import { anchors } from './anchors'
import { drainSump } from './sump'

it('drains the water from the sumps and the line, and says when the fuel runs clear', () => {
  const systems = createSystems()
  expect(drainSump(systems)).toBe('Fuel ran clear')
  systems.wear.water = 0.024
  systems.fuel.water = 0.006
  expect(drainSump(systems)).toBe('Drained 30 cc of water from the sump. Runs clear now')
  expect(systems.wear.water).toBe(0)
  expect(systems.fuel.water).toBe(0)
  expect(diagnoseSystems(systems.wear).findings.some((f) => f.job === 'fuel-sump')).toBe(false)
  expect(drainSump(systems)).toBe('Fuel ran clear')
  // It drains water only: dirt on the screen requires service.
  systems.wear.filter = 0.3
  drainSump(systems)
  expect(systems.wear.filter).toBe(0.3)
})

it('puts the gascolator drain under the lower right cowl, clear of the other walkaround points', () => {
  const [x, y, z] = anchors.sump
  const engine = anchors.hull[0]
  // Just below the cowl's underside, ahead of the cabin, right of centre.
  expect(x).toBeGreaterThan(0)
  expect(x).toBeLessThan(engine.half[0])
  expect(y).toBeLessThan(engine.at[1] - engine.half[1])
  expect(y).toBeGreaterThan(engine.at[1] - engine.half[1] - 0.1)
  expect(z).toBeLessThan(anchors.door.front)
  const far = (p: readonly number[]) => Math.hypot(p[0] - x, p[1] - y, p[2] - z)
  for (const p of [...anchors.wheels, anchors.cargo.pod, anchors.door.handle, ...anchors.tanks.map((t) => t.cap)])
    expect(far(p)).toBeGreaterThan(0.45)
})
