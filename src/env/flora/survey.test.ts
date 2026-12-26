import * as T from 'three'
import { expect, it } from 'vitest'
import { collisions } from '../../collision'
import { altitude, bank } from '../../land'
import type { Obstacles } from '../../world'
import { inland } from '../../worldsim'
import { groundModels } from '../boughs'
import { groundBatch } from '../groundBatch'
import { streamStands } from '../stands'
import { capacity, groundPlots } from './cover'
import { plant } from './groundGroups'


it('opens the riverbank shrubs into two crowns with visible area from above', () => {
  const batch = groundBatch(128, -256, 128)!
  const { position: p, uv } = batch.attributes
  const at = (i: number) => new T.Vector2(p.getX(i), p.getZ(i))
  let shrubs = 0
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) < .5) continue
    const lean = (j: number) => {
      const base = at(j).lerp(at(j + 1), .5)
      const tip = at(j + 2).lerp(at(j + 3), .5)
      const width = at(j + 2).sub(at(j + 3))
      const offset = tip.sub(base)
      // Movement along the width of a vertical plane leaves a line
      // when seen from overhead. Require a transverse displacement.
      expect(Math.abs(offset.cross(width))).toBeGreaterThan(.2 * width.lengthSq())
      return offset
    }
    expect(lean(i).dot(lean(i + 4))).toBeLessThan(0)
    i += 7
    shrubs++
  }
  expect(shrubs).toBeGreaterThan(20)
  batch.dispose()
})

