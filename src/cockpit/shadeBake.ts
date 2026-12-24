// How shut in each point of the cabin is, baked once from the cabin's own geometry: the share of a
// cosine-weighted hemisphere blocked close by. It is stored as occlusion, not openness, so a mesh
// without it reads 0 and stays open. Pure; runs in shade.worker.ts.

import { buildBvh } from '../render/bvh'

/** Rays a vertex, and how far away something can still shade it, m. */
export const RAYS = 64, REACH_M = 0.45
/** Start this far off the surface, m. */
const BIAS_M = 0.0006
/** And this far in from its corner, m. */
const INTO_M = 0.002
/** A vertex that sees this share of back faces is buried inside something, and has no shade of its own. */
const BURIED = 0.25

export type ShadeJob = {
  /** Triangles that cast the shade, nine numbers each. */
  casters: Float32Array
  /** The vertices to shade, three to a triangle, with their normals. */
  position: Float32Array
  normal: Float32Array
}

// One fixed set of directions, evenly spread. The same for every vertex, so neighbours agree.
const rays = new Float32Array(3 * RAYS)
for (let i = 0; i < RAYS; i++) {
  const r = Math.sqrt((i + 0.5) / RAYS), a = i * Math.PI * (3 - Math.sqrt(5))
  rays.set([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)], 3 * i)
}

/** Occlusion of every vertex, 0–255. */
export function bakeShade({ casters, position, normal }: ShadeJob): Uint8Array {
  const { trace } = buildBvh(casters)
  const n = position.length / 3, out = new Uint8Array(n), buried = new Uint8Array(n)
  // Unindexed geometry repeats its corners: shade each place and facing once.
  const seen = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const x = position[3 * i], y = position[3 * i + 1], z = position[3 * i + 2]
    let nx = normal[3 * i], ny = normal[3 * i + 1], nz = normal[3 * i + 2]
    const key = [x * 1e4, y * 1e4, z * 1e4, nx * 50, ny * 50, nz * 50].map(Math.round).join()
    const had = seen.get(key)
    if (had !== undefined) {
      out[i] = out[had]
      buried[i] = buried[had]
      continue
    }
    seen.set(key, i)
    const length = Math.hypot(nx, ny, nz)
    if (!(length > 0)) continue
    nx /= length
    ny /= length
    nz /= length
    // An orthonormal basis about the normal, without a branch at the poles (Duff et al. 2017).
    const sign = nz >= 0 ? 1 : -1, a = -1 / (sign + nz), b = nx * ny * a
    const ux = 1 + sign * nx * nx * a, uy = sign * b, uz = -sign * nx
    const vx = b, vy = sign + ny * ny * a, vz = -ny
    // Right in a corner a ray would slip out between the walls: look from a little way into the face.
    const t = 3 * (i - (i % 3)), third = (a: number) => (position[t + a] + position[t + 3 + a] + position[t + 6 + a]) / 3
    const cx = third(0) - x, cy = third(1) - y, cz = third(2) - z, into = Math.min(0.05, INTO_M / (Math.hypot(cx, cy, cz) || 1))
    const ox = x + nx * BIAS_M + cx * into, oy = y + ny * BIAS_M + cy * into, oz = z + nz * BIAS_M + cz * into
    let shade = 0, back = 0
    for (let k = 0; k < rays.length; k += 3) {
      const p = rays[k], q = rays[k + 1], r = rays[k + 2]
      const hit = trace(ox, oy, oz, ux * p + vx * q + nx * r, uy * p + vy * q + ny * r, uz * p + vz * q + nz * r, REACH_M)
      if (hit.t === Infinity) continue
      if (hit.back) back++
      // Farther things let more light round them; at the edge of its reach nothing appears or goes.
      shade += 1 - hit.t / REACH_M
    }
    out[i] = Math.round((255 * shade) / RAYS)
    if (back > BURIED * RAYS) buried[i] = 1
  }
  // A long tube with one end sunk in a panel must not be dark all along: a buried corner takes
  // the shade of the corners it shares a triangle with.
  for (let t = 0; t + 2 < n; t += 3) {
    const open = [t, t + 1, t + 2].filter((i) => !buried[i])
    if (open.length === 3) continue
    const mean = open.length ? open.reduce((sum, i) => sum + out[i], 0) / open.length : 0
    for (let i = t; i < t + 3; i++) if (buried[i]) out[i] = Math.round(mean)
  }
  return out
}

/** Names a job by its content, and by how it is baked. */
export function jobKey({ casters, position, normal }: ShadeJob) {
  let h = 2166136261
  for (const list of [casters, position, normal]) {
    const words = new Uint32Array(list.buffer, list.byteOffset, list.length)
    for (let i = 0; i < words.length; i++) {
      h = Math.imul(h ^ words[i], 16777619)
      // Bring the high bits down, or two numbers that both change sign cancel out.
      h ^= h >>> 15
    }
    h = Math.imul(h ^ list.length, 16777619)
  }
  return `${RAYS}-${REACH_M}-${casters.length}-${position.length}-${(h >>> 0).toString(16)}`
}
