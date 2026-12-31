import * as T from 'three'
import { Plume, puffLife, type Wind } from '../career/smoke'
import { air } from '../fx/air'
import { shimmer } from '../fx/engine'
import { fires as flames, KINDS, type Fire, type FireState } from '../fx/flame'
import { particles, smoulder, turbulence } from '../fx/particles'
import { clamp, random } from '../land'
import type { FireView } from './fires'

type Drawn = { flame: Fire; state: FireState; plume: Plume; amount: number; from: number }

// Smoke leaves the wood as one ribbon and widens as it climbs. A thin ribbon needs its puffs close
// together and a wide cloud does not, so most of them end young.
const rate = 40, crowded = 0.9
const rng = random(9001)
const lives = Float32Array.from({ length: 512 }, () => Math.min(puffLife, Math.max(0.5, (1 / Math.max(0.02, rng()) - 1) / crowded)))
const own = Float32Array.from({ length: 512 * 3 }, () => 2 * rng() - 1)
const green = new T.Color(0.78, 0.78, 0.76), dry = new T.Color(0.42, 0.45, 0.5)

/** Flames, smoke and hot air for the fires the pilot has built, from how each of them burns. */
export function blaze(scene: T.Object3D, wind: Wind) {
  const drawn = new Map<number, Drawn>(), field = turbulence()
  const smoke = particles(scene, 2048, field), hot = shimmer(scene, field, 1.3, 0.75, 512, 1.1)
  const at = new T.Vector3(), here = { x: 0, z: 0 }, below = { x: 0, z: 0 }, shade = new T.Color()
  const upright = new T.Vector3(1, 1, 1), turn = new T.Quaternion(), rise = new T.Euler(0, 0, 0, 'YXZ')
  function drop(id: number, d: Drawn) {
    d.flame.remove()
    drawn.delete(id)
  }
  /** Lay out one fire's smoke as it stands now, the newest last. */
  function draw(id: number, v: FireView, d: Drawn, now: number) {
    const { time } = d.plume, first = Math.ceil(Math.max(d.from, time - puffLife) * rate)
    shade.lerpColors(dry, green, clamp(1.6 * d.amount))
    for (let k = first; k <= time * rate; k++) {
      const slot = (k * 7 + id * 131) & 511, born = k / rate, age = time - born, life = lives[slot]
      if (age >= life) continue
      const x = own[3 * slot], y = own[3 * slot + 1], z = own[3 * slot + 2]
      d.plume.drift(age, here)
      d.plume.drift(Math.max(0, age - 0.2), below)
      // Hot gas shoots up out of the flames and slows as it draws in cold air.
      const climb = 1.9 * (1 - Math.exp(-1.4 * age)) + 1.65 * age, radius = 0.1 + 0.115 * climb
      // What left the wood together sways together, so the ribbon curls instead of falling apart.
      const sway = 0.5 * radius * Math.min(1, age), swing = 2.1 * born, twist = 1.37 * born + id
      at.set(
        v.at.x + here.x + 0.16 * x + sway * (Math.sin(swing) + 0.6 * Math.sin(2.7 * twist + 0.4 * age)) + 0.4 * radius * x,
        v.at.y + 0.3 + climb + 0.45 * radius * y,
        v.at.z + here.z + 0.16 * z + sway * (Math.cos(1.13 * swing + 0.3 * age) + 0.6 * Math.sin(2.3 * twist)) + 0.4 * radius * z,
      )
      // Above the trees the ribbon has closed up into one pale column, which is what is seen from the air.
      const thin = (0.62 / (1 + 0.16 * climb) + (0.22 * climb) / (climb + 14)) * d.amount ** 0.8
      smoke.add(at, now - age, (here.x - below.x) * 5, 1.65 + 2.7 * Math.exp(-1.4 * age), (here.z - below.z) * 5, life, shade,
        clamp(thin * (0.75 + 0.25 * y)), radius * (1.15 + 0.3 * z), 0, smoulder, v.at.y)
    }
  }
  let clock = 0
  return {
    update(dt: number, views: readonly FireView[]) {
      clock += dt
      let nearest: FireView | undefined, closest = 12, smoking = false
      smoke.reset()
      for (const v of views) {
        let d = drawn.get(v.id)
        if (!d) {
          if (!v.lit) continue
          const state: FireState = { fuel: 1, heat: 0, wetness: 0, wind: v.wind, age: 0 }, { x, y, z } = v.at
          // One already well alight was burning before anyone looked.
          d = {
            state, amount: 0, from: v.flame > 0.3 ? -puffLife : 0, plume: new Plume((out) => wind(x, y + 12, z, out)),
            flame: flames.add('camp', v.at.clone().setY(y + 0.05), { state }),
          }
          drawn.set(v.id, d)
        }
        // The simulation has already taken the water out of the heat, so none is counted again here.
        d.state.heat = v.lit ? Math.min(1, v.heatW / (1000 * KINDS.camp.kW)) * Math.min(1, 2 * v.flame) : 0
        d.plume.advance(dt)
        // Smoke thickens and clears over a few seconds, whatever the fire does.
        d.amount += ((v.lit ? v.smoke : 0) - d.amount) * (1 - Math.exp(-dt / 2.5))
        if (d.amount > 0.01) {
          draw(v.id, v, d, clock)
          smoking = true
        }
        const away = air.eye.distanceTo(v.at)
        if (v.lit && away < closest) [closest, nearest] = [away, v]
      }
      for (const [id, d] of drawn) if (!views.some((v) => v.id === id)) drop(id, d)
      if (smoking) smoke.update(clock)
      if (nearest) {
        // A sheet of hot air over the flames, square to the eye.
        rise.set(0, Math.atan2(air.eye.x - nearest.at.x, air.eye.z - nearest.at.z), Math.PI / 2)
        hot.place.compose(at.copy(nearest.at).setY(nearest.at.y + 1), turn.setFromEuler(rise), upright)
      }
      hot.update(clock, nearest ? 0.7 * clamp(nearest.flame) : 0)
    },
    dispose() {
      for (const [id, d] of drawn) drop(id, d)
      smoke.dispose()
      hot.dispose()
      field.dispose()
    },
  }
}
