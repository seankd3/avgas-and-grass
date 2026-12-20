import type { BufferGeometry } from 'three'
import { touchesFreshwater } from '../../worldsim'
import { cells, patchIndices, row } from '../patch'

function flip(local: Uint16Array, offset: number, a: number) {
  local.set([a, a + row, a + 1, a + row, a + row + 1, a + 1], offset)
}

// A fixed NW-SE diagonal cuts a sawtooth notch into a NE-SW arête.
// Join the two high corners instead. Keep the same samples, border,
// skirts and triangle count, and never edit patch's shared index array.
export function crestIndices(
  positions: ArrayLike<number>,
  airfield: ArrayLike<number>,
  indices: Uint16Array,
  size: number,
): Uint16Array | null {
  if (airfield[2]) return null
  const threshold = (size / cells) * 0.12
  let local: Uint16Array | null = null
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * row + i, b = a + row, c = b + 1, d = a + 1
      const ridge = Math.min(positions[b * 3 + 1], positions[d * 3 + 1])
      if (ridge < 800 || ridge < Math.max(positions[a * 3 + 1], positions[c * 3 + 1]) + threshold) continue
      local ??= indices.slice()
      flip(local, (j * cells + i) * 6, a)
    }
  }
  return local
}

// Two near-level diagonal samples on a steep ridge can hide a summit
// between them. Let the higher corner represent that missing sample on
// the outermost LOD. Keep the rim fixed and the fine mesh unmodified.
export function recoverSummits(pos: Float32Array, size: number, altitude: (x: number, z: number) => number) {
  const reach = size / cells / 4
  for (let j = 1; j < cells; j++) {
    for (let i = 1; i < cells; i++) {
      const k = (j * row + i) * 3 + 1
      const high = pos[k]
      if (high < 1200) continue
      const shoulder = Math.max(pos[k - 3], pos[k + 3], pos[k - 3 * row], pos[k + 3 * row])
      if (shoulder > high - reach) continue
      let ridge = k - 3 * row - 3
      for (const n of [k - 3 * row + 3, k + 3 * row - 3, k + 3 * row + 3]) {
        if (pos[n] > pos[ridge]) ridge = n
      }
      if (pos[ridge] > high || pos[ridge] < high - reach) continue
      const mid = altitude((pos[k - 1] + pos[ridge - 1]) / 2, (pos[k + 1] + pos[ridge + 1]) / 2)
      if (mid > high) pos[k] = Math.min(high + reach, mid)
    }
  }
}

// A fine edge cannot cross the parent diagonal during a morph. Even
// when the heights match at every vertex it would cut a notch across
// the ridge. Keep the other two fine cells free to follow local crests.
export function followCrests(coarse: ArrayLike<number>, local: Uint16Array, east: boolean, south: boolean) {
  if (coarse === patchIndices && local === patchIndices) return local
  const x = east ? cells / 2 : 0
  const z = south ? cells / 2 : 0
  for (let j = 0; j < cells; j += 2) {
    for (let i = 0; i < cells; i += 2) {
      const u = x + i / 2, v = z + j / 2
      const edge = coarse[(v * cells + u) * 6 + 2]
      // A sampled centre connects to all four corners, using both diagonals.
      const split = edge >= row * row
      for (let q = 0; q < (split ? 4 : 2); q++) {
        const flipped = split ? q >= 2 : edge === v * row + u + 1
        const dj = q & 1
        const di = flipped ? 1 - dj : dj
        const a = (j + dj) * row + i + di
        const k = ((j + dj) * cells + i + di) * 6
        if ((local[k + 2] === a + 1) === flipped) continue
        if (local === patchIndices) local = local.slice()
        if (flipped) flip(local, k, a)
        else local.set(patchIndices.subarray(k, k + 6), k)
      }
    }
  }
  return local
}

