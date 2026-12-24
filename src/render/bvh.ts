// A small bounding volume hierarchy over a triangle soup, for baking light into geometry off the
// main thread. Binned surface-area splits (8 bins an axis), a leaf where no split pays, and a
// median split where every centre falls in one bin.

const BINS = 8, LEAF = 4

export type Hit = { t: number; /** The ray came at the triangle from behind. */ back: boolean }

/** `xyz` is nine numbers a triangle. Rays are given as origin, direction and reach. */
export function buildBvh(xyz: Float32Array) {
  const n = xyz.length / 9
  const order = Uint32Array.from({ length: n }, (_, i) => i)
  const lo = new Float32Array(3 * n), hi = new Float32Array(3 * n)
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) {
      const p = xyz[9 * i + a], q = xyz[9 * i + 3 + a], r = xyz[9 * i + 6 + a]
      lo[3 * i + a] = Math.min(p, q, r)
      hi[3 * i + a] = Math.max(p, q, r)
    }
  // Six bounds a node; then the first child, or the first triangle and how many.
  const box = new Float32Array(12 * Math.max(1, n)), link = new Uint32Array(4 * Math.max(1, n))
  let nodes = 0
  const area = (b: Float64Array, o: number) => {
    const x = b[o + 3] - b[o], y = b[o + 4] - b[o + 1], z = b[o + 5] - b[o + 2]
    return x < 0 ? 0 : x * y + y * z + z * x
  }
  const clear = (b: Float64Array, o: number) => { b.fill(Infinity, o, o + 3); b.fill(-Infinity, o + 3, o + 6) }
  const grow = (b: Float64Array, o: number, tri: number) => {
    for (let a = 0; a < 3; a++) {
      b[o + a] = Math.min(b[o + a], lo[3 * tri + a])
      b[o + 3 + a] = Math.max(b[o + 3 + a], hi[3 * tri + a])
    }
  }
  const join = (b: Float64Array, o: number, c: Float64Array, p: number) => {
    for (let a = 0; a < 3; a++) {
      b[o + a] = Math.min(b[o + a], c[p + a])
      b[o + 3 + a] = Math.max(b[o + 3 + a], c[p + 3 + a])
    }
  }
  const centre = (tri: number, a: number) => 0.5 * (lo[3 * tri + a] + hi[3 * tri + a])
  const bins = new Float64Array(6 * BINS), counts = new Uint32Array(BINS), right = new Float64Array(6 * BINS)
  const whole = new Float64Array(6), sweep = new Float64Array(6)

  function node(first: number, count: number) {
    const id = nodes++
    clear(whole, 0)
    for (let i = first; i < first + count; i++) grow(whole, 0, order[i])
    box.set(whole, 6 * id)
    link[2 * id] = first
    link[2 * id + 1] = count
    return id
  }
  if (n) node(0, n)
  const stack = n ? [0] : []
  while (stack.length) {
    const id = stack.pop()!, first = link[2 * id], count = link[2 * id + 1]
    if (count <= LEAF) continue
    for (let a = 0; a < 6; a++) whole[a] = box[6 * id + a]
    let best = count * area(whole, 0), axis = -1, cut = 0, from = 0, scale = 0
    for (let a = 0; a < 3; a++) {
      let min = Infinity, max = -Infinity
      for (let i = first; i < first + count; i++) {
        const c = centre(order[i], a)
        min = Math.min(min, c)
        max = Math.max(max, c)
      }
      if (!(max - min > 1e-9)) continue
      const k = (BINS * 0.9999) / (max - min)
      counts.fill(0)
      for (let b = 0; b < BINS; b++) clear(bins, 6 * b)
      for (let i = first; i < first + count; i++) {
        const b = Math.floor((centre(order[i], a) - min) * k)
        counts[b]++
        grow(bins, 6 * b, order[i])
      }
      clear(right, 6 * (BINS - 1))
      for (let b = BINS - 1; b > 0; b--) {
        if (b < BINS - 1) for (let j = 0; j < 6; j++) right[6 * b + j] = right[6 * (b + 1) + j]
        join(right, 6 * b, bins, 6 * b)
      }
      clear(sweep, 0)
      for (let b = 0, left = 0; b < BINS - 1; b++) {
        join(sweep, 0, bins, 6 * b)
        left += counts[b]
        if (!left || left === count) continue
        const cost = area(whole, 0) * 0.5 + left * area(sweep, 0) + (count - left) * area(right, 6 * (b + 1))
        if (cost < best) [best, axis, cut, from, scale] = [cost, a, b, min, k]
      }
    }
    let middle = first
    if (axis >= 0) {
      for (let i = first; i < first + count; i++)
        if (Math.floor((centre(order[i], axis) - from) * scale) <= cut) {
          const t = order[i]
          order[i] = order[middle]
          order[middle++] = t
        }
    } else if (count > 4 * LEAF) middle = first + (count >> 1)
    else continue
    const child = node(first, middle - first)
    node(middle, first + count - middle)
    // Children sit side by side, so one index finds both. A count of 0 marks an inner node.
    link[2 * id] = child
    link[2 * id + 1] = 0
    stack.push(child, child + 1)
  }

  const todo = new Uint32Array(128), hit: Hit = { t: Infinity, back: false }
  function triangle(tri: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
    const o = 9 * tri
    const ax = xyz[o], ay = xyz[o + 1], az = xyz[o + 2]
    const ux = xyz[o + 3] - ax, uy = xyz[o + 4] - ay, uz = xyz[o + 5] - az
    const vx = xyz[o + 6] - ax, vy = xyz[o + 7] - ay, vz = xyz[o + 8] - az
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx
    const det = ux * px + uy * py + uz * pz
    if (Math.abs(det) < 1e-14) return
    const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az
    const u = (tx * px + ty * py + tz * pz) * inv
    if (u < 0 || u > 1) return
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux
    const v = (dx * qx + dy * qy + dz * qz) * inv
    if (v < 0 || u + v > 1) return
    const t = (vx * qx + vy * qy + vz * qz) * inv
    if (t > 0 && t < hit.t) {
      hit.t = t
      hit.back = det < 0
    }
  }
  /** The nearest hit within `reach`, or t = Infinity. The answer is reused by the next ray. */
  function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): Hit {
    hit.t = reach
    hit.back = false
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz
    let top = n ? 1 : 0
    todo[0] = 0
    while (top) {
      const id = todo[--top], b = 6 * id
      const x0 = (box[b] - ox) * ix, x1 = (box[b + 3] - ox) * ix
      const y0 = (box[b + 1] - oy) * iy, y1 = (box[b + 4] - oy) * iy
      const z0 = (box[b + 2] - oz) * iz, z1 = (box[b + 5] - oz) * iz
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0)
      const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), hit.t)
      // Bounds are stored in single precision: allow for the rounding.
      if (!(near <= far * 1.000001 + 1e-9)) continue
      const first = link[2 * id], count = link[2 * id + 1]
      if (count) for (let i = first; i < first + count; i++) triangle(order[i], ox, oy, oz, dx, dy, dz)
      else {
        todo[top++] = first
        todo[top++] = first + 1
      }
    }
    if (hit.t >= reach) hit.t = Infinity
    return hit
  }
  return { trace, nodes }
}
