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
import { clearFootprint, dryVertex } from './alpine/footprint'
import { nearSupply } from '../places/settlements'
import { barDeposit } from './water/barSurface'
import { dressShore, lakeMargin } from './water/lakeMargin'
import { inland } from '../worldsim'
import { dryPlant } from './flora/clearance'
import { canopy } from './canopy'
import { scatterStone, talus } from './alpine/talus'

// Height of the finest (32 m, 2 m pitch) terrain mesh triangle at (x, z), matching patch.ts.
function terrainMeshY(x: number, z: number) {
  const x0 = Math.floor(x / 2) * 2, z0 = Math.floor(z / 2) * 2
  const u = (x - x0) / 2, v = (z - z0) / 2
  const h00 = altitude(x0, z0), h11 = altitude(x0 + 2, z0 + 2)
  return u <= v
    ? h00 + (altitude(x0, z0 + 2) - h00) * v + (h11 - altitude(x0, z0 + 2)) * u
    : h00 + (altitude(x0 + 2, z0) - h00) * u + (h11 - altitude(x0 + 2, z0)) * v
}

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
  // Admit complete pieces only. Reserve space for later brush cards while
  // staying in the existing 16-bit plot batch, even on a crowded fan.
  const fits = (vertices: number, triangles: number) =>
    positions.length / 3 + vertices <= 54000 && indices.length + triangles * 3 <= 72000
  const sink = { color, vertex, indices, fits }
  const stones = random(Math.imul(left, 2971) ^ Math.imul(top, 6113) ^ 389)
  function brush(x: number, y: number, z: number, h: number, tile: number, draw = rng) {
    const angle = draw() * Math.PI
    const radius = h * (0.48 + draw() * 0.53)
    // Consume both lean draws even when the offset shoot is wet. Reject
    // the whole plant before emitting either of its two crossed cards.
    const first = h * (draw() - 0.5) * 0.44, second = h * (draw() - 0.5) * 0.44
    if (!dryPlant(x, z) || nearSupply(x, z)) return
    const dx = Math.cos(angle) * radius, dz = Math.sin(angle) * radius
    const ex = Math.cos(angle + 1.57) * radius, ez = Math.sin(angle + 1.57) * radius
    const clearPoint = (u: number, v: number) => dryPlant(u, v) && !nearSupply(u, v)
    function clear(dx: number, dz: number, lean: number) {
      return clearPoint(x - dx, z - dz) && clearPoint(x + dx, z + dz) &&
        clearPoint(x + dx + lean, z + dz) && clearPoint(x - dx + lean, z - dz)
    }
    if (!clear(dx, dz, first) || !clear(ex, ez, second)) return
    if (positions.length / 3 + 8 >= 65536 || indices.length + 12 > 96000) return
    function card(dx: number, dz: number, lean: number) {
      const u = tile / 4,
        i = positions.length / 3
      vertex(x - dx, y, z - dz, 0.2, u + 0.012, 0.014)
      vertex(x + dx, y, z + dz, 0.24, u + 0.238, 0.014)
      vertex(x + dx + lean, y + h, z + dz, 1.18, u + 0.238, 0.489)
      vertex(x - dx + lean, y + h, z - dz, 1.65, u + 0.012, 0.489)
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    card(dx, dz, first)
    card(ex, ez, second)
  }
  // Driftwood lodged along the wash line and occasional leaning sweepers.
  function limb(
    x: number, y: number, z: number, a: number, len: number, r: number, rise: number,
    kind: 'trunk' | 'branch' = 'trunk',
  ) {
    const i = positions.length / 3,
      dx = Math.cos(a),
      dz = Math.sin(a)
    if (!fits(10, 16)) return false
    const steps = Math.ceil(len)
    const reach = Math.hypot(r, len / (2 * steps))
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) * len / steps
      if (!clearFootprint(x + dx * t, z + dz * t, reach)) return false
    }
    // Seat both lower vertices of each trunk ring against the actual finest
    // terrain mesh at the emitted XZ precision so tips never float over convex banks.
    let start = y, end = y + rise
    const taper = 0.45, burial = 0.01
    for (let k = 0; k < 5; k++) {
      const f = Math.cos(k * 1.257) * r, g = Math.sin(k * 1.257) * r
      const ax = Math.fround(x - dz * f), az = Math.fround(z + dx * f)
      const bx = Math.fround(x + dx * len - dz * f * taper), bz = Math.fround(z + dz * len + dx * f * taper)
      if (!dryVertex(ax, az) || !dryVertex(bx, bz)) return false
      if (kind === 'trunk' && g < 0) {
        start = Math.min(start, terrainMeshY(ax, az) - g - burial)
        end = Math.min(end, terrainMeshY(bx, bz) - g * taper - burial)
      }
    }
    for (let k = 0; k < 5; k++) {
      const f = Math.cos(k * 1.257) * r,
        g = Math.sin(k * 1.257) * r
      const tone = 0.68 + (0.47 * g) / r
      vertex(x - dz * f, start + g, z + dx * f, tone)
      vertex(
        x + dx * len - dz * f * taper,
        end + g * taper,
        z + dz * len + dx * f * taper,
        tone * 0.85,
      )
      const b = i + k * 2,
        c = i + ((k + 1) % 5) * 2
      indices.push(b, c, b + 1, b + 1, c, c + 1)
    }
    for (let j = i + 2; j <= i + 6; j += 2) indices.push(i, j, j + 2)
    for (let j = i + 3; j <= i + 7; j += 2) indices.push(i + 1, j + 2, j)
    // Attach raised branches to the seated trunk, even on a cross-slope.
    return (t: number) => start + (end - start) * t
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
        pads.some((s) => stripDistance(s, x, z) < 12) ||
        nearSupply(x, z, 2) ||
        nearSupply(edge(z + 2), z + 2, 2)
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
  // Each dressShore call emits the trunk before its optional root fan.
  let shoreTrunk: ReturnType<typeof limb> | undefined
  const shoreSink = {
    ...sink, brush,
    limb(...args: Parameters<typeof limb>) {
      if (shoreTrunk === undefined) shoreTrunk = limb(...args)
      else if (shoreTrunk) {
        const [x, , z, a, len, r, rise] = args
        if (!limb(x, shoreTrunk(0), z, a, len, r, rise, 'branch')) shoreTrunk = false
      }
    },
  }
  const deposits = random(Math.imul(left, 1171) ^ Math.imul(top, 8713) ^ 229)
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
    if (!shore) {
      scatter(x, y, z, d, high)
      if (d > 5 && d < 68 && y < 6) gravelBar(x, y, z, d)
    } else {
      // Replay the original candidate so variable-size stones, talus and
      // brush keep their exact draw sequences at all subsequent sites.
      const start = positions.length, first = indices.length
      scatter(x, y, z, d, high)
      positions.length = colors.length = start
      uv.length = start / 3 * 2
      indices.length = first
      shoreTrunk = undefined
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
  for (let k = 0; k < 28 && positions.length / 3 < 54000; k++) {
    const x = left + propRng() * size
    const z = top + propRng() * size
    if (!propSafe(x, z)) continue
    const y = altitude(x, z)
    if (y < 1.6 || y > 430) continue
    if (propRng() < 0.58) {
      const r = 0.62 + propRng() * 0.78
      if (!scatterStone(sink, propRng, x, z, r, 'boulder')) continue
      const sat = 1 + Math.floor(propRng() * 2)
      for (let j = 0; j < sat; j++) {
        const a = propRng() * Math.PI * 2
        const dist = r + 0.35 + propRng() * 0.85
        const u = x + Math.cos(a) * dist
        const v = z + Math.sin(a) * dist
        const cr = 0.16 + propRng() * 0.28
        if (propSafe(u, v)) scatterStone(sink, propRng, u, v, cr, 'cobble')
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
      if (!propSafe(mx, mz) || !propSafe(ex, ez)) continue
      const ey = altitude(ex, ez)
      const my = altitude(mx, mz)
      if (Math.abs(ey - y) > 0.85 || Math.abs(my - 0.5 * (y + ey)) > 0.35) continue
      color.setHex(propRng() < 0.5 ? 0x5c4b37 : 0x4c4a34)
      const trunk = limb(x, y + 0.12, z, a, len, 0.13 + len * 0.012, ey - y)
      if (!trunk) continue
      for (let j = 0; j < 2; j++) {
        const t = 0.28 + j * 0.38 + propRng() * 0.12
        const sa = a + (j ? -1 : 1) * (0.45 + propRng() * 0.65)
        const slen = 0.45 + propRng() * 0.65
        const sx = x + dx * t, sz = z + dz * t
        if (!propSafe(sx + Math.cos(sa) * slen, sz + Math.sin(sa) * slen)) continue
        limb(sx, trunk(t), sz, sa, slen, 0.05, 0.12 + propRng() * 0.36, 'branch')
      }
    }
  }
  function gravelBar(x: number, y: number, z: number, d: number) {
    const bar = barDeposit(x, z, d)
    if (!bar) return
    const tangent = Math.atan2(bank(x + 1, z) - d, d - bank(x, z + 1))
    if (bar.drift && deposits() < 0.32) {
      const a = tangent + (deposits() - 0.5) * 0.46
      const len = 3 + deposits() * 5, r = 0.12 + deposits() * 0.12
      const end = altitude(x + Math.cos(a) * len, z + Math.sin(a) * len)
      color.setHex(deposits() < 0.7 ? 0xdbc4a0 : 0xc2b497)
      const trunk = limb(x, y + 0.7 * r, z, a, len, r, end - y - 0.4 * r)
      if (trunk) {
        color.multiplyScalar(0.65)
        limb(x, trunk(0), z, a + 2.4, 0.6 + deposits(), r * 0.54, 0.26, 'branch')
      }
    } else if (deposits() < 0.38 * bar.coarse) {
      // A coarse nose tails off along the flow, leaving the sand spit bare.
      const r = 0.21 + 0.52 * bar.coarse * deposits()
      for (let k = 0; k < 4; k++) {
        const t = k * (r + 0.3), offset = (deposits() - 0.5) * r
        scatterStone(sink, deposits, x + t * Math.cos(tangent) - offset * Math.sin(tangent),
          z + t * Math.sin(tangent) + offset * Math.cos(tangent), r / (1 + k * 0.67), 'cobble')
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
        const radius = 0.108 + len * 0.016
        const lift = altitude(x + dx, z + dz) - y - 0.11 + radius * (0.18 + rng() * 0.18)
        color.setHex(rng() < 0.56 ? 0xbfa88a : 0x80614b)
        const lodged = limb(x, y + 0.11, z, a, len, radius, lift)
        for (let j = 1; j <= 4; j++) {
          const t = (j + 0.65 * rng()) / 6
          const angle = a + (j % 2 ? 1 : -1) * (0.35 + 0.83 * rng())
          const length = len * (0.07 + 0.16 * rng()), rise = rng() * 0.84
          if (lodged) limb(x + dx * t, lodged(t), z + dz * t, angle, length, 0.055, rise, 'branch')
        }
      }
      if (patch + rng() > 0.63) {
        const radius = 0.18 + rng() ** 2 * (0.36 + patch * 0.66)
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
  g.setIndex(
    new T.BufferAttribute(
      positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
      1,
    ),
  )
  return g
}
