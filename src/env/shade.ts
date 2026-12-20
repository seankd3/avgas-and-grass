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
  // R follows the sun. G measures the fraction of sky left visible
  // through the overlapping crowns directly above the forest floor.
  const bytes = new Uint8Array(2 * width * width).fill(255)
  const texture = new T.DataTexture(bytes, width, width, T.RGFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  // A treeless starting plot never stamps a texel. Upload its clear sky too.
  texture.needsUpdate = true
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
      for (let y = 0; y < pixels; y++) bytes.fill(255, 2 * (base + y * width), 2 * (base + y * width + pixels))
    }
    const scale = pixels / plotSize
    // Only this raster divides by elevation. Limit the reach of low-angle
    // stamps without lifting the light used by the terrain horizon.
    shadow.set(sunlight.x, Math.max(0.16, sunlight.y), sunlight.z).normalize()
    // Sweep the long axis of the projected tree. Marching only along X
    // collapses a north/south shadow to a single column at solar noon.
    const alongX = Math.abs(shadow.x) >= Math.abs(shadow.z)
    const du = -(alongX ? shadow.x : shadow.z) / shadow.y
    const dv = -(alongX ? shadow.z : shadow.x) / shadow.y
    const slope = du ? dv / du : 0
    const spread = Math.sqrt(1 + slope * slope)
    const uStride = alongX ? 1 : width, vStride = alongX ? width : 1
    let stamped = false
    function stamp(tree: Crown) {
      raster(tree.x, tree.z, tree.h, tree.width)
    }
    // Packed stands can pass their four scalar fields directly. Keep the
    // hot projection independent of the object layout of authored trees.
    function raster(tx: number, tz: number, height: number, crownWidth: number) {
      const h = height * scale
      if (h <= 0) return
      const x = (tx - left) * scale - .5, z = (tz - top) * scale - .5
      const u = alongX ? x : z, v = alongX ? z : x
      const a = du * h, b = dv * h
      const radius = crownWidth * scale * .53, fringe = radius + .5
      // Diffuse occlusion spreads past the drip line. Stamp this in
      // fixed XZ order, even when the projection swaps its sweep axis.
      // At a shared border both plots see the same neighbouring trees.
      const reach = radius * 1.6 + .5
      if (x > -reach && z > -reach && x < pixels + reach && z < pixels + reach) {
        const left = Math.max(0, Math.ceil(x - reach))
        const right = Math.min(pixels - 1, Math.floor(x + reach))
        const bottom = Math.min(pixels - 1, Math.floor(z + reach))
        const inv = 1 / (reach * reach)
        let shelter = false
        for (let j = Math.max(0, Math.ceil(z - reach)); j <= bottom; j++) {
          const row = 2 * (base + j * width) + 1
          const dz = j - z
          const vz = 1 - dz * dz * inv
          for (let i = left; i <= right; i++) {
            const dx = i - x
            const cover = vz - dx * dx * inv
            if (cover <= 0) continue
            const k = row + 2 * i
            // All intensities are nonnegative. Adding half before the
            // byte store rounds exactly once, even for overlapping crowns.
            bytes[k] = (bytes[k] * (1 - .69 * cover * cover) + .5) | 0
            shelter = true
          }
        }
        stamped ||= shelter
      }
      // A long shadow ends at the half-texel tip. Its far edge is
      // |a|t + radius(1 - t²) + .5, monotone for |a| >= 2 * radius.
      const tip = Math.abs(a) >= 2 * radius ? .5 : fringe
      const uMin = a < 0 ? u + a - tip : u - fringe
      const uMax = a > 0 ? u + a + tip : u + fringe
      if (uMin > pixels - 1 || uMax < 0 || v + Math.max(0, b) < -fringe || v + Math.min(0, b) > pixels - 1 + fringe) return
      const start = Math.max(0, Math.ceil(uMin))
      const end = Math.min(pixels - 1, Math.floor(uMax))
      const invLength2 = 1 / Math.max(.00001, a * a + b * b)
      const halfSpan = fringe * spread
      // Over a column, the closest point on the axis moves linearly
      // with row. Use its lowest possible t to bound the taper instead
      // of walking a rectangle as wide as the base all the way to the tip.
      const along = (a + b * slope) * invLength2
      const margin = Math.abs(b) * halfSpan * invLength2
      const taper = radius * spread
      for (let col = start; col <= end; col++) {
        const dx = col - u
        const center = v + dx * slope
        const axis = dx * along - margin
        const nearest = axis > 1 ? 1 : axis < 0 ? 0 : axis
        const span = halfSpan - taper * nearest * nearest
        const first = Math.ceil(center - span) | 0, last = Math.floor(center + span) | 0
        const lo = first < 0 ? 0 : first, hi = last >= pixels ? pixels - 1 : last
        let index = 2 * (base + col * uStride + lo * vStride)
        for (let row = lo; row <= hi; row++, index += 2 * vStride) {
          // Project the texel centre onto the trunk. The crown tapers
          // towards the tip and leaves a round pool at the base even
          // with the sun overhead. Soften the outer half texel.
          const dz = row - v
          const point = (dx * a + dz * b) * invLength2
          const t = point <= 0 ? 0 : point >= 1 ? 1 : point
          // A fully covered texel is the darkest this tree can cast.
          // An overlapping shadow may already be at least that dark.
          const strength = 190 - 135 * t
          const old = bytes[index]
          if (255 - old >= strength) continue
          const r = radius * (1 - t * t) + .5
          const xDist = dx - t * a, zDist = dz - t * b
          const d2 = xDist * xDist + zDist * zDist
          const covered = r * r - d2
          if (covered <= 0) continue
          const coverage = covered >= r ? 1 : covered / r
          const shade = 255 - ((strength * coverage + .5) | 0)
          if (shade < old) {
            bytes[index] = shade
            stamped = true
          }
        }
      }
    }
    nearby(left + plotSize / 2, top + plotSize / 2, plotSize, stamp)
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) {
        const raw = stems(a, b)!
        if (raw instanceof Float32Array) {
          for (let k = 0; k < raw.length; k += STEM_STRIDE) {
            raster(raw[k], raw[k + 2], raw[k + 3], raw[k + 4])
          }
        } else {
          raw.forEach(stamp)
        }
      }
    slotHasShade[slot] = stamped ? 1 : 0
    return wasShaded || stamped
  }

  // During a still title several neighbouring plots can finish before
  // Three consumes this map. Keep disjoint spans of whole rows so the
  // first flight frame sends one write per span, including at the wrap.
  function markBand(j: number) {
    const band = 2 * width * pixels
    const spans = texture.updateRanges
    let start = wrap(j) * band
    let end = start + band
    for (let k = spans.length - 1; k >= 0; k--) {
      const span = spans[k]
      const right = span.start + span.count
      if (span.start <= start && end <= right) return
      if (span.start > end || right < start) continue
      start = Math.min(start, span.start)
      end = Math.max(end, right)
      spans.splice(k, 1)
    }
    texture.addUpdateRange(start, end - start)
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
            markBand(j)
            // The immediate ring shades the foreground. Batch outer plots
            // so they can share one mipmap refresh.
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
