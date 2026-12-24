import * as T from 'three'
import { smoke } from '../career/props'
import { fires as flames, KINDS, type Fire, type FireState } from '../fx/flame'
import type { FireView } from './fires'

type Wind = Parameters<typeof smoke>[5]
type Drawn = { flame: Fire; state: FireState; plume: T.Group; puff: ReturnType<typeof smoke> }

/** Flames and smoke for the fires the pilot has built, from how each of them burns. */
export function blaze(scene: T.Object3D, wind: Wind) {
  const drawn = new Map<number, Drawn>()
  function drop(id: number, d: Drawn) {
    d.flame.remove()
    d.plume.removeFromParent()
    let map: T.Texture | null = null
    d.plume.traverse((o) => {
      if (!(o instanceof T.Sprite)) return
      map = o.material.map
      o.material.dispose()
    })
    ;(map as T.Texture | null)?.dispose()
    drawn.delete(id)
  }
  return {
    update(dt: number, views: readonly FireView[]) {
      for (const v of views) {
        let d = drawn.get(v.id)
        if (!d) {
          if (!v.lit) continue
          const state: FireState = { fuel: 1, heat: 0, wetness: 0, wind: v.wind, age: 0 }
          const plume = new T.Group()
          plume.position.copy(v.at)
          scene.add(plume)
          d = {
            state, plume, puff: smoke(plume, 0, 0.5, 0, 1.1, wind),
            flame: flames.add('camp', v.at.clone().setY(v.at.y + 0.05), { state }),
          }
          drawn.set(v.id, d)
        }
        // The simulation has already taken the water out of the heat, so none is counted again here.
        d.state.heat = v.lit ? Math.min(1, v.heatW / (1000 * KINDS.camp.kW)) * Math.min(1, 2 * v.flame) : 0
        d.puff(dt, v.lit ? v.smoke : 0)
      }
      for (const [id, d] of drawn) if (!views.some((v) => v.id === id)) drop(id, d)
    },
    dispose() {
      for (const [id, d] of drawn) drop(id, d)
    },
  }
}
