import { expect, it } from 'vitest'
import { smooth } from '../land'
import { Behavior, type Mammal } from './behavior'
import { boneCount, carriage, limb, plain, type Carriage } from './bones'
import { designs } from './designs'
import { rig } from './rig'

const out = new Float32Array(boneCount * 12)
/** Where a place on a bone goes, across, up and ahead, in the pose last asked for. */
const at = (bone: number, [x, y, z]: readonly number[]) => [0, 4, 8].map((r) => out[bone * 12 + r] * x + out[bone * 12 + r + 1] * y + out[bone * 12 + r + 2] * z + out[bone * 12 + r + 3])
function pose(species: Mammal, b: Behavior, how: Carriage = carriage(), time = 0, scale = 1) {
  rig(species).pose(b, time, scale, how, plain, out)
}
const ankles = (species: Mammal) => {
  const { fore, hind } = designs[species].frame
  return [0, 1, 2, 3].map((i) => {
    const [x, y, z] = (i > 1 ? fore : hind)[2]
    return [i % 2 ? x : -x, y, z]
  })
}

// The bear used to slide 18% at 4 m/s: its foot stayed down for longer than its leg could follow.
it.each<[Mammal, number]>([['bear', 12], ['moose', 13], ['caribou', 15], ['sheep', 10], ['fox', 9]])('keeps a %s from skating at any pace', (species, top) => {
  const feet = ankles(species)
  for (const scale of [0.6, 1.05]) for (const speed of [0.6, 1.2, 4, 8, top]) {
    const b = new Behavior(species, 0.5), dt = 1 / 240
    b.action = 'walk'
    b.speed = speed
    b.age = 3
    let slid = 0, ground = 0
    const last = feet.map(() => [NaN, NaN, NaN])
    for (let i = 0; i < 960; i++) {
      b.stride += (dt * speed * 6.28) / (1.3 + 3.5 * smooth(0, 12, speed))
      pose(species, b, carriage(), i * dt, scale)
      feet.forEach((foot, k) => {
        const now = at(limb(k, 2), foot), was = last[k]
        expect(now[1]).toBeGreaterThan(foot[1] - 1e-4)
        if (now[1] < foot[1] + 1e-4 && was[1] < foot[1] + 1e-4) {
          slid += Math.hypot(now[0] - was[0], (now[2] - was[2]) * scale + speed * dt)
          ground += speed * dt
        }
        last[k] = now
      })
    }
    expect(ground).toBeGreaterThan(0.5)
    // Easing out of a stand the steps are kept short, and slip a little.
    expect(slid / ground, `${speed} m/s`).toBeLessThan(speed < 1 ? 0.4 : 0.03)
  }
})

it.each(['bear', 'moose', 'caribou', 'sheep', 'fox'] as const)('brings the lips of a feeding %s to the ground with its feet where they were', (species) => {
  const { nose, feed, unit, hips } = designs[species].frame, b = new Behavior(species, 0.3), feet = ankles(species)
  const height = (how: Carriage) => {
    pose(species, b, how)
    return at(4, [0, ...nose])[1]
  }
  expect(height({ ...carriage(), keen: 1 })).toBeGreaterThan(hips[0] * 0.95)
  expect(Math.abs(height({ ...carriage(), low: 1 }) - feed.height)).toBeLessThan(0.12 * unit)
  feet.forEach((foot, k) => at(limb(k, 2), foot).forEach((v, i) => expect(v).toBeCloseTo(foot[i], 3)))
})

it('stands across a slope with every foot on it', () => {
  const b = new Behavior('sheep', 0.3), feet = ankles('sheep')
  pose('sheep', b, { ...carriage(), side: 0.3, rise: 0.2 })
  feet.forEach((foot, k) => {
    const [x, y, z] = at(limb(k, 2), foot)
    expect(y).toBeCloseTo(foot[1] + 0.3 * x + 0.2 * z, 3)
  })
})
