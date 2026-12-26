import * as T from 'three'
import { altitude, bank, clamp, random, runway, smooth } from '../land'
import { sampleSurface } from '../surface'
import type { Atmosphere } from '../weather/atmosphere'
import { particles, whirl } from './particles'

const silt = new T.Color(0xb5a48c),
  sand = new T.Color(0xcbb189)
// A dust devil keeps this far off when it starts, m.
const clearOf = 45, farthest = 240

type Air = Pick<Atmosphere, 'conditions' | 'wetness' | 'slush' | 'windAt' | 'time'>

/** How dry and thawed the ground is, 0..1. */
const parched = ({ conditions: c, wetness, slush }: Pick<Air, 'conditions' | 'wetness' | 'slush'>) =>
  smooth(0, 3, c.temp) * (1 - smooth(0.02, 0.2, Math.max(wetness, c.rain))) * (1 - smooth(0.02, 0.12, Math.max(slush, c.snow)))

/** How ready bare ground is to spin up a dust devil: high sun, broken cloud and slack wind, 0..1. */
export const whirling = (air: Pick<Air, 'conditions' | 'wetness' | 'slush'>, sun: number) => {
  const { temp, cover, wx, wz } = air.conditions
  return parched(air) * smooth(0.4, 0.65, sun) * smooth(8, 14, temp) * (1 - smooth(0.4, 0.6, cover)) * (1 - smooth(3, 6, Math.hypot(wx, wz)))
}

/** Loose dry sand or gravel at a point: how much there is to lift, 0..1, and its colour. */
function loose(x: number, z: number, wetness: number, ground: number) {
  if (ground <= 0.3) return
  const { kind, moisture, compaction } = sampleSurface(x, z, wetness, ground)
  if (kind !== 'sand' && kind !== 'gravel') return
  // Low ground counts as sand, but plants cover it a few metres back from the water.
  if (kind === 'sand' && !runway(x, z) && bank(x, z) > 8) return
  const amount = (1 - smooth(0.05, 0.3, moisture)) * (1 - 0.6 * compaction)
  return amount > 0.02 ? { amount, shade: kind === 'sand' ? sand : silt } : undefined
}

/**
 * The dust devils of a hot, still afternoon. Wind alone never raises dust here: the fronts that
 * bring more than 4 m/s to the ground bring rain with it.
 */
export function dustDevils(scene: T.Object3D, field: T.Texture) {
  const drift = new T.Vector3(), wind = new T.Vector3(), at = new T.Vector3(), shade = new T.Color(), last = new T.Vector3()
  const pool = particles(scene, 700, field, drift)
  const rng = random(4127)
  const devil = { x: 0, z: 0, age: 0, life: 0, size: 0, spin: 1, strength: 0 }
  let time = 0, puffs = 0, look = 0

  function reset() {
    pool.reset()
    time = puffs = look = devil.life = 0
  }
  function update(dt: number, eye: T.Vector3, air: Air, sun: number) {
    if (!(dt > 0 && dt < 1)) return
    // Dust does not follow a jump across the map.
    if (last.distanceToSquared(eye) > 200 ** 2) reset()
    last.copy(eye)
    time += dt
    // The puffs carry their own colour, so they dim with the day.
    const light = 0.05 + 0.95 * smooth(-0.08, 0.3, sun) * (1 - 0.35 * air.conditions.cover)
    // One devil at a time. It starts over bare ground and starves when it wanders off it.
    if (devil.age >= devil.life) {
      devil.life = 0
      look += dt * 2
      if (look >= 1) {
        look = 0
        const ready = whirling(air, sun), r = clearOf + (farthest - clearOf) * rng(), a = rng() * 2 * Math.PI
        const x = eye.x + Math.cos(a) * r, z = eye.z + Math.sin(a) * r
        if (rng() < 0.03 * ready && loose(x, z, air.wetness, altitude(x, z)))
          Object.assign(devil, { x, z, age: 0, life: 25 + 45 * rng(), size: 0.7 + 1.1 * rng() ** 2, spin: rng() < 0.5 ? -1 : 1, strength: 0 })
      }
    }
    if (devil.life) {
      devil.age += dt
      air.windAt(devil.x, Math.max(0, altitude(devil.x, devil.z)) + 2, devil.z, air.time, wind)
      if (devil.age > dt) drift.lerp(wind, 1 - Math.exp(-dt / 1.5))
      else drift.copy(wind)
      // The shader carries the puffs at this same share of the wind, which keeps the column whole.
      devil.x += drift.x * 0.72 * dt
      devil.z += drift.z * 0.72 * dt
      const y = altitude(devil.x, devil.z), bare = loose(devil.x, devil.z, air.wetness, y)
      const fed = bare ? bare.amount * smooth(0, 6, devil.age) * smooth(0, 7, devil.life - devil.age) : 0
      // It keeps turning for a while over grass, on the dust it already carries.
      devil.strength += (fed - devil.strength) * (1 - Math.exp(-dt / (fed > devil.strength ? 2 : 5)))
      if (!bare && devil.age > 3 && devil.strength < 0.03) devil.life = 0
      shade.copy(bare?.shade ?? silt).multiplyScalar(light)
      for (puffs += dt * 150 * devil.strength; puffs >= 1; puffs--) {
        const low = rng() < 0.35, { size, spin } = devil
        // A dirty skirt round the foot, and a thinner tube that climbs out of it.
        pool.add(at.set(devil.x, y + 0.05, devil.z), time - rng() * dt, size * (low ? 1.5 : 0.55 + 0.3 * rng()), low ? 0.35 : (2.2 + 1.6 * rng()) * Math.sqrt(size),
          spin * (low ? 3.4 : 6.5) / Math.sqrt(size), low ? 1.6 : 3.2 + 2 * rng(), shade, clamp((low ? 0.27 : 0.25) * (0.5 + 0.5 * devil.strength)),
          0.3 * size, (low ? 1 : 0.9) * size, whirl, y)
      }
    }
    pool.update(time)
  }
  return { update, reset, dispose: pool.dispose, /** For tests. */ devil }
}
