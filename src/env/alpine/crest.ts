import type { BufferGeometry } from 'three'
import { cells, row } from '../patch'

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
      local.set([a, b, d, b, c, d], (j * cells + i) * 6)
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
