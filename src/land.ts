export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi))
export const blend = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
const hash = (x: number, z: number) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}
export function noise(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    a = smooth(0, 1, x - i),
    b = smooth(0, 1, z - j)
  return blend(
    blend(hash(i, j), hash(i + 1, j), a),
    blend(hash(i, j + 1), hash(i + 1, j + 1), a),
    b,
  )
}
export function apron(x: number, z: number) {
  return Math.max(Math.abs(x + 44) - 41, Math.abs(z + 5) - 71)
}

export const worldBounds = { minX: -22000, maxX: 22000, minZ: -22000, maxZ: 22000 } as const

type Surface = 'gravel' | 'grass' | 'sand' | 'ice' | 'rock'
function strip(
  name: string,
  type: string,
  surface: Surface,
  x: number,
  z: number,
  length: number,
  width: number,
  y: number,
  degrees: number,
  oneWay = false,
) {
  // Clockwise from -Z in radians, matching Plane.heading.
  const heading = (degrees * Math.PI) / 180
  return {
    name,
    type,
    surface,
    x,
    z,
    length,
    width,
    y,
    heading,
    oneWay,
    sin: Math.sin(heading),
    cos: Math.cos(heading),
  }
}
export type Strip = ReturnType<typeof strip>
export const strips = [
  strip('Spruce Creek', 'base', 'gravel', 0, -190, 500, 34, 8, 0),
  strip('Otter Bar', 'outpost', 'gravel', 110, -2470, 410, 36, 3.8, 0),
  strip('Tamarack', 'village', 'gravel', 460, 8620, 690, 36, 33, -6),
  strip('Copper Jack', 'mine', 'rock', -7700, -11300, 430, 29, 591, 12),
  strip('Loon Lake', 'lodge', 'grass', -11250, -4750, 465, 26, 6, 5),
  strip('Split Tail', 'sandbar', 'sand', -8700, 3500, 360, 30, 1.35, 4),
  strip('Blue Tongue', 'glacier', 'ice', 8700, -13200, 540, 50, 1050, -9),
  strip('Needle Pass', 'mountain', 'rock', 2950, -9400, 285, 22, 857, 14, true),
  strip('Cape Seal', 'beach', 'sand', -14600, 15800, 620, 35, 1.6, -4),
  strip('Last Light', 'homestead', 'grass', 14200, 6100, 390, 24, 48, 10),
]
export function localPoint(s: Strip, across: number, along: number) {
  return { x: s.x + across * s.cos - along * s.sin, z: s.z + across * s.sin + along * s.cos }
}
export function stripDistance(s: Strip, x: number, z: number) {
  const dx = x - s.x,
    dz = z - s.z
  return Math.max(
    Math.abs(dx * s.cos + dz * s.sin) - s.width / 2,
    Math.abs(dz * s.cos - dx * s.sin) - s.length / 2,
  )
}
export function runway(x: number, z: number) {
  return strips.find((s) => stripDistance(s, x, z) < 0)
}
export function approach(x: number, z: number) {
  return strips.some((s) => {
    const dx = x - s.x,
      dz = z - s.z
    return (
      Math.abs(dx * s.cos + dz * s.sin) < 62 &&
      Math.abs(dz * s.cos - dx * s.sin) < s.length / 2 + 440
    )
  })
}

// All connected tidal water uses sea level, including the original river.
// Signed distances also drive the intertidal gravel and the willow line.
const sin = Math.sin
export const river = (z: number) =>
  258 +
  110 * sin(z * 0.0046 + 1.3) +
  61 * sin(z * 0.009) +
  34 * smooth(165, 32, Math.abs(z + 2245)) +
  smooth(3600, 8500, Math.abs(z)) * 640 * sin(z / 1540)
export const waterWidth = (z: number) =>
  62 + 23 * Math.cos(z * 0.007) + smooth(5900, 13800, z) * (1450 + 470 * sin(z / 800))
const glacierAxis = (z: number) => 8700 + 380 * sin((z + 13200) / 1950)
export function ice(x: number, z: number) {
  const lateral = Math.abs(x - glacierAxis(z)) + 185 * noise(x / 540, z / 720)
  return smooth(-7350, -9700, z) * smooth(1150, 630, lateral)
}
export function bank(x: number, z: number) {
  const trunk = Math.max(Math.abs(x - river(z)) - waterWidth(z), -16900 - z)
  if (Math.abs(x) < 2500 && z < 7100) return trunk
  const coast = 17500 + 1400 * sin(x / 2700) + 490 * sin(x / 670) - z
  const cape = Math.max(-14520 - x + 36 * sin((z - 15800) / 360), 14100 - z + 460 * sin(x / 810))
  if (x < -2500) {
    const lake =
      (Math.sqrt(((x + 8920) / 2130) ** 2 + ((z + 4650) / 3660) ** 2) - 1) * 2130 +
      320 * (noise(x / 920, z / 710) - 0.5) +
      84 * sin(z / 350)
    const spread = smooth(-800, 2200, z) * smooth(10000, 5200, z)
    const center = -8700 + (1 - spread) * 530 * sin(z / 850)
    const braids = Math.min(
      Math.abs(x - center - spread * (330 + 175 * sin(z / 345))) - 97,
      Math.abs(x - center + spread * (305 + 166 * sin(z / 490))) - 67,
      Math.abs(x - center - spread * (100 * sin(z / 510) - 175)) - 39,
    )
    return Math.min(
      coast,
      cape,
      lake,
      trunk,
      Math.max(-14700 - z, braids - smooth(9600, 16000, z) * 860),
    )
  }
  const melt = Math.abs(x - 8780 - 610 * sin((z + 8000) / 930) - 102 * sin(z / 190))
  return Math.min(coast, trunk, Math.max(-7550 - z, melt - 74 - 980 * smooth(10300, 17400, z)))
}

