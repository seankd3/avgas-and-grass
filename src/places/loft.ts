import * as T from 'three'

// Bent sheet and moulded shapes. Everything comes back indexed and wound to face outward,
// with the texture coordinates of one atlas panel, so a yard can merge it with the rest.
export type Spot = [number, number, number]

function mesh(at: number[], uv: number[], index: number[]) {
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
/** Turn a closed shape right side out. */
function outward(at: number[], index: number[]) {
  let volume = 0
  for (let i = 0; i < index.length; i += 3) {
    a.fromArray(at, 3 * index[i])
    b.fromArray(at, 3 * index[i + 1])
    c.fromArray(at, 3 * index[i + 2])
    volume += a.dot(b.cross(c))
  }
  if (volume < 0) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]]
}

/** A skin drawn over closed rings, each with as many points. `ends` closes the first and last. */
export function loft(rings: Spot[][], ends = true) {
  const n = rings[0].length, at: number[] = [], uv: number[] = [], index: number[] = []
  // Texture runs along the shape by distance, and round it by share.
  const middle = rings.map(r => r.reduce((m, p) => m.add(b.fromArray(p)), new T.Vector3()).divideScalar(n))
  const along = [0]
  for (let i = 1; i < rings.length; i++) along.push(along[i - 1] + middle[i].distanceTo(middle[i - 1]))
  const length = along.at(-1) || 1
  for (const [i, ring] of rings.entries()) for (let j = 0; j <= n; j++) {
    at.push(...ring[j % n])
    uv.push(along[i] / length, j / n)
    if (!i || !j) continue
    const k = i * (n + 1) + j, p = k - n - 1
    if (!same(ring[j - 1], ring[j % n])) index.push(k - 1, k, p)
    if (!same(rings[i - 1][j - 1], rings[i - 1][j % n])) index.push(k - 1, p, p - 1)
  }
  if (ends) for (const [ring, k] of [[rings[0], 1], [rings.at(-1)!, 0]] as const) {
    const m = middle[k ? 0 : rings.length - 1], first = at.length / 3
    at.push(...m.toArray())
    uv.push(0.5, 0.5)
    for (let j = 0; j < n; j++) {
      at.push(...ring[j])
      uv.push(0.5 + 0.45 * Math.cos((j / n) * 2 * Math.PI), 0.5 + 0.45 * Math.sin((j / n) * 2 * Math.PI))
      const next = first + 1 + ((j + 1) % n)
      if (!same(ring[j], ring[(j + 1) % n])) index.push(first, ...k ? [first + 1 + j, next] : [next, first + 1 + j])
    }
  }
  outward(at, index)
  return mesh(at, uv, index)
}
const same = (p: Spot, q: Spot) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5

/** A rectangle with round corners, as (across, up) pairs. It starts at the foot, where a seam shows least. */
export function rounded(w: number, h: number, r: number, steps = 3): [number, number][] {
  const out: [number, number][] = []
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4)
  for (const [i, [x, y]] of [[1, -1], [1, 1], [-1, 1], [-1, -1]].entries())
    for (let j = 0; j <= steps; j++) {
      const t = (i - 1 + j / steps) * Math.PI / 2
      out.push([x * (w / 2 - r) + r * Math.cos(t), y * (h / 2 - r) + r * Math.sin(t)])
    }
  return out
}

/** A box with its edges rolled over. Its faces stay flat and its corners catch the light. */
export function block(w: number, h: number, d: number, r = 0.03, steps = 1) {
  const m = 2 * steps + 1, geo = new T.BoxGeometry(1, 1, 1, m, m, m), { position: p, normal, uv } = geo.attributes
  const half = [w / 2, h / 2, d / 2].map(n => Math.max(1e-4, n - r)), size = [w, h, d], face = (m + 1) ** 2
  r = Math.min(r, w / 2, h / 2, d / 2)
  for (let i = 0; i < p.count; i++) {
    const at = [p.getX(i), p.getY(i), p.getZ(i)]
    const out = a.fromArray(at.map(v => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.5 / m) / (0.5 - 0.5 / m)))).normalize()
    const spot = at.map((v, k) => Math.sign(v) * half[k] + r * out.getComponent(k))
    p.setXYZ(i, spot[0], spot[1], spot[2])
    normal.setXYZ(i, out.x, out.y, out.z)
    const [u, su, v, sv] = [[2, -1, 1, 1], [2, 1, 1, 1], [0, 1, 2, -1], [0, 1, 2, 1], [0, 1, 1, 1], [0, -1, 1, 1]][Math.floor(i / face)]
    uv.setXY(i, 0.5 + su * spot[u] / size[u], 0.5 + sv * spot[v] / size[v])
  }
  return geo
}

