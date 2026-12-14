import * as T from 'three'
import { plotSize } from './stands'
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
  stems: (i: number, j: number) => Crown[] | undefined,
) {
  const bytes = new Uint8Array(width * width).fill(255)
  const texture = new T.DataTexture(bytes, width, width, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  const owners = new Map<number, number>()
  const offsets: { i: number; j: number; distance: number }[] = []
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) offsets.push({ i, j, distance: i * i + j * j })
  offsets.sort((a, b) => a.distance - b.distance)

  function bake(i: number, j: number) {
    const left = i * plotSize,
      top = j * plotSize
    const base = (wrap(j) * width + wrap(i)) * pixels
    for (let y = 0; y < pixels; y++) bytes.fill(255, base + y * width, base + y * width + pixels)
    function stamp(tree: Crown) {
      const scale = pixels / plotSize
      const x = (tree.x - left) * scale,
        z = (tree.z - top) * scale
      const reach = (tree.h * scale) / sunlight.y
      const radius = tree.width * scale * 0.53
      if (
        x < -reach - radius ||
        x >= pixels + radius ||
        z < -reach - radius ||
        z >= pixels + radius
      )
        return
      for (let k = 0; k <= reach; k++) {
        const u = Math.floor(x - sunlight.x * k)
        const v = Math.floor(z - sunlight.z * k)
        if (u < 0 || u >= pixels) continue
        const f = k / reach
        const r = Math.round(radius * (1 - f * f))
        const shade = 65 + Math.round(135 * f)
        for (let y = Math.max(0, v - r); y <= Math.min(pixels - 1, v + r); y++) {
          const index = base + y * width + u
          bytes[index] = Math.min(bytes[index], shade)
        }
      }
    }
    nearby(left + plotSize / 2, top + plotSize / 2, plotSize, stamp)
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) stems(a, b)!.forEach(stamp)
    texture.needsUpdate = true
  }

  let last = Infinity,
    cursor = 0
  return {
    texture,
    update(p: T.Vector3) {
      const u = Math.floor(p.x / plotSize),
        v = Math.floor(p.z / plotSize)
      if (last !== u * 1024 + v) {
        last = u * 1024 + v
        cursor = 0
      }
      while (cursor < offsets.length) {
        const i = u + offsets[cursor].i,
          j = v + offsets[cursor].j
        const slot = wrap(i) * side + wrap(j)
        if (owners.get(slot) !== i * 1024 + j) {
          for (let a = i - 1; a <= i + 1; a++)
            for (let b = j - 1; b <= j + 1; b++) if (!stems(a, b)) return
          bake(i, j)
          owners.set(slot, i * 1024 + j)
          return
        }
        cursor++
      }
    },
  }
}
