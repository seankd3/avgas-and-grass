import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { STEM_STRIDE } from './plant'
import { shadeField } from './shade'
import { plotSize } from './stands'
import { sunlight } from './weather'

const edge = { x: -3.5, z: 104, h: 26, width: 13 }
const local = { x: 7.5, z: 103.25, h: 19, width: 10 }
const neighbours = [
  edge,
  { x: -1.5, z: 106, h: 30, width: 7 },
  { x: -2.75, z: 103, h: 14, width: 9 },
  { x: -1.25, z: 99.5, h: 4, width: 13 },
]
const packed = new Float32Array(neighbours.length * STEM_STRIDE)
neighbours.forEach(({ x, z, h, width }, i) => packed.set([x, 0, z, h, width], i * STEM_STRIDE))

it.each([
  { name: 'one crown across a plot edge', nearby: [], stems: [edge], expected: [edge] },
  { name: 'overlapping authored and packed crowns', nearby: [local], stems: packed, expected: [local, ...neighbours] },
])('matches the full unculled projection of $name', ({ nearby, stems, expected }) => {
  const saved = sunlight.clone()
  const field = shadeField((_x, _z, _radius, visit) => nearby.forEach(visit), (i, j) => i === -1 && j === 0 ? stems : [])
  const eye = new Vector3()
  const { data, width } = field.texture.image
  const pixels = 128
  const scale = pixels / plotSize
  try {
    for (const [x, y, z] of [[-1, 0.1, 0.46], [-0.52, 0.29, -1], [-1, 0.23, 0], [0.1, 1, 0.06], [0, 1, 0]]) {
      sunlight.set(x, y, z).normalize()
      field.update(eye)
      let mismatches = 0
      for (let j = 0; j < pixels; j++) for (let i = 0; i < pixels; i++) {
        // Reference every receiving texel rather than clipping to a sweep.
        let red = 255, green = 255
        for (const tree of expected) {
          const radius = tree.width * scale * 0.53
          const shelter = radius * 1.6 + 0.5
          const height = tree.h * scale / Math.max(0.16, sunlight.y)
          const a = -sunlight.x * height, b = -sunlight.z * height
          const length2 = a * a + b * b
          const dx = i + 0.5 - tree.x * scale, dz = j + 0.5 - tree.z * scale
          const t = length2 ? Math.min(1, Math.max(0, (dx * a + dz * b) / length2)) : 0
          const r = radius * (1 - t * t) + 0.5
          const d2 = (dx - t * a) ** 2 + (dz - t * b) ** 2
          const cover = Math.min(1, Math.max(0, (r * r - d2) / r))
          const sky = Math.max(0, 1 - (dx * dx + dz * dz) / (shelter * shelter))
          red = Math.min(red, 255 - Math.round((190 - 135 * t) * cover))
          green = Math.round(green * (1 - 0.69 * sky * sky))
        }
        const k = (j * width + i) * 2
        if (data![k] !== red || data![k + 1] !== green) mismatches++
      }
      expect(mismatches, `light at ${x}, ${y}, ${z}`).toBe(0)
    }
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})
