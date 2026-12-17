import * as T from 'three'
import { plotSize } from './stands'
import { STEM_STRIDE } from './plant'
import { sunlight } from './weather'

type Crown = { x: number; z: number; h: number; width: number }
type Visit = (tree: Crown) => void
const pixels = 128
const side = 8
const width = pixels * side
export const shadeSpan = plotSize * side
const wrap = (n: number) => n & (side - 1)

// One rolling texture for authored and streamed trees. A plot owns the
// receiving ground, including shadows cast across the border by its neighbours.
export function shadeField(
  nearby: (x: number, z: number, radius: number, visit: Visit) => void,
  stems: (i: number, j: number) => Crown[] | Float32Array | undefined,
) {
  const bytes = new Uint8Array(width * width).fill(255)
  const texture = new T.DataTexture(bytes, width, width, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  const shadow = new T.Vector3()
  const bakedSun = new T.Vector3(NaN, NaN, NaN)
  const owners = new Map<number, number>()
  const slotHasShade = new Uint8Array(side * side)
  const offsets: { i: number; j: number; distance: number }[] = []
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) offsets.push({ i, j, distance: i * i + j * j })
  offsets.sort((a, b) => a.distance - b.distance)

  function bake(i: number, j: number, slot: number) {
    const left = i * plotSize,
      top = j * plotSize
    const base = (wrap(j) * width + wrap(i)) * pixels
    const wasShaded = slotHasShade[slot] !== 0
    if (wasShaded) {
      for (let y = 0; y < pixels; y++) bytes.fill(255, base + y * width, base + y * width + pixels)
    }
    const scale = pixels / plotSize
    // Only this raster divides by elevation. Limit the reach of low-angle
    // stamps without lifting the light used by the terrain horizon.
    shadow.set(sunlight.x, Math.max(0.16, sunlight.y), sunlight.z).normalize()
    const { x: sx, y: sy, z: sz } = shadow
    let stamped = false
    function stamp(tree: Crown) {
      const x = (tree.x - left) * scale,
        z = (tree.z - top) * scale
      const reach = (tree.h * scale) / sy
      if (reach <= 0) return
      const radius = tree.width * scale * 0.53
      // Clip k directly to the exact sub-interval where both u and v overlap [0, pixels).
      let lo = 0,
        hi = reach
      if (sx > 1e-6) {
        const a = (x - pixels) / sx,
          b = x / sx
        if (a > lo) lo = a
        if (b < hi) hi = b
      } else if (sx < -1e-6) {
        const a = x / sx,
          b = (x - pixels) / sx
        if (a > lo) lo = a
        if (b < hi) hi = b
      } else if (x < 0 || x >= pixels) return
      if (lo > hi) return
      const zMin = -radius - 1,
        zMax = pixels + radius
      if (sz > 1e-6) {
        const a = (z - zMax) / sz,
          b = (z - zMin) / sz
        if (a > lo) lo = a
        if (b < hi) hi = b
      } else if (sz < -1e-6) {
        const a = (z - zMin) / sz,
          b = (z - zMax) / sz
        if (a > lo) lo = a
        if (b < hi) hi = b
      } else if (z < zMin || z > zMax) return
      const kLo = Math.max(0, Math.ceil(lo))
      const kHi = Math.min(Math.floor(reach), Math.floor(hi))
      if (kLo > kHi) return
      const invReach = 1 / reach
      for (let k = kLo; k <= kHi; k++) {
        const u = Math.floor(x - sx * k)
        if (u < 0 || u >= pixels) continue
        const v = Math.floor(z - sz * k)
        const f = k * invReach
        const r = Math.round(radius * (1 - f * f))
        const y0 = v - r > 0 ? v - r : 0
        const y1 = v + r < pixels - 1 ? v + r : pixels - 1
        if (y0 > y1) continue
        const shade = 65 + Math.round(135 * f)
        let index = base + y0 * width + u
        for (let y = y0; y <= y1; y++) {
          if (shade < bytes[index]) {
            bytes[index] = shade
            stamped = true
          }
          index += width
        }
      }
    }
    nearby(left + plotSize / 2, top + plotSize / 2, plotSize, stamp)
    const scratch: Crown = { x: 0, z: 0, h: 0, width: 0 }
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) {
        const raw = stems(a, b)!
        if (raw instanceof Float32Array) {
          for (let k = 0; k < raw.length; k += STEM_STRIDE) {
            scratch.x = raw[k]
            scratch.z = raw[k + 2]
            scratch.h = raw[k + 3]
            scratch.width = raw[k + 4]
            stamp(scratch)
          }
        } else {
          raw.forEach(stamp)
        }
      }
    slotHasShade[slot] = stamped ? 1 : 0
    return wasShaded || stamped
  }

  let last = Infinity,
    cursor = 0,
    dirtyOuter = 0
  return {
    texture,
    pending: () => offsets.length - cursor + Number(dirtyOuter > 0),
    update(p: T.Vector3) {
      shadow.set(sunlight.x, Math.max(0.16, sunlight.y), sunlight.z).normalize()
      if (!(bakedSun.dot(shadow) >= 0.999)) {
        bakedSun.copy(shadow)
        owners.clear()
        cursor = 0
      }
      const u = Math.floor(p.x / plotSize),
        v = Math.floor(p.z / plotSize)
      if (last !== u * 1024 + v) {
        last = u * 1024 + v
        cursor = 0
      }
      while (cursor < offsets.length) {
        const off = offsets[cursor]
        const i = u + off.i,
          j = v + off.j
        const slot = wrap(i) * side + wrap(j)
        if (owners.get(slot) !== i * 1024 + j) {
          for (let a = i - 1; a <= i + 1; a++)
            for (let b = j - 1; b <= j + 1; b++) if (!stems(a, b)) return
          const changed = bake(i, j, slot)
          owners.set(slot, i * 1024 + j)
          cursor++
          if (changed) {
            // Upload immediate ring immediately; batch outer plots to cut 1 MB + mipmap uploads.
            if (off.distance <= 2 || ++dirtyOuter >= 4) {
              texture.needsUpdate = true
              dirtyOuter = 0
            }
          }
          return
        }
        cursor++
      }
      if (dirtyOuter > 0) {
        texture.needsUpdate = true
        dirtyOuter = 0
      }
    },
  }
}
