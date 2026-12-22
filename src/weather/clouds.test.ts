import { expect, test } from 'vitest'
import { cloudVolume } from './clouds'

// The march centres billows on .54 and sizes its early-out on it. Clustered
// lobes may open gaps between cloud families, but the dense end must keep
// the shape the shader was tuned for, or clear skies fill in or empty out.
test('clustered lobes keep the billow range the march expects', () => {
  const volume = cloudVolume()
  const data = volume.image.data as Uint8Array
  const sorted = Array.from(data).sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.floor((sorted.length - 1) * p)] / 255
  const mean = data.reduce((a, b) => a + b, 0) / data.length / 255
  expect(mean).toBeGreaterThan(0.34)
  expect(mean).toBeLessThan(0.46)
  expect(q(0.75)).toBeGreaterThan(0.64)
  expect(q(0.9)).toBeGreaterThan(0.8)
  // Open air between families, not a uniform foam of equal puffs.
  expect(q(0.25)).toBeLessThan(0.08)
  volume.dispose()
})

test('neighbouring cloud cores differ in size', () => {
  const volume = cloudVolume()
  const data = volume.image.data as Uint8Array
  const size = volume.image.width
  // Connected cores in one deck-thick slab, as the march slices them.
  const at = (x: number, z: number) => {
    let m = 0
    for (let y = 0; y < 14; y++) m = Math.max(m, data[(z * size + y) * size + x])
    return m
  }
  const seen = new Uint8Array(size * size),
    cores: number[] = []
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      if (seen[z * size + x] || at(x, z) < 184) continue
      let n = 0
      const stack = [[x, z]]
      seen[z * size + x] = 1
      while (stack.length) {
        const [a, b] = stack.pop()!
        n++
        for (const [u, v] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) {
          const i = ((v + size) % size) * size + ((u + size) % size)
          if (!seen[i] && at((u + size) % size, (v + size) % size) >= 184) {
            seen[i] = 1
            stack.push([u, v])
          }
        }
      }
      cores.push(n)
    }
  }
  cores.sort((a, b) => b - a)
  expect(cores.length).toBeGreaterThan(8)
  // A few broad crowns dominate many small cores.
  expect(cores[0]).toBeGreaterThan(4 * cores[Math.floor(cores.length / 2)])
  volume.dispose()
})