/** A flat sheet cut to an outline in (x, y), `thick` along z about the middle. */
export function plate(outline: [number, number][], thick: number) {
  const at: number[] = [], uv: number[] = [], index: number[] = [], n = outline.length
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1])
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)], w = Math.max(...xs) - x0, h = Math.max(...ys) - y0
  const face = T.ShapeUtils.triangulateShape(outline.map(p => new T.Vector2(...p)), [])
  for (const k of [-1, 1]) {
    const first = at.length / 3
    for (const [x, y] of outline) {
      at.push(x, y, k * thick / 2)
      uv.push((x - x0) / w, (y - y0) / h)
    }
    for (const [i, j, l] of face) {
      const up = (outline[j][0] - outline[i][0]) * (outline[l][1] - outline[i][1]) > (outline[j][1] - outline[i][1]) * (outline[l][0] - outline[i][0])
      index.push(first + i, ...(up === k > 0 ? [first + j, first + l] : [first + l, first + j]))
    }
  }
  const turn = T.ShapeUtils.area(outline.map(p => new T.Vector2(...p))) > 0
  for (let i = 0; i < n; i++) {
    const p = outline[i], q = outline[(i + 1) % n], first = at.length / 3
    at.push(p[0], p[1], -thick / 2, q[0], q[1], -thick / 2, q[0], q[1], thick / 2, p[0], p[1], thick / 2)
    uv.push(0, 0, 1, 0, 1, 0.1, 0, 0.1)
    index.push(...(turn ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map(k => first + k))
  }
  return mesh(at, uv, index)
}

/** The line of a belt pulled tight round wheels, evenly spaced, each with the way it runs there. */
export function belt(wheels: { x: number; y: number; r: number }[], count: number) {
  const points: [number, number][] = []
  for (const { x, y, r } of wheels) for (let i = 0; i < 40; i++) {
    const t = (i * Math.PI) / 20
    points.push([x + r * Math.cos(t), y + r * Math.sin(t)])
  }
  points.sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const half = (list: [number, number][]) => {
    const out: [number, number][] = []
    for (const p of list) {
      while (out.length > 1) {
        const [q, o] = [out.at(-1)!, out.at(-2)!]
        if ((q[0] - o[0]) * (p[1] - o[1]) - (q[1] - o[1]) * (p[0] - o[0]) > 0) break
        out.pop()
      }
      out.push(p)
    }
    return out.slice(0, -1)
  }
  const hull = [...half(points), ...half([...points].reverse())].map(p => new T.Vector2(...p))
  const lengths = hull.map((p, i) => p.distanceTo(hull[(i + 1) % hull.length])), whole = lengths.reduce((s, d) => s + d, 0)
  const out: { x: number; y: number; turn: number }[] = []
  let i = 0, passed = 0
  for (let k = 0; k < count; k++) {
    const want = (k / count) * whole
    while (passed + lengths[i] < want) passed += lengths[i++]
    const p = hull[i], q = hull[(i + 1) % hull.length], t = (want - passed) / lengths[i]
    out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, turn: Math.atan2(q.y - p.y, q.x - p.x) })
  }
  return out
}

/** A broken stone about a metre across, flat-faced. */
export function stone(rng: () => number) {
  const geo = new T.IcosahedronGeometry(0.5, 0), p = geo.attributes.position
  const moved = new Map<string, number>()
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(n => n.toFixed(3)).join()
    let k = moved.get(key)
    if (k === undefined) moved.set(key, k = 0.68 + 0.5 * rng())
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k)
  }
  geo.setIndex(Array.from({ length: p.count }, (_, i) => i))
  geo.computeVertexNormals()
  return geo
}

/** A welded tank lying along Z, its ends dished. */
export function vessel(r: number, length: number, steps = 24) {
  const half = length / 2, dish = 0.3 * r
  const profile: [number, number][] = [[0.01, half], [0.5 * r, half - 0.12 * dish], [0.8 * r, half - 0.4 * dish], [0.95 * r, half - 0.72 * dish], [r, half - 1.05 * dish]]
  // A weld runs round where each ring of plate meets the next.
  const seams = Math.max(1, Math.round(length / 1.6))
  for (let i = seams - 1; i > 0; i--) for (const [bump, off] of [[0, 0.02], [0.006, 0], [0, -0.02]]) profile.push([r + bump, (i / seams - 0.5) * (length - 2.1 * dish) + off])
  const rings = [...profile, ...profile.slice(0, 5).reverse().map(([a, b]): [number, number] => [a, -b])]
  return loft(rings.map(([a, w]) => Array.from({ length: steps }, (_, i): Spot => {
    const t = (i / steps - 0.25) * 2 * Math.PI
    return [a * Math.cos(t), a * Math.sin(t), w]
  })))
}

/** Leaves or petals round one root: each rises, spreads and nods, and is seen from both sides. */
export function sprig(rng: () => number, count: number, reach: number, high: number, broad = 0.3) {
  const at: number[] = [], uv: number[] = [], index: number[] = []
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.7 * rng()) / count) * 2 * Math.PI, r = reach * (0.7 + 0.3 * rng()), h = high * (0.55 + 0.45 * rng()), w = broad * r
    const spot = (out: number, up: number, side: number) => [Math.cos(t) * out - Math.sin(t) * side, up, Math.sin(t) * out + Math.cos(t) * side]
    const leaf = [spot(0, 0, 0), spot(0.55 * r, h, w), spot(0.55 * r, h, -w), spot(r, 0.72 * h, 0)]
    for (const k of [0, 4]) {
      const first = at.length / 3
      for (const [j, p] of leaf.entries()) {
        at.push(...p)
        uv.push([0.5, 1, 0, 0.5][j], [0, 0.6, 0.6, 1][j])
      }
      index.push(...(k ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3]).map(j => first + j))
    }
  }
  return mesh(at, uv, index)
}
