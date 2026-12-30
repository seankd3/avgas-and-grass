import * as T from 'three'
import { expect, it } from 'vitest'
import { strips } from '../../land'
import { Yard } from '../yard'
import { gillnetter, skiff } from './boats'

it('keeps benches, frames, decks and houses inside the hull', () => {
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide }), ray = new T.Raycaster()
  for (const [make, half, foot, rail] of [[skiff, 2.3, 0.14, 0.6], [gillnetter, 4.6, 0.3, 1.2]] as const) {
    const mesh = (hullOnly: boolean) => {
      const yard = new Yard(strips[0], []), shell = new Yard(strips[0], []), root = new T.Group()
      // The hull is the first ten parts laid down: its skins and transom.
      make(shell, yard, 4)
      const kept = shell as unknown as { parts: unknown[] }
      if (hullOnly) kept.parts = kept.parts.slice(0, 10)
      else yard.bake(root, material, material, false)
      shell.bake(root, material, material, false)
      root.updateMatrixWorld(true)
      return root
    }
    const hull = mesh(true), whole = mesh(false)
    for (const k of [-1, 1]) for (let x = -half; x < half; x += 0.05) for (let y = foot; y <= rail; y += 0.02) {
      ray.set(new T.Vector3(x, y, 5 * k), new T.Vector3(0, 0, -k))
      const side = ray.intersectObject(hull)[0], seen = ray.intersectObject(whole)[0]
      if (side && side.point.z * k > 0) expect(side.distance - seen.distance, `${make.name} at ${x.toFixed(2)}, ${y.toFixed(2)}`).toBeLessThan(0.002)
    }
  }
})
