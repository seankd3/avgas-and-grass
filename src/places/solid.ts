import type { Obstacle } from '../world'

export type Point = { x: number; z: number }
/**
 * An obstacle that may stand at an angle. `w` and `d` are always its upright
 * bounds, so a reader that knows nothing of angles never underestimates it.
 * `turned` holds the true sides, turned clockwise from north like a strip.
 */
export type Solid = Obstacle & { turned?: { w: number; d: number; heading: number } }

/** A box on the ground: its base centre, its sides along its own axes, and which way they point. */
export function solid(x: number, y: number, z: number, w: number, h: number, d: number, heading = 0): Solid {
  const a = Math.abs(Math.cos(heading)), b = Math.abs(Math.sin(heading))
  if (b < 1e-9) return { x, y, z, w, h, d }
  if (a < 1e-9) return { x, y, z, w: d, h, d: w }
  return { x, y, z, w: w * a + d * b, h, d: d * a + w * b, turned: { w, d, heading } }
}

/** The true sides of a box, for readers that turn it by `yaw` about +Y, against the compass. */
export function sides<O extends Solid>(o: O) {
  return o.turned ? { ...o, w: o.turned.w, d: o.turned.d, yaw: -o.turned.heading } : o
}

/** The four corners seen from above, in order around the box. */
export function corners(o: Pick<Solid, 'x' | 'z' | 'w' | 'd' | 'turned'>, pad = 0): Point[] {
  const { w, d, heading } = o.turned ?? { w: o.w, d: o.d, heading: 0 }
  const cos = Math.cos(heading), sin = Math.sin(heading)
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const u = i * (w / 2 + pad), v = j * (d / 2 + pad)
    return { x: o.x + u * cos - v * sin, z: o.z + u * sin + v * cos }
  })
}

/** Is this point over the box, or within `pad` of its sides? */
export function covers(o: Pick<Solid, 'x' | 'z' | 'w' | 'd' | 'turned'>, x: number, z: number, pad = 0) {
  const { w, d, heading } = o.turned ?? { w: o.w, d: o.d, heading: 0 }
  const dx = x - o.x, dz = z - o.z, cos = Math.cos(heading), sin = Math.sin(heading)
  return Math.abs(dx * cos + dz * sin) < w / 2 + pad && Math.abs(dz * cos - dx * sin) < d / 2 + pad
}

/** Do two convex outlines share any ground? Touching edges do not count. */
export function overlap(a: readonly Point[], b: readonly Point[]) {
  for (const shape of [a, b])
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i], q = shape[(i + 1) % shape.length]
      const nx = q.z - p.z, nz = p.x - q.x, size = Math.hypot(nx, nz)
      if (size < 1e-9) continue
      const span = (points: readonly Point[]) => {
        let lo = Infinity, hi = -Infinity
        for (const { x, z } of points) {
          const t = (x * nx + z * nz) / size
          lo = Math.min(lo, t)
          hi = Math.max(hi, t)
        }
        return [lo, hi]
      }
      const [a0, a1] = span(a), [b0, b1] = span(b)
      if (a1 - b0 < 1e-6 || b1 - a0 < 1e-6) return false
    }
  return true
}

const cell = 32
/** Solid things that come and go, by the squares of ground they may be met from. */
export function solidCells() {
  const cells = new Map<number, Solid[]>(), id = (i: number, j: number) => i * 65536 + j
  return {
    clear: () => cells.clear(),
    add(o: Solid) {
      // Whoever asks may reach a wing's length from the middle of the airplane.
      for (let i = Math.floor((o.x - o.w / 2 - 8) / cell); i <= Math.floor((o.x + o.w / 2 + 8) / cell); i++)
        for (let j = Math.floor((o.z - o.d / 2 - 8) / cell); j <= Math.floor((o.z + o.d / 2 + 8) / cell); j++) {
          const list = cells.get(id(i, j))
          if (list) list.push(o)
          else cells.set(id(i, j), [o])
        }
    },
    near: (p: Point, test: (o: Solid) => boolean) =>
      !!cells.get(id(Math.floor(p.x / cell), Math.floor(p.z / cell)))?.some(test),
  }
}
