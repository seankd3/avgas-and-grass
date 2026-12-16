import * as T from 'three'
import {
  altitude,
  apron,
  bank,
  barren,
  noise,
  random,
  river,
  smooth,
  stripDistance,
  strips,
  waterWidth,
} from '../land'
import { dressShore, lakeMargin } from './water/lakeMargin'
import { inland } from '../worldsim'
import { canopy } from './canopy'
import { scatterStone, talus } from './alpine/talus'

export function groundBatch(left: number, top: number, size: number) {
  const rng = random(Math.imul(left, 49653) ^ Math.imul(top, 97441) ^ 941)
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const color = new T.Color()
  const pads = strips.filter(
    (s) =>
      Math.abs(s.x - left - size / 2) < size / 2 + 430 &&
      Math.abs(s.z - top - size / 2) < size / 2 + 430,
  )
  function vertex(x: number, y: number, z: number, value: number, u = 0, v = 0) {
    positions.push(x, y, z)
    colors.push(color.r * value, color.g * value, color.b * value)
    uv.push(u, v)
    return positions.length / 3 - 1
  }
  const sink = { color, vertex, indices }
  const stones = random(Math.imul(left, 2971) ^ Math.imul(top, 6113) ^ 389)
  function brush(x: number, y: number, z: number, h: number, tile: number, draw = rng) {
    const angle = draw() * Math.PI
    const radius = h * (0.48 + draw() * 0.53)
    for (let j = 0; j < 2; j++) {
      const a = angle + j * 1.57,
        dx = Math.cos(a) * radius,
        dz = Math.sin(a) * radius
      const u = tile / 4,
        i = positions.length / 3
      const lean = h * (draw() - 0.5) * 0.44
      vertex(x - dx, y, z - dz, 0.2, u + 0.012, 0.014)
      vertex(x + dx, y, z + dz, 0.24, u + 0.238, 0.014)
      vertex(x + dx + lean, y + h, z + dz, 1.18, u + 0.238, 0.489)
      vertex(x - dx + lean, y + h, z - dz, 1.65, u + 0.012, 0.489)
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
  }
  // Driftwood lodged along the wash line and occasional leaning sweepers.
  function limb(x: number, y: number, z: number, a: number, len: number, r: number, rise: number) {
    const i = positions.length / 3,
      dx = Math.cos(a),
      dz = Math.sin(a)
    for (let k = 0; k < 5; k++) {
      const f = Math.cos(k * 1.257) * r,
        g = Math.sin(k * 1.257) * r
      const tone = 0.68 + (0.47 * g) / r
      vertex(x - dz * f, y + g, z + dx * f, tone)
      vertex(
        x + dx * len - dz * f * 0.45,
        y + rise + g * 0.45,
        z + dz * len + dx * f * 0.45,
        tone * 0.85,
      )
      const b = i + k * 2,
        c = i + ((k + 1) % 5) * 2
      indices.push(b, c, b + 1, b + 1, c, c + 1)
    }
    indices.push(i, i + 2, i + 4, i, i + 4, i + 6, i, i + 6, i + 8)
  }
  // Eroded turf along broken stretches of the river. The foot is buried in dry
  // gravel, keeping the tidal intersection and the flight surface intact.
  // Sample in world space so adjacent patches end with identical profiles.
  for (const side of [-1, 1]) {
    const edge = (z: number) => river(z) + side * (waterWidth(z) + 2.4 + noise(z / 7, 54) * 5.3)
    for (let z = top; z < top + size; z += 2) {
      const x = edge(z)
      if (
        x < left ||
        x >= left + size ||
        bank(x, z) < 1 ||
        bank(x, z) > 12 ||
        pads.some((s) => stripDistance(s, x, z) < 12)
      )
        continue
      const strength = (v: number) =>
        smooth(0.61, 0.97, noise(v / 14, side * 41) + 0.33 * noise(v / 4, 3))
      if (strength(z) + strength(z + 2) < 0.03) continue
      const start = positions.length / 3
      for (const v of [z, z + 2]) {
        const u = edge(v),
          y = altitude(u, v)
        const lip = strength(v) * (0.28 + 0.53 * noise(v / 3, 15))
        color.setHex(0x67402c)
        vertex(u, y - 0.25, v, 0.42)
        vertex(u - side * 0.14, y + lip * 0.64 - 0.13, v, 0.71 + noise(v, 19) * 0.53)
        color.setHex(0x403322)
        vertex(u - side * 0.23, y + lip * 0.81 - 0.13, v, 0.55)
        color.setHex(0x917656)
        vertex(u - side * 0.22, y + lip - 0.11, v, 0.84 + noise(v, 27) * 0.36)
        vertex(u + side * 1.72, altitude(u + side * 1.72, v) - 0.16, v, 0.67)
      }
      for (let j = 0; j < 4; j++) {
        const b = start + j
        indices.push(b, b + 1, b + 6, b, b + 6, b + 5)
      }
    }
  }
  // Rock fall below cliffs and on bare shoulders, also above the brush line.
  const dryRockSite = (u: number, v: number) =>
    bank(u, v) > 25 && !pads.some((s) => stripDistance(s, u, v) < 45)
  const fall = talus(left, top, size, sink, dryRockSite)
  const advance = (n: number) => {
    for (let i = 0; i < n; i++) rng()
  }
  const margin = lakeMargin(left, top, size)
  const shoreSink = { ...sink, brush, limb }
  const candidates = Math.ceil((size * size) / 18)
  for (let k = 0; k < candidates; k++) {
    const x = left + rng() * size,
      z = top + rng() * size
    const d = bank(x, z)
    if (d < 0 || apron(x, z) < 4 || pads.some((s) => stripDistance(s, x, z) < 8)) continue
    const y = altitude(x, z)
    const high = y > 575
    if (y < 0.08 || (high && !fall)) continue
    const shore = margin?.(x, z, d)
    if (!shore) scatter(x, y, z, d, high)
    else {
      // Replay the original candidate so variable-size stones, talus and
      // brush keep their exact draw sequences at all subsequent sites.
      const start = positions.length, first = indices.length
      scatter(x, y, z, d, high)
      positions.length = colors.length = start
      uv.length = start / 3 * 2
      indices.length = first
      if (!pads.some(s => stripDistance(s, x, z) < 12)) dressShore(shoreSink, x, y, z, shore)
    }
  }
  // Physicalized 3D foreground props (mossy granite erratic clusters and fallen
  // spruce deadfall) on a dedicated RNG stream so brush placement stays exact.
  const propRng = random(Math.imul(left, 19423) ^ Math.imul(top, 53173) ^ 719)
  const propSafe = (u: number, v: number) =>
    bank(u, v) > 2.2 &&
    !inland(u, v) &&
    apron(u, v) > 7 &&
    !barren(u, v) &&
    !pads.some((s) => stripDistance(s, u, v) < 18)
  const propSafeFootprint = (cx: number, cz: number, rad: number) => {
    if (!propSafe(cx, cz)) return false
    const reach = rad * 1.25
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      if (!propSafe(cx + Math.cos(a) * reach, cz + Math.sin(a) * reach)) return false
    }
    return true
  }
  for (let k = 0; k < 28 && positions.length / 3 < 54000; k++) {
    const x = left + propRng() * size
    const z = top + propRng() * size
    if (!propSafe(x, z)) continue
    const y = altitude(x, z)
    if (y < 1.6 || y > 430) continue
    if (propRng() < 0.58) {
      const r = 0.62 + propRng() * 0.78
      if (!propSafeFootprint(x, z, r)) continue
      scatterStone(sink, propRng, x, z, r, 'boulder')
      const sat = 1 + Math.floor(propRng() * 2)
      for (let j = 0; j < sat; j++) {
        const a = propRng() * Math.PI * 2
        const dist = r + 0.35 + propRng() * 0.85
        const u = x + Math.cos(a) * dist
        const v = z + Math.sin(a) * dist
        const cr = 0.16 + propRng() * 0.28
        if (propSafeFootprint(u, v, cr)) scatterStone(sink, propRng, u, v, cr, 'cobble')
      }
    } else if (y < 360 && bank(x, z) > 6 && canopy(x, z) > 0.12) {
      const a = propRng() * Math.PI * 2
      const len = 3.2 + propRng() * 3.4
      const dx = Math.cos(a) * len
      const dz = Math.sin(a) * len
      const mx = x + dx * 0.5
      const mz = z + dz * 0.5
      const ex = x + dx
      const ez = z + dz
      if (!propSafeFootprint(x, z, 0.3) || !propSafeFootprint(mx, mz, 0.9) || !propSafeFootprint(ex, ez, 0.3)) continue
      const ey = altitude(ex, ez)
      const my = altitude(mx, mz)
      if (Math.abs(ey - y) > 0.85 || Math.abs(my - 0.5 * (y + ey)) > 0.35) continue
      color.setHex(propRng() < 0.5 ? 0x5c4b37 : 0x4c4a34)
      limb(x, y + 0.12, z, a, len, 0.13 + len * 0.012, ey - y)
      for (let j = 0; j < 2; j++) {
        const t = 0.28 + j * 0.38 + propRng() * 0.12
        const sa = a + (j ? -1 : 1) * (0.45 + propRng() * 0.65)
        const slen = 0.45 + propRng() * 0.65
        const sx = x + dx * t, sz = z + dz * t
        if (!propSafe(sx + Math.cos(sa) * slen, sz + Math.sin(sa) * slen)) continue
        limb(sx, y + 0.12 + (ey - y) * t, sz, sa, slen, 0.05, 0.12 + propRng() * 0.36)
      }
    }
  }
  function scatter(x: number, y: number, z: number, d: number, high: boolean) {
    const patch = noise(x / 14 + 2, z / 19)
    if (d < 14 && y < 4) {
      if (d < 8 && rng() < 0.17 && !pads.some((s) => stripDistance(s, x, z) < 17)) {
        const a = Math.atan2(bank(x + 1, z) - d, d - bank(x, z + 1)) + (rng() - 0.5) * 1.56
        const len = 3.5 + rng() * 7.8
        const dx = Math.cos(a) * len,
          dz = Math.sin(a) * len
        const lift = Math.max(-y, altitude(x + dx, z + dz) - y) + rng() ** 3 * 0.44
        color.setHex(rng() < 0.56 ? 0xbfa88a : 0x80614b)
        limb(x, y + 0.11, z, a, len, 0.108 + len * 0.016, lift)
        for (let j = 1; j <= 4; j++) {
          const t = (j + 0.65 * rng()) / 6
          limb(
            x + dx * t,
            y + 0.11 + lift * t,
            z + dz * t,
            a + (j % 2 ? 1 : -1) * (0.35 + 0.83 * rng()),
            len * (0.07 + 0.16 * rng()),
            0.055,
            rng() * 0.84,
          )
        }
      }
      if (patch + rng() > 0.63) {
        const radius = 0.26 + rng() ** 2 * (0.65 + patch * 1.22)
        scatterStone(sink, stones, x, z, radius, 'cobble')
        advance(8)
        for (let j = 0; j < 2; j++) {
          const u = x + (rng() - 0.5) * 3,
            v = z + (rng() - 0.5) * 3
          scatterStone(sink, stones, u, v, radius * (0.13 + 0.4 * rng()), 'cobble')
          advance(8)
        }
      }
      if (d < 3 + patch * 7) return
    }
    // Above the brush line only the rock fall remains. It checks for ice
    // itself, at the few sites it keeps.
    const fallen = fall && dryRockSite(x, z)
    if (high) {
      if (fallen) fall(x, y, z)
      return
    }
    if (barren(x, z)) return
    // Keep the brush RNG stream identical to baseline so talus blocks never shift unrelated plants.
    const rocked = !!(fallen && fall(x, y, z))
    const riparian = 1 - smooth(9, 35, d)
    const woods = canopy(x, z)
    const boulderRoll = rng()
    if (boulderRoll < 0.028 && patch > 0.55) {
      const r = 0.4 + rng() * 1.47
      if (!rocked) scatterStone(sink, stones, x, z, r, 'boulder')
      advance(8)
    }
    if (patch + rng() * 0.51 < 0.73 - 0.15 * riparian - 0.12 * woods) return
    const willow = riparian > 0.31 && rng() < 0.68,
      dwarf = !willow && patch > 0.53
    const tile = willow || dwarf ? 2 : rng() < 0.18 ? 3 : 1
    const h = (0.42 + rng() ** 1.45 * 1.63) * (1 + 0.92 * riparian) * (1 - smooth(280, 620, y))
    color.setHex(willow ? 0xa1af9c : dwarf ? 0xe49960 : 0xd0c08a)
    color.multiplyScalar(0.55 + rng() * 0.81)
    if (!rocked) brush(x, y - 0.11, z, h, tile)
    else advance(4)
    const cluster = Math.floor(rng() * 1.83 + patch * 3.5 * riparian)
    for (let j = 0; j < cluster; j++) {
      const u = x + rng() * 5.2 - 2.6,
        v = z + rng() * 5.2 - 2.6
      const sh = h * (0.37 + rng() * 0.52)
      // Mix grass skirts and young shoots through each copse.
      if (!rocked) brush(u, altitude(u, v) - 0.09, v, sh, j === 1 ? 1 : tile)
      else advance(4)
    }
  }
  if (!positions.length) return
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  return g
}
