import { altitude, bank, noise, random } from '../../land'
import { ecology, freshwaterKind, inland, landAt, shoreGap } from '../../worldsim'
import { nearPier } from '../alpine/footprint'
import { nearSupply } from '../../places/settlements'
import { scatterStone, tone, type Sink } from '../alpine/talus'

/** Metres of bank dressed beside a lake, and beside a stream, whose thickets come close. */
const band = 11, streamBand = 4.5
/** Metres out into the water where stones and reeds still stand clear of it. */
export const wade = 0.55

/** `tx`, `tz` point along the shore, with the land on the left. In the water the distance is 0. */
type Shore = { distance: number, tx: number, tz: number, shelter: number, stream?: boolean }
const empty: Shore = { distance: 0, tx: 0, tz: 0, shelter: 0 }

function shoreAt(x: number, z: number): Shore | undefined {
  const distance = shoreGap(x, z)
  if (distance === undefined || distance > band) return
  const depth = inland(x, z)
  if (depth > wade) return empty
  const stream = freshwaterKind(x, z) !== 'lake' && [-6, 6].every(d => freshwaterKind(x + d, z) !== 'lake' && freshwaterKind(x, z + d) !== 'lake')
  if (stream && distance > streamBand) return
  if (nearPier(x, z) || nearSupply(x, z)) return empty
  // Straight away from the water, by the fall of its depth or the rise of the gap.
  const away = (u: number, v: number) => (shoreGap(u, v) ?? 13) - 2 * inland(u, v)
  const nx = away(x + 1.5, z) - away(x - 1.5, z), nz = away(x, z + 1.5) - away(x, z - 1.5), n = Math.hypot(nx, nz)
  if (n < 1e-3) return empty
  const tx = -nz / n, tz = nx / n
  // Sample wet occupancy on both sides of the tangent at the shore.
  let dry = 0
  for (const t of [-40, -20, 20, 40])
    for (const h of [-10, 10])
      if (!inland(x - tz * distance + tx * t + tz * h, z + tx * distance + tz * t - tx * h)) dry++
  return { distance, tx, tz, shelter: dry / 8, stream }
}

export function lakeMargin(left: number, top: number, size: number) {
  if (!landAt(left + size / 2, top + size / 2)?.hasFreshwater(left - band, top - band, size + 2 * band, 0)) return
  return (x: number, z: number, d: number) => (d > 40 ? shoreAt(x, z) : undefined)
}

type Emit = Sink & {
  brush(x: number, y: number, z: number, h: number, tile: number, rng: () => number): void
  limb(x: number, y: number, z: number, angle: number, length: number, radius: number, rise: number): void
}

type Tint = readonly [number, number, number]
// Linear earth tones, muted to sit among the shaded plants.
const turf: Tint = [0.062, 0.078, 0.030], peat: Tint = [0.034, 0.025, 0.017], wood: Tint = [0.088, 0.062, 0.041]

/**
 * A stone or a clod of turf half sunk in the ground. Its edge may stand in the
 * water, where the shapes of alpine/stone.ts keep to dry cells of the survey.
 */
