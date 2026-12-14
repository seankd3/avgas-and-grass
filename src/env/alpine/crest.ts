import type { BufferGeometry } from 'three'
import { cells, row } from '../patch'

// A fixed NW-SE diagonal cuts a sawtooth notch into a NE-SW arête.
// Join the two high corners instead. Keep the same samples, border,
// skirts and triangle count, and never edit patch's shared index array.
export function connectCrests(geometry: BufferGeometry, size: number) {
  if (geometry.getAttribute('airfield').getZ(0)) return
  const positions = geometry.getAttribute('position')
  const indices = geometry.getIndex()!
  const threshold = (size / cells) * 0.12
  let local
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * row + i, b = a + row, c = b + 1, d = a + 1
      const ridge = Math.min(positions.getY(b), positions.getY(d))
      if (ridge < 800 || ridge < Math.max(positions.getY(a), positions.getY(c)) + threshold) continue
      local ??= indices.clone()
      local.set([a, b, d, b, c, d], (j * cells + i) * 6)
    }
  }
  if (local) geometry.setIndex(local)
}
