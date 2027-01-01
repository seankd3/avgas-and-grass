import { Color } from 'three'
import { random } from '../land'
import { clearFootprint, dryVertex } from './alpine/footprint'

type Sink = {
  color: Color
  vertex(
    x: number,
    y: number,
    z: number,
    value: number,
    u: number,
    v: number,
    nx?: number,
    ny?: number,
    nz?: number,
  ): number
  indices: number[]
  fits(vertices: number, triangles: number): boolean
}
type Point = [number, number, number]
const bark = new Color(0x624537), heart = new Color(0xb48e67), torn = new Color(0xa89a86)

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
  let sweep = (branch ? .07 : .036) * length
  for (let k = 0; k < steps; k++) {
    const t = (k + .5) * length / steps
    const sx = x + dx * t, sz = z + dz * t
    if (sweep && clearFootprint(sx, sz, Math.hypot(radius + sweep, length / (2 * steps)))) continue
    if (sweep) {
      sweep *= .45
      if (clearFootprint(sx, sz, Math.hypot(radius + sweep, length / (2 * steps)))) continue
      sweep = 0
    }
    if (!clearFootprint(sx, sz, reach)) return
  }
  const rng = random(Math.imul(Math.floor(x * 100), 3643) ^ Math.imul(Math.floor(z * 100), 12289) ^ Math.floor(angle * 151))
  const broken = !branch && radius >= .19 && length >= 4.5
  const n = branch ? 5 : broken ? 10 : 8
  const spans = branch ? 2 : Math.max(3, Math.ceil(length / (broken ? 1.5 : 1.75)))
  const bow = (rng() > .5 ? 1 : -1) * (.55 + .45 * rng())
  const kink = (rng() - .5) * .31
  const roll = (rng() - .5) * .6
  const taper = branch ? .16 + .18 * rng() : .38 + .22 * rng()
  const facets = Array.from({ length: n }, (_, i) => {
    const a = (i + .12 * (rng() - .5)) * Math.PI * 2 / n + roll
    const r = .85 + .15 * rng()
    return { a, side: r * Math.cos(a), up: r * Math.sin(a), chip: rng() ** 2, bark: rng() }
  })
  const centers: Point[] = []
  const rings: {
    px: number; pz: number; u: number; v: number; arc: number
    nx: number; ny: number; nz: number; light: number; peeled: number
  }[][] = []
  for (let j = 0; j <= spans; j++) {
    const t = j / spans, across = Math.sin(t * Math.PI)
    const r = radius * (1 - (1 - taper) * t) * (j === 0 ? 1 : .86 + .12 * rng())
    const bend = bow * across * (radius - r + sweep)
    // Twist follows the grain. A little swelling and weather loss vary
    // the section between stations, even along a straight trunk.
    const twist = broken ? .16 * Math.sin(9 * t + roll) : 0
    const cs = Math.cos(twist), sn = Math.sin(twist)
    const cx = x + dx * t * length - dz * bend, cz = z + dz * t * length + dx * bend
    let cy = y + rise * t + across * kink * length
    // Bark sits partly in gravel. Probe the actual emitted section in
    // Float32 so both ends and intermediate stations touch the 2 m mesh.
    let below = -Infinity, above = Infinity
    const ring = []
    for (const { a, side, up, chip, bark } of facets) {
      // Subtle 3-lobed root-butt flare on the butt station of open trunks.
      const flare = !branch && !j ? 1 + (sweep > 0 ? .08 : .03) * (.5 + .5 * Math.cos(3 * a + roll)) : 1
      const scale = (broken ? r * (.87 + .13 * rng()) : r) * flare
      const u = (side * cs - up * sn) * scale, v = (up * cs + side * sn) * scale
      // A partial shear across the butt, with the shorter fibres back
      // from the fracture. Leave the narrow end worn and irregular too.
      const fracture = broken ? .46 + .36 * chip + .14 * up : (1 - chip) * .32
      const cut = j === spans ? chip * r * .72 : !branch && !j ? -fracture * r : 0
      const px = Math.fround(cx - dz * u - dx * cut)
      const pz = Math.fround(cz + dx * u - dz * cut)
      if (!dryVertex(px, pz)) return
      if (!branch) {
        const contact = meshY(px, pz) - v
        below = Math.max(below, contact)
        above = Math.min(above, contact)
      }
      // Smooth folded circumferential arc length keeps uniform grain scale
      // around 360° with zero seam vertex or stretching across the top/sides.
      const theta = Math.atan2(v, u)
      let wrap = (theta + Math.PI * .5) % (Math.PI * 2)
      if (wrap > Math.PI) wrap -= Math.PI * 2
      if (wrap < -Math.PI) wrap += Math.PI * 2
      const arc = Math.abs(wrap) * radius
      const rm = Math.hypot(u, v) || 1
      const nx = (-dz * u) / rm, ny = v / rm, nz = (dx * u) / rm
      // Soft per-vertex weathering; live radial normals + fragment fibres
      // carry directional lighting and bark detail without blocky stripes.
      const peeled = bark * .7 + rng() * .3
      const light = .76 + .24 * up
      ring.push({ px, pz, u, v, arc, nx, ny, nz, light, peeled })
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
      if (!t) t = (broken ? 1.16 : .51) * radius / length
      const i = Math.min(spans - 1, Math.floor(t * spans))
      const a = centers[i], b = centers[i + 1], f = t * spans - i
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
    },
    emit(out) {
      if (!out.fits((spans + 3) * n + 2, (spans + 1) * n * 2)) return false
      let last = 0
      for (let j = 0; j <= spans; j++) {
        const cy = centers[j][1]
        for (const { px, pz, v, arc, nx, ny, nz, light, peeled } of rings[j]) {
          out.color.copy(base).lerp(bark, pale ? .30 * (1 - peeled) : .14)
          last = out.vertex(px, cy + v, pz, value * light, -2 - length * j / spans, arc, nx, ny, nz)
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
        const dir = j ? 1 : -1
        const ax = dx * dir, az = dz * dir
        out.color.copy(base).lerp(heart, pale ? .73 : .32)
        const inset = broken && !j ? radius * .66 : 0
        const center = out.vertex(cx + dx * inset, cy, cz + dz * inset, .46, -20, 0, ax, 0, az)
        for (const { px, pz, u, v, nx, ny, nz, light } of rings[j]) {
          const rx = ax * .88 + nx * .28, ry = ny * .28, rz = az * .88 + nz * .28
          const rm = Math.hypot(rx, ry, rz) || 1
          out.vertex(px, cy + v, pz, .28 + .55 * light, -20 - u, v, rx / rm, ry / rm, rz / rm)
        }
        for (let k = 0; k < n; k++) {
          const a = center + 1 + k, b = center + 1 + (k + 1) % n
          if (j) out.indices.push(center, b, a)
          else out.indices.push(center, a, b)
        }
      }
      if (!broken) return true
      // The butt broke along the grain. Thin splinters of every length stand
      // round the torn rim, and shorter ones out of the recessed heart.
      const cy = centers[0][1]
      for (let k = 0; k < 7 * n; k++) {
        const heartwood = k >= 5 * n, i = heartwood ? k % n : Math.floor(k / 5)
        const a = rings[0][i], b = rings[0][(i + 1) % n]
        // Most splinters are short. A few reach most of the way to the old end.
        const f = heartwood ? rng() : .1 + .2 * (k % 5) + .12 * (rng() - .5), tall = rng() ** 1.7, deep = heartwood ? .25 + .55 * rng() : 1
        const half = heartwood ? .07 + .08 * rng() : .05 + .07 * rng(), wear = rng(), skew = f + .2 * (rng() - .5)
        if (!out.fits(4, 4)) break
        const at = (g: number) => {
          const mix = (key: 'u' | 'v' | 'arc' | 'nx' | 'ny' | 'nz' | 'px' | 'pz') => a[key] + (b[key] - a[key]) * g
          const nx = mix('nx'), ny = mix('ny'), nz = mix('nz'), m = Math.hypot(nx, ny, nz) || 1
          return { u: mix('u') * deep, v: mix('v') * deep, arc: mix('arc'), nx: nx / m, ny: ny / m, nz: nz / m,
            d: (mix('px') - x) * dx + (mix('pz') - z) * dz }
        }
        const left = at(f - half), right = at(f + half), end = at(skew), back = at(f)
        const foot = (heartwood ? 1.02 : .97) * radius
        const seat = heartwood ? radius * .72 : 0
        const tip = heartwood ? radius * (.6 - .52 * tall) : Math.max(.015 * radius, back.d - radius * (.08 + .7 * tall))
        // Rim wood is grey where it weathered and tan where it tore.
        out.color.copy(base).lerp(torn, .45 + .4 * wear)
        const put = (q: typeof left, d: number, shrink: number, lift: number, value: number) =>
          out.vertex(x + dx * d - dz * q.u * shrink, cy + q.v * shrink + lift, z + dz * d + dx * q.u * shrink, value, -2 - d, q.arc, q.nx, q.ny, q.nz)
        const spots = [[back, foot], [left, seat || left.d], [right, seat || right.d], [end, tip]] as const
        if (spots.some(([q, d]) => !dryVertex(x + dx * d - dz * q.u, z + dz * d + dx * q.u))) continue
        const root = put(back, foot, .72, 0, .3)
        put(left, seat || left.d, 1, 0, .5 + .25 * wear)
        put(right, seat || right.d, 1, 0, .5 + .25 * wear)
        put(end, tip, 1, radius * (.05 * wear - .03), .8 + .3 * wear)
        const l = root + 1, r = root + 2, point = root + 3
        out.indices.push(root, l, r, point, r, l, root, r, point, root, point, l)
      }
      // Broken, dark strips cling to the upper bark. Their two long
      // edges bite into the same ridge and a free corner curls upward.
      for (let j = 1; j < spans; j++) {
        if (!out.fits(4, 4)) break
        const k = 1 + Math.floor(3 * facets[j % n].bark)
        const a = rings[j][k], b = rings[j + 1][k], edge = rings[j][(k + 1) % n]
        const { chip, bark: wear } = facets[(k + j) % n]
        const span = length / spans
        const lifted = radius * (.055 + .18 * wear) * (1 - .5 * j / spans)
        // Barycentric coordinates on the actual face. Sink two corners
        // into the wood so the base never flickers against the trunk.
        const corner = (along: number, across: number, lift: number) => {
          const f = 1 - along - across
          const px = f * a.px + along * b.px + across * edge.px
          const pz = f * a.pz + along * b.pz + across * edge.pz
          const py = centers[j][1] + f * a.v + across * edge.v +
            along * (centers[j + 1][1] - centers[j][1] + b.v)
          const arc = f * a.arc + across * edge.arc + along * b.arc
          const nx = f * a.nx + across * edge.nx + along * b.nx
          const ny = f * a.ny + across * edge.ny + along * b.ny + Math.max(0, lift) * .25
          const nz = f * a.nz + across * edge.nz + along * b.nz
          const nm = Math.hypot(nx, ny, nz) || 1
          return { px, pz, py: py + lift * lifted, arc, nx: nx / nm, ny: ny / nm, nz: nz / nm, along, lift }
        }
        const strip = [corner(.04, .06, -.24), corner(.08, .86, -.27),
          corner(.47 + .45 * chip, .05, .09), corner(.12 + .23 * wear, .28, 1)]
        if (strip.some(p => !dryVertex(p.px, p.pz))) continue
        out.color.copy(bark).lerp(base, .18)
        let last = 0
        for (const p of strip)
          last = out.vertex(p.px, p.py, p.pz, .66 + .26 * p.lift, -2 - (j + p.along) * span, p.arc, p.nx, p.ny, p.nz)
        const i = last - 3
        out.indices.push(i, i + 1, i + 2, i + 3, i + 2, i + 1, i, i + 2, i + 3, i, i + 3, i + 1)
      }
      return true
    },
  }
}
