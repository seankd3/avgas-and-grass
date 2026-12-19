import * as T from 'three'
import { random } from '../../land'

// Each elevation occupies two rows. Height is measured from the root
// of the tallest tree. DataTexture rows run bottom up.
const cell = 128, width = 8 * cell, height = 6 * cell
export const groveSpan = 2.4
export const krummholz = 15

export function groveAtlas() {
  const color = new Uint8Array(width * height * 4)
  const relief = new Uint8Array(color.length)
  const depth = new Float32Array(cell * cell)
  for (let id = 0; id < 16; id++) {
    for (let face = 0; face < 3; face++) {
      // Replay the same stand at the horizon, on approach and overhead.
      const rng = random(9031 + id * 391)
      const angle = face * Math.PI / 4
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const ox = id % 8 * cell, oy = (face * 2 + (id >> 3)) * cell
      const scale = cell / groveSpan
      depth.fill(-Infinity)
      const count = 19 + id % 5
      const bearing = rng() * Math.PI * 2
      // A stand can have several competing leaders or one old tree
      // above much younger regeneration. Replay its wind and openings
      // at every projection angle, including the overhead relief map.
      const growth = random(781 + id * 127)
      const wind = growth() * Math.PI * 2
      const windX = Math.cos(wind), windZ = Math.sin(wind)
      const open = growth(), age = growth()
      const groups = 2 + id % 3
      for (let i = 0; i < count; i++) {
        const twisted = id === krummholz
        const scrub = id >= 12 && !twisted
        const leaf = !twisted && (id >= 8 || (id >= 4 && i % 3 === 1))
        // Sweep the outer trees into uneven lobes around gaps. The
        // tallest tree stays centred, so the sprite turns about its root.
        const polar = bearing + i * 2.39996 + .32 * (rng() - .5)
        const a = polar + (.23 + .44 * open) * Math.sin((polar - wind) * groups) / groups
        const radius = Math.sqrt(i / count) * (.65 + .15 * rng())
        const x = Math.cos(a) * radius, z = Math.sin(a) * radius
        const shelter = .5 + .5 * Math.cos((polar - bearing) * groups)
        const h = i === 0 ? 1 : Math.min(.98, .39 + .15 * age + .35 * rng() + .12 * shelter - .21 * radius * radius)
        const spread = (twisted ? .18 : scrub ? .198 : leaf ? .17 : .153) * (.71 + .4 * rng())
        const tone = .73 + .43 * rng()
        const lean = i === 0 ? 0 : (.15 + .85 * growth()) * (twisted ? .122 : .064)
        const skirt = leaf ? (scrub ? .18 : .3) + growth() * .18 : .115 + .19 * growth()
        const taper = .52 + .93 * growth()
        const hue = growth() - .5
        const layers = leaf ? 5 : 8
        // Include the stem below the live crown. The same sampled shelves
        // occlude it in the depth buffer at each viewing angle.
        for (let j = -1; j < layers; j++) {
          const stem = j < 0
          const t = stem ? 0 : j / (layers - 1)
          const r = stem ? .016 * h : spread * (leaf ? .64 + .29 * rng() :
            (.13 + .87 * (1 - t) ** taper) * (.8 + .32 * rng()))
          const ry = h * (stem ? .5 * (skirt + .07) : leaf ? .165 : .104 - .045 * t)
          const y = stem ? ry : h * (skirt + (1 - skirt) * t) - ry * t
          // Vary the branch bearing and height of each shelf rather than
          // piling equal discs on one vertical axis. Keep tips on the leader.
          const axis = stem ? 0 : a + j * 2.4 + growth() * .83
          const reach = stem ? 0 : r * (leaf ? .54 : .39) * (1 - t * t)
          const shelfX = Math.cos(axis) * reach, shelfZ = Math.sin(axis) * reach
          const bend = lean * t * t + (twisted ? .054 * Math.sin(t * 5) : 0)
          const cx = cell / 2 + scale * (x + windX * bend + shelfX)
          const cz = z + windZ * bend + shelfZ
          const cy = cell / 2 + scale * ((y - .5) * cos - cz * sin)
          const sy = Math.hypot(ry * cos, r * sin)
          const tilt = (ry * ry - r * r) * sin * cos / (sy * sy)
          for (let b = Math.floor(cy - sy * scale); b < cy + sy * scale; b++) {
            const v = (b + .5 - cy) / scale
            for (let a = Math.floor(cx - r * scale); a < cx + r * scale; a++) {
              const u = (a + .5 - cx) / scale
              const q = 1 - (u / r) ** 2 - (v / sy) ** 2
              if (q <= 0 || (a - 63.5) ** 2 + (b - 63.5) ** 2 > 56 ** 2) continue
              const w = tilt * v + Math.sqrt(q) * r * ry / sy
              const d = (y - .5) * sin + cz * cos + w
              const k = b * cell + a
              if (d <= depth[k]) continue
              depth[k] = d
              const dy = v * cos + w * sin
              const dz = w * cos - v * sin
              // Keep a broad, coherent sunlit side on each tree when
              // mipmapping averages the smaller branch normals together.
              const nx = (u + .44 * shelfX) / r, nz = (dz + .44 * shelfZ) / r
              const ny = .54 * dy / ry + (stem ? 0 : leaf ? t - .42 : .22 + .28 * t)
              const length = Math.hypot(nx, ny, nz)
              const p = 4 * ((oy + b) * width + ox + a)
              // Linear RGB, coverage weighted by the zero-filled gutters.
              // Lower shelves receive less sky light beneath the leader.
              const gain = tone * (.76 + .24 * ny / length) * (.82 + .26 * h)
              color[p] = gain * (stem ? 29 : scrub ? 40 : leaf ? 84 + 28 * hue : 20 + 11 * hue)
              color[p + 1] = gain * (stem ? 19 : scrub ? 36 : leaf ? 58 - 19 * hue : 34 + 6 * hue)
              color[p + 2] = gain * (stem ? 12 : leaf ? 16 : 22 - 10 * hue)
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
