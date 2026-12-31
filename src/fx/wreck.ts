import * as T from 'three'
import type { Plane } from '../flight'
import { altitude, clamp, random, smooth } from '../land'
import { points, type Point } from '../sim/damage'
import { chip, drop, rollDust, sprayMist, type particles } from './particles'
import { thrown, type Thrown } from './soil'

const paint = new T.Color(0.75, 0.4, 0.03), metal = new T.Color(0.5, 0.51, 0.52), inside = new T.Color(0.34, 0.26, 0.16)

/**
 * What flies where something other than a tyre meets the ground: a burst of the ground itself when it
 * strikes, a plume for as long as it slides, and bits of the airplane while anything is folding.
 */
export function strikes(pool: Pick<ReturnType<typeof particles>, 'add'>) {
  const touching = new Set<string>(), folded = new Map<Point, number>()
  const at = new T.Vector3(), before = new T.Vector3(), spot = {} as Thrown
  const rng = random(2203), spread = () => rng() * 2 - 1
  let owed = 0, known = false
  function reset() {
    touching.clear()
    folded.clear()
    known = false
    owed = 0
  }
  /** `n` pieces of the ground or the airplane, sent off with a share of the speed it had. */
  function pieces(n: number, time: number, shade: T.Color, small: number, large: number, up: number, out: number, floor: number) {
    for (; n >= 1; n--) {
      const keep = 0.15 + 0.75 * rng(), turn = 6.283 * rng(), wide = out * rng()
      pool.add(at, time, before.x * keep + Math.cos(turn) * wide, 0.6 + up * rng(), before.z * keep + Math.sin(turn) * wide,
        1.2 + 1.6 * rng(), shade, 1, small + (large - small) * rng() ** 3, 0, chip, floor)
    }
  }
  function plume(n: number, time: number, s: Thrown, force: number, width: number) {
    const { x, y, z } = at
    for (; n >= 1; n--) {
      const fine = rng() ** 1.5, keep = 0.03 + 0.5 * rng() ** 2, turn = 6.283 * rng(), wide = (0.6 + 3.4 * force) * rng()
      at.set(x + spread() * width, y + 0.1, z + spread() * width)
      if (s.wet && rng() < 0.75) {
        pool.add(at, time, before.x * keep + Math.cos(turn) * wide, 1 + 9 * force * rng(), before.z * keep + Math.sin(turn) * wide,
          0.7 + 1.4 * force, s.puff, 0.8, 0.001 + 0.007 * rng() ** 2, 0, drop, s.y)
        continue
      }
      pool.add(at, time, before.x * keep + Math.cos(turn) * wide, 0.4 + force * (1 + 5.5 * rng() ** 2), before.z * keep + Math.sin(turn) * wide,
        s.wet ? 1 + rng() : 2 + 5 * fine, s.puff, 0.52 - 0.24 * fine, 0.16 + 0.35 * force * rng(), (0.8 + 2.6 * fine) * (0.45 + 0.75 * force),
        s.wet ? sprayMist : rollDust, s.y)
    }
    at.set(x, y, z)
  }
  function update(time: number, dt: number, p: Plane, root: T.Object3D) {
    const { impacts, damage } = p, slide = Math.hypot(before.x, before.z)
    for (const name of impacts.touching as Set<Point>) {
      const point = points[name]
      if (!point || !known) continue
      const crush = damage.crush[name], [f, u, r] = point.at.map((v, k) => v + point.inward[k] * crush)
      at.set(r, u, -f).applyQuaternion(root.quaternion).add(root.position)
      const s = thrown(at.x, at.z, p.season, altitude(at.x, at.z), spot)
      // Deep in the ground already, or in the air over it, it still throws from the surface.
      at.y = s.y + 0.03
      if (!touching.has(name)) {
        const force = clamp((Math.max(0, -before.y) + 0.3 * slide) / 13)
        if (force < 0.05) continue
        const dirt = s.wet ? 5 : 0.3 + 0.7 * s.dust
        plume((12 + 90 * force) * dirt, time, s, force, 0.3 + 0.5 * point.width)
        if (!s.wet) pieces(20 + 190 * force, time, s.grit, 0.004, 0.012 + 0.04 * force, 2 + 8 * force, 1 + 4 * force, s.y)
      } else if (slide > 1.5) {
        owed += dt * smooth(1.5, 14, slide)
        const n = owed * 55
        if (n >= 1) {
          plume(s.wet ? 5 * n : n * (0.3 + 0.7 * s.dust), time, s, 0.45 * smooth(1.5, 20, slide), 0.3 * point.width)
          if (!s.wet) pieces(1.5 * n, time, s.grit, 0.004, 0.02, 1 + 0.14 * slide, 1.5, s.y)
          owed = 0
        }
      }
      const more = crush - (folded.get(name) ?? crush)
      if (more > 0.01) {
        const n = clamp(more, 0, 0.5) * 70
        pieces(n, time, name === 'spinner' || name === 'nose' ? metal : inside, 0.012, 0.05, 5, 3, s.y)
        pieces(n, time, paint, 0.012, 0.075, 4, 3, s.y)
      }
    }
    for (const name of Object.keys(points) as Point[]) folded.set(name, damage.crush[name])
    touching.clear()
    for (const name of impacts.touching) touching.add(name)
    before.set(p.vx, p.vy, p.vz)
    known = true
  }
  return { update, reset }
}