export function connectCrests(geometry: BufferGeometry, size: number) {
  const index = geometry.getIndex()!
  const local = crestIndices(
    geometry.getAttribute('position').array,
    geometry.getAttribute('airfield').array,
    index.array as Uint16Array,
    size,
  )
  if (local) {
    const copy = index.clone()
    copy.array.set(local)
    geometry.setIndex(copy)
  }
}

// Use hidden skirt triangles for the narrow ribs between 128 m
// samples. Keep every rim point and use a longer bottom edge only if it
// covers the old skirt completely. The odd rim point morphs to the mean
// of the even pair in the coarser grid, so the same holds in transition.
export function splitCrests(
  data: Record<string, Float32Array>,
  indices: Uint16Array,
  altitude: (x: number, z: number) => number,
) {
  const p = data.position
  const height = (i: number) => p[i * 3 + 1]
  // Each pair of skirt quads can spare one triangle and one vertex.
  // Only above 260 m do all three rim points fully follow their parent.
  const seam: number[] = []
  for (let k = cells * cells * 6; k < indices.length; k += 12) {
    const a = height(indices[k]), b = height(indices[k + 1]), c = height(indices[k + 7])
    if (Math.min(a, b, c) >= 260) seam.push(k)
  }
  if (seam.length < 2) return indices

  const peaks: { score: number; k: number; y: number }[] = []
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * row + i, b = a + row, c = b + 1, d = a + 1
      const lo = Math.min(height(a), height(b), height(c), height(d))
      const hi = Math.max(height(a), height(b), height(c), height(d))
      // Stay away from flat shelves and steep walls along glacial valleys.
      if (lo < 640 || hi < 1020 || hi - lo < 28 || hi - lo > 320) continue
      const k = (j * cells + i) * 6
      const half = (p[c * 3] - p[a * 3]) * 0.5
      const x = p[a * 3] + half, z = p[a * 3 + 2] + half
      const y = altitude(x, z)
      const diagonal = indices[k + 2] === d ? height(b) + height(d) : height(a) + height(c)
      const missed = y - 0.5 * diagonal
      if (missed <= 6 || missed > 96) continue
      // Prefer convex, exposed summits over hidden bumps down a slope.
      const ridge = y - 0.25 * (height(a) + height(b) + height(c) + height(d))
      const score = ridge + missed - (hi - y) * 0.8 + (hi - 980) * 0.095
      if (score > 12 && !touchesFreshwater(x, z, half)) peaks.push({ k, y, score })
    }
  }
  if (!peaks.length) return indices
  peaks.sort((l, r) => r.score - l.score)
  const local = indices.slice()
  function joinSkirt(k: number) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 7]
    const from = indices[k + 5], to = indices[k + 8]
    // Lower both endpoints to cover the discarded middle vertex.
    const bottom = height(indices[k + 2])
    p[from * 3 + 1] = Math.min(height(from), bottom)
    p[to * 3 + 1] = Math.min(height(to), bottom)
    local.set([a, b, from, b, c, to, b, to, from], k)
  }
  for (let i = 0; i < peaks.length && i * 2 + 1 < seam.length; i++) {
    const { k, y } = peaks[i]
    const u = seam[i * 2], v = seam[i * 2 + 1]
    joinSkirt(u)
    joinSkirt(v)
    const a = indices[k], b = a + row, c = b + 1, d = a + 1
    // Keep the cell's first index at its NW corner. Slot 2 names
    // the new centre for followCrests and the child height transition.
    const m = indices[u + 2]
    local.set([a, b, m, d, a, m], k)
    local.set([b, c, m], u + 9)
    local.set([c, d, m], v + 9)
    for (const key of ['position', 'normal', 'biome', 'grove']) {
      const f = data[key], n = key === 'position' || key === 'normal' ? 3 : 4
      for (let t = 0; t < n; t++) {
        f[m * n + t] = 0.25 * (f[a * n + t] + f[b * n + t] + f[c * n + t] + f[d * n + t])
      }
    }
    p[m * 3 + 1] = y
  }
  return local
}
