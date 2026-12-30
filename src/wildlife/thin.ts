import { sizes, type Mesh } from './sculpt'

/**
 * The same animal with fewer triangles, for seeing from further off. Edges close up one by one,
 * those that change the shape and the markings least first. `hairs` keeps the loose ones in the ears.
 */
export function thin(mesh: Mesh, triangles: number, hairs = false): Mesh {
  const { position: p, color, surface, normal } = mesh, count = p.length / 3, index = mesh.index.slice(0, mesh.skin)
  const faces = index.length / 3, dead = new Uint8Array(faces), gone = new Uint8Array(count), stamp = new Uint32Array(count)
  const q = new Float64Array(count * 10), around: number[][] = Array.from({ length: count }, () => [])
  const cross = (a: number, b: number, c: number, out: number[]) => {
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
    out[0] = uy * vz - uz * vy
    out[1] = uz * vx - ux * vz
    out[2] = ux * vy - uy * vx
    return Math.hypot(out[0], out[1], out[2])
  }
  const n = [0, 0, 0], m = [0, 0, 0]
  for (let f = 0; f < faces; f++) {
    const a = index[f * 3], b = index[f * 3 + 1], c = index[f * 3 + 2], area = cross(a, b, c, n)
    if (!(area > 0)) {
      dead[f] = 1
      continue
    }
    const x = n[0] / area, y = n[1] / area, z = n[2] / area, w = -(x * p[a * 3] + y * p[a * 3 + 1] + z * p[a * 3 + 2])
    for (const v of [a, b, c]) {
      around[v].push(f)
      // Eyes and noses are small but the first thing anyone looks at.
      const s = area * (surface[v * 4] > 150 ? 30 : 1)
      const at = v * 10
      q[at] += s * x * x; q[at + 1] += s * x * y; q[at + 2] += s * x * z; q[at + 3] += s * x * w
      q[at + 4] += s * y * y; q[at + 5] += s * y * z; q[at + 6] += s * y * w
      q[at + 7] += s * z * z; q[at + 8] += s * z * w; q[at + 9] += s * w * w
    }
  }
  // Where two parts of the skin meet, hold each open edge to its line.
  const border = new Map<string, [number, number, number]>()
  for (let f = 0; f < faces; f++) if (!dead[f]) for (let k = 0; k < 3; k++) {
    const a = index[f * 3 + k], b = index[f * 3 + ((k + 1) % 3)], key = b + ',' + a
    if (border.has(key)) border.delete(key)
    else border.set(a + ',' + b, [a, b, f])
  }
  for (const [a, b, f] of border.values()) {
    cross(index[f * 3], index[f * 3 + 1], index[f * 3 + 2], n)
    const ex = p[b * 3] - p[a * 3], ey = p[b * 3 + 1] - p[a * 3 + 1], ez = p[b * 3 + 2] - p[a * 3 + 2]
    let x = ey * n[2] - ez * n[1], y = ez * n[0] - ex * n[2], z = ex * n[1] - ey * n[0]
    const l = Math.hypot(x, y, z) || 1, s = 3 * (ex * ex + ey * ey + ez * ez)
    x /= l
    y /= l
    z /= l
    const w = -(x * p[a * 3] + y * p[a * 3 + 1] + z * p[a * 3 + 2])
    for (const at of [a * 10, b * 10]) {
      q[at] += s * x * x; q[at + 1] += s * x * y; q[at + 2] += s * x * z; q[at + 3] += s * x * w
      q[at + 4] += s * y * y; q[at + 5] += s * y * z; q[at + 6] += s * y * w
      q[at + 7] += s * z * z; q[at + 8] += s * z * w; q[at + 9] += s * w * w
    }
  }
  const bend = (u: number, v: number) => {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2], s = (i: number) => q[u * 10 + i] + q[v * 10 + i]
    const shape = s(0) * x * x + 2 * s(1) * x * y + 2 * s(2) * x * z + 2 * s(3) * x + s(4) * y * y + 2 * s(5) * y * z + 2 * s(6) * y + s(7) * z * z + 2 * s(8) * z + s(9)
    const long = (p[u * 3] - x) ** 2 + (p[u * 3 + 1] - y) ** 2 + (p[u * 3 + 2] - z) ** 2
    let tone = 0
    for (let k = 0; k < 3; k++) tone += ((color[u * 4 + k] - color[v * 4 + k]) / 255) ** 2
    return Math.max(0, shape) + long * (0.0025 * tone * (long + 1e-4) * 60 + 1e-7)
  }
  // A heap of [cost, from, to, age of from, age of to].
  const cost: number[] = [], heap: number[] = [], edges: number[] = []
  const swap = (i: number, j: number) => ([heap[i], heap[j]] = [heap[j], heap[i]])
  const push = (u: number, v: number) => {
    const e = cost.push(bend(u, v)) - 1
    edges.push(u, v, stamp[u], stamp[v])
    let i = heap.push(e) - 1
    while (i && cost[heap[(i - 1) >> 1]] > cost[heap[i]]) {
      swap(i, (i - 1) >> 1)
      i = (i - 1) >> 1
    }
  }
  const pop = () => {
    const top = heap[0], end = heap.pop()!
    if (heap.length) {
      heap[0] = end
      for (let i = 0; ;) {
        let l = i * 2 + 1
        if (l >= heap.length) break
        if (l + 1 < heap.length && cost[heap[l + 1]] < cost[heap[l]]) l++
        if (cost[heap[l]] >= cost[heap[i]]) break
        swap(i, l)
        i = l
      }
    }
    return top
  }
  for (let f = 0; f < faces; f++) if (!dead[f]) for (let k = 0; k < 3; k++) {
    push(index[f * 3 + k], index[f * 3 + ((k + 1) % 3)])
    push(index[f * 3 + ((k + 1) % 3)], index[f * 3 + k])
  }
  let left = dead.reduce((sum, d) => sum + 1 - d, 0)
  while (left > triangles && heap.length) {
    const e = pop() * 4, u = edges[e], v = edges[e + 1]
    if (gone[u] || gone[v] || stamp[u] !== edges[e + 2] || stamp[v] !== edges[e + 3]) continue
    // Never fold the skin over, pinch it shut or leave a hole in it.
    let ok = true, shared = 0
    const ring = new Set<number>()
    for (const f of around[u]) for (let k = 0; k < 3; k++) if (!dead[f]) ring.add(index[f * 3 + k])
    const near = new Set<number>()
    for (const f of around[v]) for (let k = 0; k < 3; k++) if (!dead[f]) near.add(index[f * 3 + k])
    for (const r of ring) if (r !== u && r !== v && near.has(r)) shared++
    if (shared > 2) continue
    for (const f of around[u]) {
      if (dead[f]) continue
      const [a, b, c] = [index[f * 3], index[f * 3 + 1], index[f * 3 + 2]]
      if (a === v || b === v || c === v) continue
      const was = cross(a, b, c, n), now = cross(a === u ? v : a, b === u ? v : b, c === u ? v : c, m)
      if (now < 1e-9 || n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0.35 * was * now) ok = false
    }
    if (!ok) continue
    for (const f of around[u]) {
      if (dead[f]) continue
      const at = [0, 1, 2].map((k) => index[f * 3 + k])
      if (at.includes(v)) {
        dead[f] = 1
        left--
      } else {
        index[f * 3 + at.indexOf(u)] = v
        around[v].push(f)
      }
    }
    for (let k = 0; k < 10; k++) q[v * 10 + k] += q[u * 10 + k]
    gone[u] = 1
    stamp[v]++
    around[v] = around[v].filter((f) => !dead[f])
    const next = new Set<number>()
    for (const f of around[v]) for (let k = 0; k < 3; k++) next.add(index[f * 3 + k])
    next.delete(v)
    for (const w of next) {
      push(v, w)
      push(w, v)
    }
  }
  const to = new Int32Array(count).fill(-1), keep: number[] = [], out: number[] = []
  for (let f = 0; f < faces; f++) if (!dead[f]) for (let k = 0; k < 3; k++) {
    const v = index[f * 3 + k]
    if (to[v] < 0) to[v] = keep.push(v) - 1
    out.push(to[v])
  }
  const skin = out.length
  if (hairs) for (let i = mesh.skin; i < mesh.index.length; i++) {
    const v = mesh.index[i]
    if (to[v] < 0) to[v] = keep.push(v) - 1
    out.push(to[v])
  }
  const thinned = { index: Uint32Array.from(out), skin } as Mesh
  for (const [key, each] of Object.entries(sizes) as [keyof typeof sizes, number][]) {
    const from = mesh[key], next = new (from.constructor as new (n: number) => Float32Array<ArrayBuffer>)(keep.length * each)
    keep.forEach((v, i) => { for (let k = 0; k < each; k++) next[i * each + k] = from[v * each + k] })
    Object.assign(thinned, { [key]: next })
  }
  return thinned
}