function lump(out: Emit, rng: () => number, x: number, z: number, r: number, height: number, turn: number, skin: Tint, foot: Tint, rock: boolean) {
  const sides = r > 0.2 ? 7 : 5
  if (out.fits && !out.fits(3 * sides + 1, 5 * sides)) return
  const wide = 0.62 + 0.3 * rng(), ca = Math.cos(turn), sa = Math.sin(turn), y = altitude(x, z)
  const chip = Array.from({ length: sides }, () => rock ? 0.84 + 0.2 * rng() : 0.62 + 0.46 * rng())
  const lean = (rng() - 0.5) * 0.3
  // Negative U asks for the rock shader, and a negative V for a rounded stone.
  const u = rock ? -2 * r : 0, v = rock ? -2 * r : 0
  const rings = [[1, -0.3], [0.88, 0.42], [0.5, 0.86]].map(([reach, up], k) => chip.map((c, i) => {
    const t = (i + 0.24 * k) * 2 * Math.PI / sides, a = Math.cos(t) * reach * c, b = Math.sin(t) * reach * c * wide
    const px = x + (a * ca - b * sa) * r, pz = z + (a * sa + b * ca) * r
    const nx = (a * ca - b * sa / wide) * 0.8, nz = (a * sa + b * ca / wide) * 0.8, ny = Math.max(0.05, up + 0.1), n = Math.hypot(nx, ny, nz)
    const [red, green, blue] = k ? skin : foot
    out.color.setRGB(red, green, blue)
    return out.vertex(px, (k ? y : Math.min(y, altitude(px, pz))) + height * (up + lean * a * +!!k), pz, k ? 0.85 + 0.15 * up : 0.7, u, v, nx / n, ny / n, nz / n)
  }))
  out.color.setRGB(...skin)
  const top = out.vertex(x, y + height, z, 1, u, v, 0, 1, 0)
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    out.indices.push(top, rings[2][j], rings[2][i])
    for (const [upper, lower] of [[2, 1], [1, 0]])
      out.indices.push(rings[lower][j], rings[lower][i], rings[upper][i], rings[lower][j], rings[upper][i], rings[upper][j])
  }
}

/** A bare root that leaves the bank, bends over its lip and trails in the water. */
function root(out: Emit, rng: () => number, x: number, z: number, dx: number, dz: number, length: number) {
  const steps = 4, r = 0.022 + 0.03 * rng(), bow = (rng() - 0.5) * 0.7
  if (out.fits && !out.fits(3 * (steps + 1), 6 * steps)) return
  const start = altitude(x, z) + 0.05
  const water = altitude(x + dx * length, z + dz * length)
  let last: number[] | undefined
  out.color.setRGB(...wood)
  for (let k = 0; k <= steps; k++) {
    const t = k / steps, side = bow * Math.sin(Math.PI * t) * length, thick = r * (1.15 - 0.85 * t)
    const px = x + dx * t * length - dz * side, pz = z + dz * t * length + dx * side
    const py = Math.max(altitude(px, pz) + 0.015, start + (water - start) * t * t + 0.1 * Math.sin(Math.PI * t))
    const ring = [0, 1, 2].map(i => {
      const a = i * 2 * Math.PI / 3 + 0.5, side = Math.cos(a), up = Math.sin(a)
      return out.vertex(px - dz * side * thick, py + up * thick, pz + dx * side * thick, 0.75 + 0.35 * Math.max(0, up), 0, 0, -dz * side, up, dx * side)
    })
    if (last) for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3
      out.indices.push(last[i], last[j], ring[j], last[i], ring[j], ring[i])
    }
    last = ring
  }
}

/** Sedge and horsetail standing in the shallows of a sheltered shore. */
function reeds(out: Emit, rng: () => number, x: number, z: number, depth: number) {
  if (out.fits && !out.fits(8, 4)) return
  const y = altitude(x, z), h = depth + 0.35 + 0.55 * rng(), first = rng() * Math.PI, r = 0.2 + 0.2 * rng()
  out.color.setHex(rng() < 0.6 ? 0x8d9a52 : 0xa99a5c)
  for (const turn of [0, 1.6]) {
    const dx = Math.cos(first + turn) * r, dz = Math.sin(first + turn) * r, lean = (rng() - 0.5) * 0.5
    const card = [[-0.7, 0, 0.012, 0.42], [0.7, 0, 0.238, 0.46], [0.9, 1, 0.238, 1.35], [-0.9, 1, 0.012, 1.5]].map(([s, up, u, value]) =>
      out.vertex(x + dx * s - dz * lean * up, y + h * up, z + dz * s + dx * lean * up, value, 0.25 + u, 0.014 + 0.475 * up))
    out.indices.push(card[0], card[1], card[2], card[0], card[2], card[3])
  }
}

