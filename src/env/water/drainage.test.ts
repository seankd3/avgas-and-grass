import { expect, it } from 'vitest'
import {
  altitude,
  bank,
  braidCenters,
  creek,
  easternRiver,
  feeder,
  ice,
  river,
  watersheds,
} from '../../land'
import { cascadeGeometry } from './cascades'

it('connects every tidal stem from the coast through each fork to a source basin', () => {
  const lower = [(z: number) => [river(z)], braidCenters, (z: number) => [easternRiver(z)]]
  expect(watersheds).toHaveLength(lower.length)
  for (const [index, w] of watersheds.entries()) {
    for (let z = w.join; z < 20000; z += 12)
      for (const x of lower[index](z)) {
        if (bank(x, z) >= 0 || altitude(x, z) >= 0) throw Error('Dry channel at ' + x + ', ' + z)
      }
    for (const source of [w.main, w.fork]) {
      const start = creek(w, source, w.join)
      expect(start.x).toBe(w.center)
      expect(creek(w, source, source.z).width).toBeLessThan(start.width)
      for (let z = w.join; z >= source.z; z -= 4) {
        const { x } = creek(w, source, z)
        if (bank(x, z) >= 0 || altitude(x, z) >= 0)
          throw Error('Disconnected tributary at ' + x + ', ' + z)
      }
      // Sample beyond the last centreline station in every direction.
      // A straight end cap, or a label without an actual basin, fails.
      for (let a = 0; a < Math.PI * 2; a += 0.19) {
        const x = source.x + Math.cos(a) * source.radius * 0.61
        const z = source.z + Math.sin(a) * source.radius * 0.61
        expect(altitude(x, z)).toBeLessThan(0)
      }
      if (source.kind === 'lake') {
        expect(source.radius).toBeGreaterThan(200)
        continue
      }
      const lip = source.z - source.radius
      expect(altitude(source.x, lip - 50)).toBeGreaterThan(75)
      expect(ice(feeder(source, 360), lip - 360)).toBeGreaterThan(0.8)
      const waterfall = cascadeGeometry(source)
      const p = waterfall.getAttribute('position')
      expect(p.getY(0)).toBeGreaterThan(source.rise)
      expect(p.getY(p.count - 1)).toBeLessThanOrEqual(0)
      waterfall.dispose()
    }
  }
})
