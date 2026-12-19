import { Color } from 'three'
import { random } from '../land'
import { clearFootprint, dryVertex } from './alpine/footprint'

type Sink = {
  color: Color
  vertex(x: number, y: number, z: number, value: number, u: number, v: number): number
  indices: number[]
  fits(vertices: number, triangles: number): boolean
}
type Point = [number, number, number]
const bark = new Color(0x624537), heart = new Color(0xb48e67)

export type Timber = {
  joint(t: number): Point
  emit(sink: Sink): boolean
}

// Keep the original footprint on narrow banks. In open gravel, check
// a wider corridor for the bowed centre line. Each disc encloses the
// whole section between samples, including the splintered ends.
export function driftwood(
  meshY: (x: number, z: number) => number, color: Color,
  x: number, y: number, z: number, angle: number, length: number, radius: number, rise: number,
  branch: boolean,
): Timber | undefined {
  const dx = Math.cos(angle), dz = Math.sin(angle)
  const steps = Math.ceil(length), reach = Math.hypot(radius, length / (2 * steps))
  let sweep = (branch ? .065 : .028) * length
  const wider = Math.hypot(radius + sweep, length / (2 * steps))
  for (let k = 0; k < steps; k++) {
    const t = (k + .5) * length / steps
    if (sweep && clearFootprint(x + dx * t, z + dz * t, wider)) continue
    sweep = 0
    if (!clearFootprint(x + dx * t, z + dz * t, reach)) return
  }
  const rng = random(Math.imul(Math.floor(x * 100), 3643) ^ Math.imul(Math.floor(z * 100), 12289) ^ Math.floor(angle * 151))
  const n = branch ? 4 : 7
  const spans = branch ? 2 : Math.max(3, Math.ceil(length / 2.35))
  const bow = (rng() > .5 ? 1 : -1) * (.55 + .45 * rng())
  const kink = (rng() - .5) * .31
  const roll = (rng() - .5) * .6
  const taper = branch ? .16 + .18 * rng() : .38 + .22 * rng()
  const facets = Array.from({ length: n }, (_, i) => {
    const a = (i + .12 * (rng() - .5)) * Math.PI * 2 / n + roll
    const r = .85 + .15 * rng()
    return { side: r * Math.cos(a), up: r * Math.sin(a), chip: rng() ** 2, bark: rng() }
  })
  const centers: Point[] = []
  const rings: { px: number; pz: number; u: number; v: number; light: number; peeled: number }[][] = []
  for (let j = 0; j <= spans; j++) {
    const t = j / spans, across = Math.sin(t * Math.PI)
    const r = radius * (1 - (1 - taper) * t) * (j === 0 ? 1 : .86 + .12 * rng())
    const bend = bow * across * (radius - r + sweep)
    const cx = x + dx * t * length - dz * bend, cz = z + dz * t * length + dx * bend
    let cy = y + rise * t + across * kink * length
    // Bark sits partly in gravel. Probe the actual emitted section in
    // Float32 so both ends and intermediate stations touch the 2 m mesh.
    let below = -Infinity, above = Infinity
    const ring = []
    for (const { side, up, chip, bark } of facets) {
      const u = side * r, v = up * r
      const cut = j === spans ? chip * r * .86 : !branch && !j ? -(1 - chip) * r * .38 : 0
      const px = Math.fround(cx - dz * u - dx * cut)
      const pz = Math.fround(cz + dx * u - dz * cut)
      if (!dryVertex(px, pz)) return
      if (!branch) {
        const contact = meshY(px, pz) - v
        below = Math.max(below, contact)
        above = Math.min(above, contact)
      }
      // Long strips of exposed sapwood, dark remnants of bark and a
      // damp mud line. Keep the same strip across successive rings.
      const peeled = bark * .7 + rng() * .3
      const light = .62 + .38 * up
      ring.push({ px, pz, u, v, light, peeled })
    }
    if (!branch) cy = Math.min(below - .012, Math.max(above + .012, meshY(cx, cz) + .47 * r))
    centers.push([cx, cy, cz])
    rings.push(ring)
  }
  const base = color.clone()
  const pale = base.r > .25
  const value = pale ? .68 + .28 * rng() : 1.07 + .32 * rng()
  return {
    joint(t) {
      // Root fans start behind the chips on the butt, inside solid wood.
      if (!t) t = .51 * radius / length
      const i = Math.min(spans - 1, Math.floor(t * spans))
      const a = centers[i], b = centers[i + 1], f = t * spans - i
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
    },
    emit(out) {
      if (!out.fits((spans + 3) * n + 2, (spans + 1) * n * 2)) return false
      let last = 0
      for (let j = 0; j <= spans; j++) {
        const cy = centers[j][1]
        for (const { px, pz, u, v, light, peeled } of rings[j]) {
          out.color.copy(base).lerp(bark, pale ? .8 * (1 - peeled) : .16)
          last = out.vertex(px, cy + v, pz, value * light, -2 - length * j / spans, u)
        }
        if (!j) continue
        const start = last - 2 * n + 1
        for (let k = 0; k < n; k++) {
          const a = start + k, b = start + (k + 1) % n
          out.indices.push(a, a + n, b, b, a + n, b + n)
        }
      }
      // Split off the end grain so a bark strip never wraps over a break.
      for (const j of [0, spans]) {
        const [cx, cy, cz] = centers[j]
        out.color.copy(base).lerp(heart, pale ? .73 : .32)
        const center = out.vertex(cx, cy, cz, .46, -20, 0)
        for (const { px, pz, u, v, light } of rings[j])
          out.vertex(px, cy + v, pz, .28 + .55 * light, -20 - u, v)
        for (let k = 0; k < n; k++) {
          const a = center + 1 + k, b = center + 1 + (k + 1) % n
          if (j) out.indices.push(center, b, a)
          else out.indices.push(center, a, b)
        }
      }
      return true
    },
  }
}