/** Stones as the water sorts them: the large ones lie at its edge, the small ones spread behind. */
function cobbles(out: Emit, rng: () => number, x: number, z: number, shore: Shore, bare: number) {
  const near = 1 - Math.min(1, shore.distance / 5), many = 2 + Math.floor(rng() * (2 + 4 * bare))
  for (let k = 0; k < many; k++) {
    const u = x + (rng() - 0.5) * 3.4, v = z + (rng() - 0.5) * 3.4
    if (bank(u, v) < 1 || inland(u, v) > wade) continue
    const r = 0.06 + rng() ** 2.2 * (0.12 + 0.3 * near)
    const skin = tone(u, v, 0.5, 0.7, rng)
    // The current lays each stone across itself.
    lump(out, rng, u, v, r, r * (0.5 + 0.35 * rng()), Math.atan2(shore.tz, shore.tx) + Math.PI / 2 + (rng() - 0.5), skin, [skin[0] * 0.6, skin[1] * 0.6, skin[2] * 0.6], true)
  }
}

/** The toe of a bank: what stands in the shallows or has just come down into them. */
function dressEdge(out: Emit, rng: () => number, x: number, z: number, shore: Shore) {
  const { distance, tx, tz, shelter } = shore
  const land = ecology(x, z), bare = land?.scree ?? 0, plants = land ? land.canopy + land.willow + land.alder + land.tussock + land.heath : 0
  const depth = inland(x, z), roll = rng(), patch = noise(x / 11 + 3, z / 13)
  if (!shore.stream && shelter > 0.45 && patch > 0.46 && altitude(x, z) < 575 && depth) {
    for (let k = 0; k < 4; k++) {
      const u = x + (rng() - 0.5) * 2.6, v = z + (rng() - 0.5) * 2.6, d = inland(u, v)
      if (d > 0 && d < wade) reeds(out, rng, u, v, d)
    }
    return true
  }
  if (depth) {
    if (roll < 0.3 + 0.4 * bare) cobbles(out, rng, x, z, shore, bare)
    return true
  }
  // Roots and turf bind a grown bank. The water undercuts it, and it slumps.
  if (distance > 1.7 || plants < 0.35 || bare > 0.4) return false
  if (roll < 0.34) {
    for (let k = 0, n = 2 + Math.floor(rng() * 4); k < n; k++) {
      const s = (rng() - 0.5) * 2.4, turn = (rng() - 0.5) * 1.1
      // Off the land and down to the water, which lies to the right.
      const dx = -tz * Math.cos(turn) + tx * Math.sin(turn), dz = tx * Math.cos(turn) + tz * Math.sin(turn)
      root(out, rng, x + tx * s, z + tz * s, dx, dz, distance + 0.35 + rng() * 0.8)
    }
    return true
  }
  if (roll < 0.62) {
    for (let k = 0, n = 1 + Math.floor(rng() * 3); k < n; k++) {
      const s = (rng() - 0.5) * 2.6, down = rng() * (distance + 0.3), r = 0.2 + 0.34 * rng()
      lump(out, rng, x + tx * s - tz * down, z + tz * s + tx * down, r, r * (0.2 + 0.16 * rng()), rng() * 6.3, turf, peat, false)
      // The grass it came down with still grows on it.
      out.color.setHex(rng() < 0.6 ? 0x7f8d4c : 0x9a8d55)
      const u = x + tx * s - tz * down, v = z + tz * s + tx * down
      if (!inland(u, v) && altitude(u, v) < 575) out.brush(u, altitude(u, v) + 0.03, v, 0.22 + 0.25 * rng(), 1, rng)
    }
    return true
  }
  return false
}

