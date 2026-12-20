import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { shadeField } from './shade'
import { plotSize } from './stands'
import { sunlight } from './weather'

it('matches the full unculled crown projection across plot edges and at the taper', () => {
  const saved = sunlight.clone()
  const tree = { x: -3.5, z: 104, h: 26, width: 13 }
  const field = shadeField(() => {}, (i, j) => i === -1 && j === 0 ? [tree] : [])
  const eye = new Vector3()
  const { data, width } = field.texture.image
  const pixels = 128
  const scale = pixels / plotSize
  const radius = tree.width * scale * 0.53
  const shelter = radius * 1.6 + 0.5
  try {
    for (const [x, y, z] of [[-1, 0.1, 0.46], [-0.52, 0.29, -1], [-1, 0.23, 0], [0, 1, 0]]) {
      sunlight.set(x, y, z).normalize()
      field.update(eye)
      const height = tree.h * scale / Math.max(0.16, sunlight.y)
      const a = -sunlight.x * height, b = -sunlight.z * height
      const length2 = a * a + b * b
      let mismatches = 0
      for (let j = 0; j < pixels; j++) for (let i = 0; i < pixels; i++) {
        // Reference every receiving texel rather than clipping to a sweep.
        const dx = i + 0.5 - tree.x * scale, dz = j + 0.5 - tree.z * scale
        const t = length2 ? Math.min(1, Math.max(0, (dx * a + dz * b) / length2)) : 0
        const r = radius * (1 - t * t) + 0.5
        const d2 = (dx - t * a) ** 2 + (dz - t * b) ** 2
        const cover = Math.min(1, Math.max(0, (r * r - d2) / r))
        const sky = Math.max(0, 1 - (dx * dx + dz * dz) / (shelter * shelter))
        const k = (j * width + i) * 2
        if (data![k] !== 255 - Math.round((190 - 135 * t) * cover) ||
            data![k + 1] !== Math.round(255 * (1 - 0.69 * sky * sky))) mismatches++
      }
      expect(mismatches, `light at ${x}, ${y}, ${z}`).toBe(0)
    }
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})
