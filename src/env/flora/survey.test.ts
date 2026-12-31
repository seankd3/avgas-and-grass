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


it('opens the riverbank shrubs all round from one root, with leaves to be seen from above', () => {
  const batch = groundBatch(128, -256, 128)!
  const { position: p, uv } = batch.attributes
  const at = (i: number) => new T.Vector3(p.getX(i), p.getY(i), p.getZ(i))
  let shrubs = 0
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) < .5) continue
    const around = new T.Vector2()
    let open = 0
    for (let k = 0; k < 5; k++) {
      const j = i + 4 * k, base = at(j).lerp(at(j + 1), .5), tip = at(j + 2).lerp(at(j + 3), .5), width = at(j + 2).sub(at(j + 3))
      const offset = new T.Vector2(tip.x - base.x, tip.z - base.z), across = new T.Vector2(width.x, width.z)
      // Leaves drawn on a fan that lies almost level smear into streaks.
      expect(tip.y - base.y).toBeGreaterThan(.9 * offset.length())
      expect(across.length()).toBeLessThan(2 * Math.hypot(tip.y - base.y, offset.length()))
      // Movement along the width of a vertical plane leaves a line when seen from overhead.
      if (Math.abs(offset.cross(across)) > .2 * across.lengthSq()) open++
      around.add(offset.normalize())
    }
    expect(open).toBeGreaterThanOrEqual(4)
    expect(around.length()).toBeLessThan(2)
    i += 19
    shrubs++
  }
  expect(shrubs).toBeGreaterThan(20)
  batch.dispose()
})

