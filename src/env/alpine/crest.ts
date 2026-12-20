import type { BufferGeometry } from 'three'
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
      const flipped = coarse[(v * cells + u) * 6 + 2] === v * row + u + 1
      for (let dj = 0; dj < 2; dj++) {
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
