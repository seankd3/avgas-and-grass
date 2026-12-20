import * as T from 'three'
import { random } from '../../land'

// Two rows per elevation, eight cells per row. Each cell spans 1.6 tree
// heights, centred half a tree above the root. DataTexture rows run bottom up.
const cell = 128, width = 8 * cell, height = 4 * cell
export const groveSpan = 1.6
export const krummholz = 15

export function groveAtlas() {
  const color = new Uint8Array(width * height * 4)
  const relief = new Uint8Array(color.length)
  const depth = new Float32Array(cell * cell)
  for (let id = 0; id < 16; id++) {
    for (let face = 0; face < 2; face++) {
      // Replay the same stand from the horizon and 42 degrees above it.
      const rng = random(9031 + id * 391)
      const angle = face * 42 * Math.PI / 180
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const ox = id % 8 * cell, oy = (face * 2 + (id >> 3)) * cell
      const scale = cell / groveSpan
      depth.fill(-Infinity)
      const count = 5 + id % 3
      // A sheltered cluster has one dominant spruce, smaller trees
      // crowding its flanks and an irregular gap to the next group.
      // Both atlas views replay the same heights, lean and branches.
      const conifers = id < 8 || id === krummholz
      const lead = conifers ? 1 + (id * 7) % (count - 2) : count >> 1
      for (let i = 0; i < count; i++) {
        const twisted = id === krummholz
        const scrub = id >= 12 && !twisted
        const leaf = !twisted && (id >= 8 || (id >= 4 && i % 3 === 1))
        const x = (i / (count - 1) - .5) * (conifers ? .86 : .91) + (conifers ? .16 : .08) * (rng() - .5)
        const z = conifers ? .49 * (rng() - .5) : (i % 2 ? .15 : -.15) + .18 * (rng() - .5)
        const h = i === lead ? 1 : conifers ? .41 + .55 * rng() : .54 + .41 * rng()
        const radius = twisted ? .19 : scrub ? .205 : leaf ? .164 : .155
        const spread = radius * (.81 + .28 * rng()) * (conifers ? .61 + .51 * h : 1)
        const tone = .8 + .32 * rng()
        const lean = conifers ? (rng() - .5) * .083 : 0
        // Overlapping ellipsoids form lobed hardwood tops or tapered spruce
        // shelves. Solve for the front surface along each orthographic ray.
        const layers = leaf ? 4 : 8
        for (let j = 0; j < layers; j++) {
          const t = j / (layers - 1)
          const r = spread * (leaf ? .72 + .23 * rng() : (.76 + .46 * rng()) * (1 - .82 * t))
          const ry = h * (leaf ? .19 : .105 - .04 * t)
          const low = scrub ? .2 : leaf ? .46 : .18
          const y = h * (low + (1 - low) * t) - ry * t
          const bend = twisted ? .14 * t * t - .04 * Math.sin(t * 5) : lean * t
          const cx = cell / 2 + scale * (x + bend + (rng() - .5) * r * (leaf ? .85 : .62))
          const cy = cell / 2 + scale * ((y - .5) * cos - z * sin)
          const sy = Math.hypot(ry * cos, r * sin)
          const tilt = (ry * ry - r * r) * sin * cos / (sy * sy)
          for (let b = Math.floor(cy - sy * scale); b < cy + sy * scale; b++) {
            const v = (b + .5 - cy) / scale
            for (let a = Math.floor(cx - r * scale); a < cx + r * scale; a++) {
              const u = (a + .5 - cx) / scale
              const q = 1 - (u / r) ** 2 - (v / sy) ** 2
              if (q <= 0) continue
              const w = tilt * v + Math.sqrt(q) * r * ry / sy
              const d = (y - .5) * sin + z * cos + w
              const k = b * cell + a
              if (d <= depth[k]) continue
              depth[k] = d
              const dy = v * cos + w * sin
              const nx = u / (r * r), ny = dy / (ry * ry), nz = (w * cos - v * sin) / (r * r)
              const length = Math.hypot(nx, ny, nz)
              const p = 4 * ((oy + b) * width + ox + a)
              // Linear RGB, coverage weighted by the zero-filled gutters.
              const gain = tone * (.76 + .24 * ny / length)
              color[p] = gain * (scrub ? 40 : leaf ? 84 : 18)
              color[p + 1] = gain * (scrub ? 36 : leaf ? 58 : 32)
              color[p + 2] = gain * (scrub ? 24 : leaf ? 16 : 18)
              color[p + 3] = 255
              // View-space normal XY (positive Z), world height, openness.
              relief[p] = 127.5 * (1 + nx / length)
              relief[p + 1] = 127.5 * (1 + (ny * cos - nz * sin) / length)
              relief[p + 2] = 255 * (y + dy)
              relief[p + 3] = 255 * (.32 + .68 * (y + dy) * (.8 + .2 * ny / length))
            }
          }
        }
      }
    }
  }
  function texture(data: Uint8Array) {
    const map = new T.DataTexture(data, width, height)
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.needsUpdate = true
    return map
  }
  return { map: texture(color), relief: texture(relief) }
}