// Fracture long, warped watersheds into spurs. Smaller creases die away
// toward the valley floor, leaving fans rather than needles in the flats.
function relief(x: number, z: number) {
  let u = x / 2490 + noise(x / 1060, z / 970) * 0.32
  let v = z / 2040 + noise(z / 980, x / 1240) * 0.29
  let ridges = 0,
    weight = 1,
    amplitude = 1
  for (let i = 0; i < 7; i++) {
    const ridge = 1 - Math.abs(noise(u, v) * 2 - 1)
    ridges += amplitude * ridge * ridge * weight
    weight = clamp(ridge * 1.35)
    const next = 1.66 * u - 1.23 * v + 14
    v = 1.23 * u + 1.66 * v + 7
    u = next
    amplitude *= 0.49
  }
  return ridges
}

function ground(x: number, z: number, d: number) {
  if (d <= 0) return Math.max(-26, d * 0.16)
  const home = Math.max(Math.abs(x - 90) - 490, Math.abs(z + 1200) - 2040)
  const detail = noise(x / 64, z / 64)
  let floor =
    6 +
    detail * 3 +
    smooth(42, 290, Math.abs(x - 50)) * (noise(x / 175, z / 175) * 56 + noise(x / 45, z / 45) * 5)
  if (home > 0) {
    const north = smooth(10400, -14700, z)
    const upland = smooth(14000, 3300, z) * smooth(16400, 9800, x)
    const passes = Math.min(
      Math.abs(z + 3250 + 770 * sin(x / 1730)),
      Math.abs(z - 2940 + 1210 * sin(x / 2110)),
    )
    const barrier = 0.28 + 0.72 * smooth(140, 2400, passes)
    const rise =
      Math.min(Math.max(0, d - 115), home, 3500) *
      (1 - 0.92 * smooth(9600, 15400, x) * smooth(-900, 4600, z))
    const ridge = rise * (0.013 + upland * barrier * (0.07 + north * 0.23))
    const flats = 4 + 14 * noise(x / 420, z / 420) + detail * 2 + 35 * noise(x / 1700, z / 1310)
    floor = blend(floor, flats, smooth(0, 530, home))
    if (rise > 0) floor += ridge * (0.37 + 0.55 * noise(x / 1350, z / 1690) + relief(x, z))
    if (z < -7350 && x > 6800 && x < 10600) {
      const axis = x - glacierAxis(z)
      const tongue = 1050 - (z + 13200) * 0.18 + 0.00012 * axis * axis
      floor = blend(floor, tongue + 13 * noise(x / 370, z / 190) + detail * 3, ice(x, z))
    }
    // Outwash gravel ridges between the shifting western channels.
    const delta =
      smooth(900, 490, Math.abs(x + 8700)) * smooth(-650, 1900, z) * smooth(7750, 5400, z)
    floor = blend(floor, 1 + detail * 2 + noise(x / 87, z / 375) * 2, delta)
  }
  return blend(Math.min(d * 0.16, 4), floor, smooth(12, 96 + 154 * smooth(0, 500, home), d))
}
export function altitude(x: number, z: number) {
  const d = bank(x, z)
  let y = ground(x, z, d)
  for (const s of strips) {
    const dx = x - s.x,
      dz = z - s.z
    if (Math.abs(dx) > 1400 || Math.abs(dz) > 1550) continue
    let distance = stripDistance(s, x, z)
    if (s === strips[0]) distance = Math.min(apron(x, z), distance)
    if (s === strips[0] || s === strips[1]) {
      y = blend(s.y, y, smooth(8, 64, distance))
      continue
    }
    const along = dz * s.cos - dx * s.sin,
      across = Math.abs(dx * s.cos + dz * s.sin)
    const end = Math.abs(along) - s.length / 2
    // Grade the bench out into the hillside. Leave one steep headwall at Needle Pass.
    const bench = s.y > 200
    const margin = Math.max(37, (Math.abs(s.sin) * s.length) / 2 + 5)
    const slope = s.surface === 'sand' ? 104 : bench ? 680 : 510
    // Cap the slope of cuts on the approaches and ease their sides into
    // natural saddles. Don't dam an adjacent channel with the earthworks.
    const shore = smooth(-2, 25, d)
    y = blend(y, s.y, (1 - smooth(margin, slope, distance)) * shore)
    if (!s.oneWay || along > 0) {
      const final = smooth(bench ? 560 : 345, 42, across) * smooth(1080, 760, end)
      y = blend(
        y,
        Math.min(y, s.y + Math.max(0, end) * 0.05 + Math.max(0, across - 25) * 0.42),
        final,
      )
    }
  }
  return y
}
