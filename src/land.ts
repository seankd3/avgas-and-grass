import { elevation, region, inland, ruggedness } from './worldsim.ts'
import { massif as divide } from './env/alpine/divide.ts'
export { ecology, worldReady } from './worldsim.ts'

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
  staked = false,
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
    // Staked by the pilot in the field (src/build/strips.ts): flown to and landed on like any
    // other strip, but the surveyed terrain under it is never regraded.
    staked,
    sin: Math.sin(heading),
    cos: Math.cos(heading),
  }
}
/** A strip the pilot staked out where the ground was already fit to land on. */
export const stakedStrip = (name: string, surface: Surface, x: number, z: number, length: number, width: number, y: number, headingRad: number) =>
  strip(name, 'bush strip', surface, x, z, length, width, y, (headingRad * 180) / Math.PI, false, true)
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
export function localPoint(s: Pick<Strip, 'x' | 'z' | 'cos' | 'sin'>, across: number, along: number) {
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
export function approach(x: number, z: number, radius = 0) {
  return strips.some((s) => {
    if (s.staked) return false
    const dx = x - s.x,
      dz = z - s.z
    return (
      Math.abs(dx * s.cos + dz * s.sin) < 62 + radius &&
      Math.abs(dz * s.cos - dx * s.sin) < s.length / 2 + 440 + radius
    )
  })
}

// The tidal channels share sea level. Each head forks into a narrowing
// main stem and a smaller creek. Their end basins are also the reference
// points for the hanging valleys, ice tongues and cataracts.
const sin = Math.sin
const lowerRiver = (z: number) =>
  258 +
  110 * sin(z * 0.0046 + 1.3) +
  61 * sin(z * 0.009) +
  34 * smooth(165, 32, Math.abs(z + 2245)) +
  smooth(3600, 8500, Math.abs(z)) * 640 * sin(z / 1540)
const lowerWidth = (z: number) =>
  62 + 23 * Math.cos(z * 0.007) + smooth(5900, 13800, z) * (1450 + 470 * sin(z / 800))
export const braidAxis = { x: -8700, swing: 530, period: 850, rise: [-800, 2200], fall: [5200, 10000] } as const
export const braidMouth = { start: 9600, end: 16000, widen: 860 } as const
export const braids = [
  { offset: 330, amp: 175, period: 345, half: 97 },
  { offset: -305, amp: -166, period: 490, half: 67 },
  { offset: -175, amp: 100, period: 510, half: 39 },
] as const
const westernRiver = (z: number) => braidAxis.x + braidAxis.swing * sin(z / braidAxis.period)
export const easternRiver = (z: number) => 8780 + 610 * sin((z + 8000) / 930) + 102 * sin(z / 190)

export type Source = {
  kind: 'falls' | 'lake' | 'glacier'
  x: number
  z: number
  radius: number
  rise: number
}

function watershed(join: number, center: number, width: number, main: Source, fork: Source) {
  return { join, center, width, main, fork }
}
const central = watershed(
  -16800,
  lowerRiver(-16800),
  lowerWidth(-16800),
  { kind: 'falls', x: 355, z: -17780, radius: 151, rise: 159 },
  { kind: 'lake', x: 1540, z: -18350, radius: 293, rise: 0 },
)
const western = watershed(
  -14300,
  westernRiver(-14300),
  97,
  { kind: 'lake', x: -7820, z: -16500, radius: 389, rise: 0 },
  { kind: 'falls', x: -9060, z: -15720, radius: 153, rise: 123 },
)
const eastern = watershed(
  -7410,
  easternRiver(-7410),
  74,
  { kind: 'glacier', x: 9070, z: -8690, radius: 157, rise: 108 },
  { kind: 'glacier', x: 8270, z: -9020, radius: 97, rise: 82 },
)
export const watersheds = [central, western, eastern]
export const headwaters = watersheds.flatMap((w) => [w.main, w.fork])

type Watershed = typeof central
export function creek(w: Watershed, source: Source, z: number) {
  const t = clamp((w.join - z) / (w.join - source.z))
  const bend = w.main === source ? 1 : -1
  const x =
    blend(w.center, source.x, t) +
    bend * sin(Math.PI * t) * (85 * sin(t * 9.7 + w.center) + 31 * sin(t * 22) + 14 * sin(t * 42))
  const width =
    blend(w.width, w.main === source ? 28 : 25, smooth(0, 0.97, t)) *
    (1 + 0.16 * sin(t * 31) * sin(t * Math.PI)) *
    (source === w.fork ? 1 - 0.23 * smooth(0, 0.19, t) : 1)
  // Ease the two banks out along the incoming bend, so the confluence
  // doesn't kink where the downstream curve hands over to the branches.
  if (z > w.join - 125) {
    const downstream = w === central ? lowerRiver : w === western ? westernRiver : easternRiver
    const f = smooth(w.join, w.join - 125, z)
    return {
      x: blend(downstream(z), x, f),
      width: blend(w === central ? lowerWidth(z) : w.width, width, f),
    }
  }
  return { x, width }
}

export const river = (z: number) =>
  z < central.join ? creek(central, central.main, z).x : lowerRiver(z)
export const waterWidth = (z: number) =>
  z < central.join ? creek(central, central.main, z).width : lowerWidth(z)

function basinRim(source: Source, x: number, z: number) {
  const u = x - source.x, v = z - source.z
  const stretch = source.kind === 'lake' ? 0.52 : 0.81
  const radial = Math.sqrt(u * u * stretch + (v + 0.18 * u) * (v + 0.18 * u))
  const ripple =
    radial < source.radius * 2
      ? smooth(2, 1.2, radial / source.radius) *
        Math.min(1, Math.abs(u) * 0.016) *
        (noise(x / 84, z / 103) - 0.5)
      : 0
  return radial - source.radius + ripple * source.radius * 0.48
}

function headBank(w: Watershed, x: number, z: number) {
  function branch(source: Source) {
    const c = creek(w, source, z)
    const channel = Math.abs(x - c.x) - c.width
    const v = z - source.z
    // Lobed tarn or plunge pool. End the narrowing ribbon deep inside
    // the pool, so the exposed shoreline is entirely the basin contour.
    const rim = basinRim(source, x, z)
    if (source.kind === 'glacier' && v > 0 && z < w.join) {
      // Gravel islands separate two threads of meltwater, rejoining the
      // trunk at both the fan toe and the pool above it.
      const t = (w.join - z) / (w.join - source.z)
      const spread = smooth(0.08, 0.4, t) * smooth(0.88, 0.57, t)
      const side = source === w.main ? 1 : -1
      const braid =
        Math.abs(x - c.x - side * spread * (114 + 30 * sin(z * 0.019))) -
        Math.max(15, c.width * 0.45)
      return Math.min(channel, braid, rim)
    }
    return Math.min(rim, Math.max(channel, -v))
  }
  return Math.min(branch(w.main), branch(w.fork))
}

// The headwall drains a hanging snowfield. Only the navigable pool and
// channel are tidal. The higher cascade follows the rock surface.
export function feeder(source: Source, above: number) {
  return source.x + smooth(48, 286, above) * (38 * sin(above / 86) + 13 * sin(above / 33))
}

export const glacierAxis = (z: number) => 8700 + 380 * sin((z + 13200) / 1950)
export function ice(x: number, z: number) {
  const lateral = Math.abs(x - glacierAxis(z)) + 185 * noise(x / 540, z / 720)
  const base = smooth(-7350, -9700, z) * smooth(1150, 630, lateral) * smooth(-26200, worldBounds.minZ, z)
  if (z >= eastern.join) return base
  for (const source of headwaters) {
    const above = source.z - source.radius - z
    if (!source.rise || above < 26 || above > 980 || Math.abs(x - source.x) > 495) continue
    const width = 42 + smooth(96, 580, above) * 284
    const toe = source.kind === 'glacier' ? 30 : 226
    const tongue =
      smooth(toe, toe + 106, above) *
      smooth(980, 690, above) *
      smooth(width + 77, width - 17, Math.abs(x - feeder(source, above)))
    return Math.max(base, tongue)
  }
  return base
}

export function barren(x: number, z: number) {
  // Off-chart forest is projected into the terrain instead of placing
  // individual obstacles, brush and transparent crown cards past the edge.
  if (Math.abs(x) > worldBounds.maxX || Math.abs(z) > worldBounds.maxZ) return true
  if (region && inland(x, z) > 0.05) return true
  if (z >= eastern.join) return false
  if (ice(x, z) > 0.21) return true
  return headwaters.some((source) => {
    const above = source.z - source.radius - z
    return (
      source.rise > 0 && above >= -185 && above < 430 && Math.abs(x - feeder(source, above)) < 135
    )
  })
}
export function braidCenters(z: number) {
  const spread = smooth(braidAxis.rise[0], braidAxis.rise[1], z) * smooth(braidAxis.fall[1], braidAxis.fall[0], z)
  const center = blend(westernRiver(z), braidAxis.x, spread)
  return braids.map((b) => center + spread * (b.offset + b.amp * sin(z / b.period)))
}

export function bank(x: number, z: number) {
  const shore = surveyBank(x, z)
  if (z <= worldBounds.maxZ && (x >= worldBounds.minX || z < 12000)) return shore
  // Leave a navigable-looking strait beyond the southern coast and Cape
  // Seal. Oblique island chains rise out of the gulf beyond it. The same
  // signed coast is used for water clipping, strand colour and currents.
  const reach = Math.max(z - worldBounds.maxZ, worldBounds.minX - x)
  const strait = reach - 1750 + 750 * sin(x / 1730 + z / 1350)
  const u = (x + 0.48 * z) / 4360, v = (z - 0.36 * x) / 2390
  const land = 5200 * (noise(u, v) - 0.46) + 1050 * (noise(3.4 * u, 2.8 * v) - 0.5)
  return Math.max(shore, Math.min(strait, land))
}

function loonShore(x: number, z: number) {
  return (
    (Math.sqrt(((x + 8920) / 2130) ** 2 + ((z + 4650) / 3660) ** 2) - 1) * 2130 +
    320 * (noise(x / 920, z / 710) - 0.5) +
    84 * sin(z / 350)
  )
}

// Tidal lakes share the channel datum, but freeze independently of flowing water.
// Include the dry shoreline rim (up to 120 m, where closer to the lake than any braid)
// so spring flood stage does not raise a water ring around tidal lakes and winter
// shorelines remain walkable across the 0..0.1 m margin.
export function tidalLake(x: number, z: number) {
  if (x < -2500 && z >= western.join) {
    const lake = loonShore(x, z)
    if (lake <= 0) return true
    if (lake < 120) {
      const [east, west, middle] = braidCenters(z)
      const braided = Math.min(Math.abs(x - east) - braids[0].half, Math.abs(x - west) - braids[1].half, Math.abs(x - middle) - braids[2].half)
      if (lake < braided) return true
    }
    return false
  }
  for (const w of watersheds) {
    for (const source of [w.main, w.fork]) {
      if (source.kind !== 'lake') continue
      const u = x - source.x, v = z - source.z
      if (Math.abs(u) > source.radius * 2 + 120 || Math.abs(v) > source.radius * 1.2 + 120) continue
      const rim = basinRim(source, x, z)
      if (rim <= 0) return true
      if (rim < 120) {
        // Keep flowing headwater outlet creeks classified as river, not lake.
        const c = creek(w, source, z)
        const outlet = Math.max(Math.abs(x - c.x) - c.width, -v)
        if (rim < outlet) return true
      }
    }
  }
  return false
}

function surveyBank(x: number, z: number) {
  const trunk =
    z < central.join ? headBank(central, x, z) : Math.abs(x - lowerRiver(z)) - lowerWidth(z)
  if (Math.abs(x) < 2500 && z < 7100) return trunk
  const coast = 17500 + 1400 * sin(x / 2700) + 490 * sin(x / 670) - z
  // The bay behind Cape Seal, closed by a ragged headland to the east.
  const cape = Math.max(
    -14520 - x + 36 * sin((z - 15800) / 360) +
      smooth(420, 1100, Math.abs(z - 15800)) * (250 * sin(z / 430) + 120 * sin(z / 170)),
    14100 - z + 460 * sin(x / 810),
    x + 3700 + 610 * sin(z / 790) + 230 * sin(z / 270 + 1),
  )
  if (x < -2500) {
    const lake = loonShore(x, z)
    if (z < western.join) return Math.min(trunk, headBank(western, x, z))
    const [east, west, middle] = braidCenters(z)
    const braided = Math.min(
      Math.abs(x - east) - braids[0].half,
      Math.abs(x - west) - braids[1].half,
      Math.abs(x - middle) - braids[2].half,
    )
    return Math.min(coast, cape, lake, trunk, braided - smooth(braidMouth.start, braidMouth.end, z) * braidMouth.widen)
  }
  if (z < eastern.join) return Math.min(trunk, headBank(eastern, x, z))
  return Math.min(coast, trunk, Math.abs(x - easternRiver(z)) - 74 - 980 * smooth(10300, 17400, z))
}

// Fracture long, warped watersheds into spurs. Smaller creases die away
// toward the valley floor, leaving fans rather than needles in the flats.
export function relief(x: number, z: number, octaves = 7) {
  let u = x / 2490 + noise(x / 1060, z / 970) * 0.32
  let v = z / 2040 + noise(z / 980, x / 1240) * 0.29
  let ridges = 0,
    weight = 1,
    amplitude = 1
  for (let i = 0; i < octaves; i++) {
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

// Beyond the surveyed valleys the divide's profile continues into foothills
// and offshore islands. Vary the width of the transition so the first
// summit doesn't trace a square around the chart.
const divideOps = { blend, noise, relief, smooth }

function exterior(x: number, z: number, shore: number, distance: number) {
  if (shore <= 0) return Math.max(-26, shore * 0.16)
  const massif = divide(x, z, distance, divideOps)
  const mass = massif * smooth(0, 2100, shore) + Math.min(shore * 0.16, 16)
  const blendWidth = 1550 + 2500 * noise(x / 2780, z / 2600)
  if (distance >= blendWidth) return mass
  return blend(ground(x, z, shore), mass, smooth(0, blendWidth, distance))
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
  const valley = blend(Math.min(d * 0.16, 4), floor, smooth(12, 96 + 154 * smooth(0, 500, home), d))
  if (z < eastern.join) {
    for (const source of headwaters) {
      if (!source.rise) continue
      const xOffset = x - source.x
      const above = source.z - source.radius - z
      if (above < -152 || above > 1050 || Math.abs(xOffset) > 546) continue
      const apron =
        smooth(-152, -21, above) * smooth(1050, 600, above) * smooth(546, 180, Math.abs(xOffset))
      const cliff = smooth(6, 49 + smooth(26, 120, Math.abs(xOffset)) * 48 * detail, d)
      const sides =
        smooth(21, 231, Math.abs(xOffset)) * (72 + 183 * noise(x / 167, z / 131)) +
        smooth(26, 126, Math.abs(xOffset)) * 48 * noise(x / 64, z / 66)
      const slot = Math.abs(x - feeder(source, above))
      const chute = smooth(29, 8, slot) * smooth(46, 90, above) * smooth(490, 350, above)
      const gorge = (source.rise + sides + Math.max(0, above - 46) * 0.39 - 7 * chute) * cliff
      return blend(valley, Math.max(Math.min(d * 0.16, 1), gorge + detail * cliff * 5), apron)
    }
  }
  return valley
}
// Contact is with the water surface. Terrain meshes use the underlying bed.
export function contactHeight(x: number, z: number) {
  const y = altitude(x, z)
  return region && y > 0 ? y + inland(x, z) : y
}

// Buttresses, broken ribs and cliff bands on steep rock, below what the 20 m
// survey can hold. `crag` runs from 0 on easy ground to 1 on a face. Turn each
// octave off the last so the lattice of the noise never lines up.
const rib = (u: number, v: number) => 1 - Math.abs(2 * noise(u, v) - 1)
function crags(x: number, z: number, y: number, crag: number) {
  const bend = 9 * (noise(x / 47, z / 53) - 0.5)
  const u = 0.8 * x + 0.6 * z, v = 0.8 * z - 0.6 * x
  const face = crag * crag
  // Great ribs run out from the wall with gullies between them. The smaller
  // rock is roughest along their crests and scoured smooth in the gullies.
  const buttress = rib((0.96 * x - 0.28 * z + 3 * bend) / 151, (0.28 * x + 0.96 * z - 2 * bend) / 137)
  const broken = 0.45 + 1.1 * buttress
  let out = 34 * face * (buttress - 0.55) + crag * broken * (
    12 * (rib((x + bend) / 39, (z - bend) / 43) - 0.55) +
    5 * (rib((u - bend) / 15, (v + bend) / 17) - 0.55) +
    1.8 * (rib((0.28 * x - 0.96 * z) / 6.1, (0.96 * x + 0.28 * z) / 5.7) - 0.55))
  if (face > 0.02) {
    // Hard beds stand as bands of cliff with a ledge of rubble above each.
    // They pinch out sideways and wander, so no contour runs far.
    const thick = 39
    const level = (y + out + 90 * noise(x / 330, z / 290) + 0.21 * x - 0.13 * z) / thick
    // Thick and thin beds alternate unevenly.
    const h = level + 0.34 * Math.sin(2.3 * level) + 0.2 * Math.sin(5.1 * level + 1.3)
    const f = h - Math.floor(h)
    const strong = face * smooth(0.38, 0.72, noise(x / 97 + 3.7 * Math.floor(h), z / 89))
    out += 0.6 * thick * strong * (smooth(0.42, 0.86, f) - f)
  }
  return out
}

// The waterfalls launch from the surveyed lip, so leave its rock exactly as surveyed.
export function clearOfFalls(x: number, z: number) {
  if (z >= eastern.join) return 1
  let clear = 1
  for (const source of headwaters) {
    if (!source.rise) continue
    const above = source.z - source.radius - z
    if (above < -152 || above > 1050) continue
    clear = Math.min(clear, smooth(230, 480, Math.abs(x - source.x)))
  }
  return clear
}

export function altitude(x: number, z: number) {
  const d = region && Math.abs(x) < 21600 && Math.abs(z) < 21600 && !region.nearTide(x, z)
    ? Infinity : bank(x, z)
  const edge = worldBounds.maxX - Math.max(Math.abs(x), Math.abs(z))
  if (edge < 0) return exterior(x, z, d, -edge)
  if (region && d > 8 && edge > 0) {
    // Preserve the exact grading of the apron, runways and final approaches.
    // The lattice already contains those earthworks at 20 m spacing.
    let weight = smooth(8, 40, d) * smooth(0, 400, edge)
    for (const s of strips) {
      if (s.staked || Math.abs(x - s.x) > 1400 || Math.abs(z - s.z) > 1550) continue
      const dx = x - s.x, dz = z - s.z
      const across = Math.abs(dx * s.cos + dz * s.sin)
      const end = Math.abs(dz * s.cos - dx * s.sin) - s.length / 2
      weight *= smooth(0, 120, Math.max(across - 92, end - 780))
    }
    const depth = inland(x, z)
    const h = elevation(region, x, z, depth)
    const detail = (noise(x / 13, z / 13) - 0.5) * (0.08 + 1.6 * smooth(80, 800, h))
    const rock = depth ? undefined : ruggedness(region, x, z)
    const y = Math.max(0.05, h + (depth ? 0 : detail) + (rock ? rock.rise + (rock.crag ? crags(x, z, h, rock.crag) * clearOfFalls(x, z) : 0) : 0))
    if (weight === 1) return y
    return blend(graded(x, z, d === Infinity ? bank(x, z) : d), y, weight)
  }
  return graded(x, z, d)
}

function graded(x: number, z: number, d: number) {
  let y = ground(x, z, d)
  for (const s of strips) {
    const dx = x - s.x,
      dz = z - s.z
    if (s.staked || Math.abs(dx) > 1400 || Math.abs(dz) > 1550) continue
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