export function dressShore(out: Emit, x: number, y: number, z: number, shore: Shore) {
  const { distance, tx, tz, shelter } = shore
  if (!tx && !tz) return
  const edge = random(Math.imul(Math.floor(x * 100), 7043) ^ Math.imul(Math.floor(z * 100), 3067))
  if (dressEdge(out, edge, x, z, shore) || distance > band) return
  const bare = ecology(x, z)?.scree ?? 0
  if (edge() < 0.25 + 0.6 * bare) cobbles(out, edge, x, z, shore, bare)
  if (shore.stream) {
    // Grass and willow shoots hang over a grown bank.
    if (bare < 0.4 && y < 575 && distance > 0.4 && edge() < 0.6) {
      out.color.setHex(edge() < 0.5 ? 0x8c9a58 : 0xb8b48a)
      out.brush(x, y - 0.06, z, 0.3 + 0.5 * edge(), edge() < 0.7 ? 1 : 2, edge)
    }
    return
  }
  if (noise(x / 170 + 7, z / 170) < 0.29) return
  const rng = random(Math.imul(Math.floor(x * 100), 3671) ^ Math.imul(Math.floor(z * 100), 9173))
  const dry = (u: number, v: number) => bank(u, v) > 1 && !inland(u, v)
  if (!dry(x, z)) return
  if (Math.abs(distance - 4.5) < 1.2 && rng() < 0.12 + shelter * 0.36) {
    const length = 3 + rng() * 5
    const end = altitude(x + tx * length, z + tz * length)
    for (let i = 0; i <= 8; i++) {
      const t = i * length / 8
      const u = x + tx * t, v = z + tz * t
      if (!dry(u, v) || Math.abs(altitude(u, v) - y - (end - y) * i / 8) > 0.32) return
      for (const side of [-1, 1])
        if (!dry(u + side * tz, v - side * tx)) return
    }
    const angle = Math.atan2(tz, tx)
    out.color.setHex(0xd6bd97)
    out.limb(x, y + 0.13, z, angle, length, 0.17, end - y)
    if (rng() < 0.53) {
      out.color.setHex(0x503727)
      for (const turn of [-1.4, 0, 1.4])
        out.limb(x, y + 0.12, z, angle + Math.PI + turn, 0.42 + rng() * 0.4, 0.21, rng() * 0.76)
    }
  } else if (distance > 0.7 && rng() < shelter ** 2 && y <= 575) {
    out.color.setHex(0xabb36a)
    for (let i = -2; i <= 2; i++) {
      const t = i * 0.67, h = 0.34 + rng() * 0.46
      const u = x + tx * t, v = z + tz * t
      if (dry(u, v) && dry(u - tz, v + tx) && dry(u + tz, v - tx))
        out.brush(u, altitude(u, v) - 0.05, v, h, 1, rng)
    }
  } else if (distance < 11 && rng() > shelter) {
    const dryFootprint = (cx: number, cz: number, rad: number) => {
      if (!dry(cx, cz)) return false
      const reach = rad * 1.25
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4
        if (!dry(cx + Math.cos(a) * reach, cz + Math.sin(a) * reach)) return false
      }
      return true
    }
    // Sculpted Sierra-style granite shore boulders on dry rocky points,
    // flanked by smaller cobbles so the waterline reads as physical rock.
    if (distance >= 2.2 && distance < 7.8 && rng() < 0.22) {
      const r = 0.65 + rng() * 0.85
      if (dryFootprint(x, z, r)) {
        scatterStone(out, rng, x, z, r, 'boulder')
        for (const s of [-1, 1]) {
          const u = x + tx * s * (r + 0.45) + tz * (rng() - 0.5) * 0.6
          const v = z + tz * s * (r + 0.45) - tx * (rng() - 0.5) * 0.6
          const cr = 0.18 + rng() * 0.28
          if (dryFootprint(u, v, cr)) scatterStone(out, rng, u, v, cr, 'cobble')
        }
        return
      }
    }
    for (const t of [0, 1, -1]) {
      const u = x + tx * t, v = z + tz * t
      const cr = t ? 0.09 + rng() * 0.15 : 0.23 + rng() * 0.43
      if (dryFootprint(u, v, cr)) scatterStone(out, rng, u, v, cr, 'cobble')
    }
  }
}
