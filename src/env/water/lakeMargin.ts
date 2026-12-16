import { altitude, bank, braidCenters, clamp, noise, random, strips } from '../../land'
import { inland, region } from '../../worldsim'
import { scatterStone, type Sink } from '../alpine/talus'

const lodge = strips.find(s => s.type === 'lodge')!
const band = 16

type Shore = { distance: number, tx: number, tz: number, shelter: number }
const empty: Shore = { distance: 0, tx: 0, tz: 0, shelter: 0 }

function loon(x: number, z: number, d: number): Shore | undefined {
  if (d > band || d < 0) return
  // Where the western stem enters and leaves the lake, bank is the
  // minimum of the two fields. Leave the entire channel collar alone.
  if (braidCenters(z).some(c => Math.abs(x - c) < 130)) return
  const across = (x - lodge.x) * lodge.cos + (z - lodge.z) * lodge.sin
  const along = (z - lodge.z) * lodge.cos - (x - lodge.x) * lodge.sin
  // The pier follows the lodge centreline, with fingers out to +11 m.
  if (across > 30 && across < 470 && along > -13 && along < 23) return empty
  const gx = bank(x + 2, z) - bank(x - 2, z)
  const gz = bank(x, z + 2) - bank(x, z - 2)
  const scale = Math.hypot(gx, gz)
  if (scale < 0.5) return empty
  const tx = -gz / scale, tz = gx / scale
  // On a sheltered arc both ends of the tangent run back onto land.
  const bend = bank(x + tx * 120, z + tz * 120) + bank(x - tx * 120, z - tz * 120) - 2 * d
  return { distance: d * 4 / scale, tx, tz, shelter: clamp(0.5 + bend / 20) }
}

// A lake node contributes positive bilinear depth throughout its four
// adjoining 20 m cells. Measure to their union, not to the nearest node.
function surveyShore(left: number, top: number, size: number) {
  if (!region?.hasFreshwater(left, top, size, 0)) return
  const width = Math.sqrt(region.water.length)
  const origin = (width - 1) / 2
  const nodes: { x: number, z: number, stream: boolean }[] = []
  for (let v = Math.ceil((top - 40) / 20); v * 20 <= top + size + 40; v++) {
    for (let u = Math.ceil((left - 40) / 20); u * 20 <= left + size + 40; u++) {
      if (Math.max(Math.abs(u), Math.abs(v)) > origin) continue
      const code = region.water[(v + origin) * width + u + origin]
      if (code && code < 255) nodes.push({ x: u * 20, z: v * 20, stream: code > 220 })
    }
  }
  if (!nodes.some(n => !n.stream)) return
  return (x: number, z: number): Shore | undefined => {
    let distance = band, dx = 0, dz = 0
    for (const n of nodes) {
      const a = x - n.x, b = z - n.z
      if (Math.abs(a) > 40 || Math.abs(b) > 40) continue
      if (n.stream) return
      const u = a - clamp(a, -20, 20), v = b - clamp(b, -20, 20)
      const r = Math.hypot(u, v)
      if (r < distance) {
        distance = r
        dx = u
        dz = v
      }
    }
    if (distance === band) return
    if (distance < 1 || inland(x, z)) return empty
    const tx = -dz / distance, tz = dx / distance
    // Sample wet occupancy on both sides of the tangent at the cut.
    let dry = 0
    for (const t of [-40, -20, 20, 40])
      for (const h of [-10, 10])
        if (!inland(x - dx + tx * t + tz * h, z - dz + tz * t - tx * h)) dry++
    return { distance, tx, tz, shelter: dry / 8 }
  }
}

export function lakeMargin(left: number, top: number, size: number) {
  const x = left + size / 2, z = top + size / 2
  const nearLoon = Math.abs(x + 8920) <= 2400 + size / 2 && Math.abs(z + 4650) <= 4140 + size / 2
    && Math.abs(bank(x, z)) < size * 1.2 + band
  const survey = surveyShore(left, top, size)
  if (!nearLoon && !survey) return
  return (x: number, z: number, d: number) =>
    d > 40 ? survey?.(x, z) : nearLoon ? loon(x, z, d) : undefined
}

type Emit = Sink & {
  brush(x: number, y: number, z: number, h: number, tile: number, rng: () => number): void
  limb(x: number, y: number, z: number, angle: number, length: number, radius: number, rise: number): void
}

export function dressShore(out: Emit, x: number, y: number, z: number, shore: Shore) {
  const { distance, tx, tz, shelter } = shore
  if (distance < 1 || distance > band || noise(x / 170 + 7, z / 170) < 0.29) return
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
  } else if (distance > 2.5 && rng() < shelter ** 2 && y <= 575) {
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
