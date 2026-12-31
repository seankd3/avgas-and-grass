import survey from './survey.json'
import { townGap } from './clearings'
import { chartDepth, elevation, farHeight, farIce, glacierCover, homeRegion, inland, landAt, region, ruggedness, shoreDistance, wayGap, type Region } from './worldsim'
export { ecology, worldReady } from './worldsim'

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

// Home sits at the origin, with 22 km of land on every side that the game always
// holds in detail. Elsewhere the detail follows the player (worldsim.ts).
export const surveyLimit = 22000
const { west, north, cols, rows, cell } = survey.map
export const worldBounds = {
  minX: west + 1000, maxX: west + cols * cell - 1000,
  minZ: north + 1000, maxZ: north + rows * cell - 1000,
}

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
  outlying = false,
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
    /** Beyond home. Its yard is graded with it, for nobody surveyed the ground before the yard was built. */
    outlying,
    sin: Math.sin(heading),
    cos: Math.cos(heading),
  }
}
/** A strip the pilot staked out where the ground was already fit to land on. */
export const stakedStrip = (name: string, surface: Surface, x: number, z: number, length: number, width: number, y: number, headingRad: number) =>
  strip(name, 'bush strip', surface, x, z, length, width, y, (headingRad * 180) / Math.PI, false, true)
export type Strip = ReturnType<typeof strip>
// The land decides where each field lies. tools/alaska/field.py finds the ground.
export const strips = survey.strips.map(s =>
  strip(s.name, s.type, s.surface as Surface, s.x, s.z, s.length, s.width, s.y, s.degrees, s.oneWay))
/** Fields of the settlements beyond home. The career, the chart and the flight plan know only `strips`. */
export const outposts: readonly Strip[] = (survey.outposts as typeof survey.strips).map(s =>
  strip(s.name, s.type, s.surface as Surface, s.x, s.z, s.length, s.width, s.y, s.degrees, s.oneWay, false, true))
const block = 4096, blockOf = (x: number, z: number) => Math.floor(x / block) * 65536 + Math.floor(z / block)
const outlying = new Map<number, Strip[]>()
for (const s of outposts) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
  const id = blockOf(s.x + i * block, s.z + j * block)
  outlying.set(id, [...outlying.get(id) ?? [], s])
}
const none: readonly Strip[] = []
/** Every field that can matter to the ground at a place: any within 4 km, and perhaps some others. */
export function stripsBy(x: number, z: number): readonly Strip[] {
  const far = outlying.get(blockOf(x, z)) ?? none
  if (Math.abs(x) < surveyLimit + block && Math.abs(z) < surveyLimit + block) return far.length ? [...strips, ...far] : strips
  // Staked strips can lie anywhere, at the end of the list.
  return strips[strips.length - 1].staked ? [...far, ...strips.filter(s => s.staked)] : far
}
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
  return stripsBy(x, z).find((s) => stripDistance(s, x, z) < 0)
}
// How far along a field its buildings stand, either way from the middle. They all lie on its left.
const yards: Record<string, number> = { base: 230, village: 125, mine: 60, lodge: 55 }
// Nobody fells more forest than they need, or in a straight line. The cut is widest at the yard, narrows
// along the final and leaves a ragged edge, never more than 62 m out or 440 m past either end.
function felled(s: Strip, across: number, along: number) {
  const past = Math.abs(along) - s.length / 2, final = smooth(0, 440, past), out = Math.abs(across)
  const ragged = 0.65 * noise(across / 47 + along / 71 + s.x, along / 55 - across / 83) + 0.35 * noise(along / 19 + s.z, across / 23)
  const cut = blend(s.width / 2 + 25, 18, final) + 46 * (ragged - 0.5)
  const long = yards[s.type] ?? 40
  const yard = across < 0 || s.type === 'base' ? 1 - smooth(long, long + 50, Math.abs(along)) : 0
  const half = blend(clamp(cut, blend(s.width / 2 + 14, 11, final), 62), 62, yard)
  // The edge slants, so the nearest of it can be closer than the edge straight across.
  const side = Math.max((out - half) / 1.8, out - 62), end = past - 440
  return side > 0 && end > 0 ? Math.hypot(side, end) : Math.max(side, end)
}
/** Metres to the forest edge around a field, negative inside the clearing. Infinite far from any. */
export function approachGap(x: number, z: number) {
  let gap = Infinity
  for (const s of stripsBy(x, z)) {
    if (s.staked) continue
    const dx = x - s.x, dz = z - s.z
    const across = dx * s.cos + dz * s.sin, along = dz * s.cos - dx * s.sin
    if (Math.abs(across) < 142 && Math.abs(along) < s.length / 2 + 520) gap = Math.min(gap, felled(s, across, along))
  }
  return gap
}
/** Whether a place lies in the clearing around a field, or within `radius` of it. */
export const approach = (x: number, z: number, radius = 0) => approachGap(x, z) < radius

/** A stream that leaves its valley over a cliff. The land sets each one. */
export type Fall = (typeof survey.falls)[number]
export const falls: Fall[] = survey.falls

/** Metres inside the detailed land, negative out where only the chart reaches. */
export const detail = (x: number, z: number) => Math.max(region?.within(x, z) ?? -Infinity, homeRegion?.within(x, z) ?? -Infinity)

/** Metres to the sea along the ground, negative over water. */
export function bank(x: number, z: number) {
  const data = landAt(x, z)
  if (data) return shoreDistance(data, x, z)
  return clamp(farGround(x, z) * 7, -300, 300)
}

/** How much of the ground is glacier, 0 to 1. */
export function ice(x: number, z: number) {
  const data = landAt(x, z)
  return data ? glacierCover(data, x, z) : farIce(x, z)
}

/** Ground that feeds no plant and holds no loose thing: roads, town lots, ice and open water. */
export function barren(x: number, z: number) {
  if (wayGap(x, z) < 0.2 || townGap(x, z) < 0) return true
  // Forest beyond the detailed land is painted on the terrain instead of placing
  // individual obstacles, brush and transparent crown cards past the edge.
  return !landAt(x, z) || inland(x, z) > 0.05 || ice(x, z) > 0.21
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

// Beyond the detailed land a 100 m map carries the ranges, and ridges that grow
// with the slope stand in for the gullies it is too coarse to hold.
function farGround(x: number, z: number) {
  const h = farHeight(x, z)
  if (h < -40) return h
  const slope = Math.hypot(farHeight(x + 100, z) - farHeight(x - 100, z), farHeight(x, z + 100) - farHeight(x, z - 100)) / 200
  const rough = smooth(-40, 60, h) * (3 + 90 * Math.min(slope, 0.8)) * smooth(0.9, 0.2, farIce(x, z))
  return h + rough * (relief(x, z, 5) - 0.75)
}
function far(x: number, z: number) {
  const depth = chartDepth(x, z)
  // The chart holds the level of a lake. Its bed lies below.
  if (depth > 0) return Math.max(0.05, farHeight(x, z) - depth)
  const h = farGround(x, z)
  return h < 0 ? Math.max(-26, h) : h
}

// Contact is with the water surface. Terrain meshes use the underlying bed.
export function contactHeight(x: number, z: number) {
  const y = altitude(x, z)
  return y > 0 ? y + inland(x, z) : y
}

/** Beds of rock lie in broad folds. How far one is lifted here, in metres. */
export const fold = (x: number, z: number) => 34 * noise(x / 430, z / 390) + 7 * noise(x / 137, z / 121)

// Buttresses, broken ribs and cliff bands on steep rock, below what the 10 m
// survey can hold. `crag` runs from 0 on easy ground to 1 on a face. Turn each
// octave off the last so the lattice of the noise never lines up.
const rib = (u: number, v: number) => 1 - Math.abs(2 * noise(u, v) - 1)
function crags(x: number, z: number, y: number, crag: number, wall: number, room: number) {
  const bend = 9 * (noise(x / 47, z / 53) - 0.5)
  const u = 0.8 * x + 0.6 * z, v = 0.8 * z - 0.6 * x
  const face = crag * crag
  // Great ribs run out from the wall with gullies between them. The smaller
  // rock is roughest along their crests and scoured smooth in the gullies.
  const buttress = rib((0.96 * x - 0.28 * z + 3 * bend) / 151, (0.28 * x + 0.96 * z - 2 * bend) / 137)
  const broken = crag * (0.45 + 1.1 * buttress)
  const ribs = 34 * face * (buttress - 0.55) + broken * 12 * (rib((x + bend) / 39, (z - bend) / 43) - 0.55)
  // Houses and game trails are fitted to the ground wherever one can walk, so
  // only a face past 45 degrees takes the shape of its rock.
  const bare = smooth(0.8, 1, crag) * wall
  let out = 0
  if (bare < 1) {
    const rough = ribs + broken * (
      5 * (rib((u - bend) / 15, (v + bend) / 17) - 0.55) +
      1.8 * (rib((0.28 * x - 0.96 * z) / 6.1, (0.96 * x + 0.28 * z) / 5.7) - 0.55))
    out += (1 - bare) * (rough + (face > 0.02 ? beds(x, z, y + rough + 90 * noise(x / 330, z / 290) + 0.21 * x - 0.13 * z, face, 0.42, 0.86) : 0))
  }
  // Small ribs come out of the mesh as spikes on a wall. Its blocks break it
  // up instead (src/env/alpine/cliff.ts), and its beds lie as they are painted.
  if (bare) out += bare * (ribs + beds(x, z, y + ribs + fold(x, z) + 0.12 * x - 0.08 * z, face, 0.46, 0.8))
  // A rib leans on the mountain behind it. Right at the crest there is none, and it would
  // stand up over the ridge as a lone cone.
  const most = 3 + 1.2 * room
  return out > 0 ? most * (1 - Math.exp(-out / most)) : out
}
// Hard beds stand as bands of cliff with a ledge of rubble above each.
// They pinch out sideways and wander, so no contour runs far.
function beds(x: number, z: number, height: number, face: number, foot: number, top: number) {
  const thick = 39, level = height / thick
  // Thick and thin beds alternate unevenly.
  const h = level + 0.34 * Math.sin(2.3 * level) + 0.2 * Math.sin(5.1 * level + 1.3)
  const f = h - Math.floor(h)
  const strong = face * smooth(0.38, 0.72, noise(x / 97 + 3.7 * Math.floor(h), z / 89))
  return 0.6 * thick * strong * (smooth(foot, top, f) - f)
}

// Falling water launches from the surveyed lip, so its lane keeps the surveyed rock, from the stream
// behind the lip to the pool. The cliff on either hand breaks into ledges like any other.
export function clearOfFalls(x: number, z: number) {
  let clear = 1
  for (const f of falls) {
    const dx = x - f.lip.x, dz = z - f.lip.z
    if (Math.abs(dx) + Math.abs(dz) > 900) continue
    const c = Math.cos(f.heading), s = Math.sin(f.heading), across = Math.abs(dx * c + dz * s), out = dz * c - dx * s
    // The spray and the pool are wider than the water that falls.
    const half = f.width / 2 + 5 + 0.12 * f.rise * smooth(-8, f.reach, out)
    clear = Math.min(clear, Math.max(smooth(half, half + 16, across), smooth(-45, -75, out), smooth(f.reach + 30, f.reach + 70, out)))
  }
  return clear
}

/**
 * The rock a fall pours over. At 10 m the survey can only hold it as a lone spire with humps behind,
 * so the hard bed that makes the fall is laid here: a shelf that runs back under the stream, broken
 * off in ledges at the front, with the stream's own bed worn into it.
 */
function fallRock(x: number, z: number, y: number) {
  for (const f of falls) {
    const dx = x - f.lip.x, dz = z - f.lip.z
    if (Math.abs(dx) + Math.abs(dz) > 420) continue
    const c = Math.cos(f.heading), s = Math.sin(f.heading), along = dx * c + dz * s, out = dz * c - dx * s
    const side = Math.abs(along)
    // Below the fall its spray has brought down whatever overhung the pool, and the walls lie back.
    const off = Math.max(0, side - f.width / 2 - 9), below = out - f.reach - 6
    if (below > 0) y = Math.min(y, f.y + off * (1.7 + 0.9 * noise(x / 37, z / 33)) + smooth(3, 16, off) * (11 * noise(x / 23 + 7, z / 21) + 4 * noise(x / 7, z / 8 - 3)) + 0.02 * off * off + 14 * smooth(12, 0, below) * off + 0.03 * Math.max(0, below - 80) ** 2)
    if (Math.abs(dx) + Math.abs(dz) > 130) continue
    const half = f.width / 2, back = Math.max(0, -out), lip = f.y + f.rise - 0.6
    // The front breaks off unevenly, except under the water, which leaves from one line.
    const ragged = smooth(half + 1, half + 7, side)
    const ahead = out + ragged * (9 * (noise(x / 14 + 3, z / 14) - 0.5) + 4 * (noise(x / 5, z / 5 - 8) - 0.5))
    const bed = lip + 0.03 * back
    // Twice as steep as the water falls, so the water stands clear of it. Each bed leaves a ledge.
    const fallen = Math.max(0, ahead) * ((2 * f.rise) / f.reach), layer = 7 + 0.05 * f.rise
    const q = fallen / layer + ragged * noise(along / 23, f.x), step = q - Math.floor(q)
    const front = fallen + ragged * layer * 0.8 * (smooth(0.4, 0.95, step) - step)
    const ends = half + 8 + 5 * noise(along / 40, out / 17)
    const shelf = bed + ragged * 1.6 - front - 2.4 * Math.max(0, side - ends) - 1.5 * Math.max(0, back - 34)
    // Behind the lip the stream has cut down through whatever stood in its way.
    const upstream = Math.max(0, back - 10)
    const cut = bed + 0.5 * upstream + 0.03 * upstream ** 2 + 1.6 * Math.max(0, side - half - 1.5) + 8 * Math.max(0, out)
    y = Math.min(Math.max(y, shelf), cut)
  }
  return y
}

function surveyed(x: number, z: number, data: Region) {
  const d = shoreDistance(data, x, z)
  if (d <= 0) return Math.max(-26, d * 0.16)
  const depth = inland(x, z)
  const h = elevation(data, x, z, depth)
  let y = h
  if (!depth) {
    const rock = ruggedness(data, x, z)
    y += (noise(x / 13, z / 13) - 0.5) * (0.08 + 1.6 * smooth(80, 800, h)) * (1 - ice(x, z)) + rock.rise
    if (rock.crag) y += crags(x, z, h + rock.rise, rock.crag * (1 - ice(x, z)), rock.wall, rock.room) * clearOfFalls(x, z)
  }
  // The beach slopes evenly out of the sea into whatever ground lies behind.
  return Math.max(0.05, blend(Math.min(d * 0.16, Math.max(h, 0.05)), y, smooth(8, 40, d)))
}
function natural(x: number, z: number) {
  const data = landAt(x, z)
  if (!data) return far(x, z)
  const y = fallRock(x, z, surveyed(x, z, data)), edge = detail(x, z)
  return edge < 300 ? blend(far(x, z), y, smooth(0, 300, edge)) : y
}

// Near the player the ground is worked out down to 25 cm (src/env/close).
let closeRelief: ((x: number, z: number) => number) | undefined
export function setCloseRelief(relief?: (x: number, z: number) => number) {
  closeRelief = relief
}

/** The ground as surveyed. Whatever is drawn seated on the detail starts here. */
export function surveyAltitude(x: number, z: number) {
  return level(x, z, natural(x, z))
}
/** The ground underfoot and under the wheels. */
export function altitude(x: number, z: number) {
  const y = natural(x, z)
  return level(x, z, closeRelief && y > 0 ? Math.max(0.05, y + closeRelief(x, z)) : y)
}
function level(x: number, z: number, y: number) {
  for (const s of stripsBy(x, z)) {
    if (s.staked || Math.abs(x - s.x) > 700 || Math.abs(z - s.z) > 700) continue
    // The cuts and fills around each field are in the survey. Only the
    // surface itself is made exactly level.
    let distance = stripDistance(s, x, z)
    if (s === strips[0]) distance = Math.min(apron(x, z), distance)
    if (s.outlying) y = blend(s.y, y, smooth(60, 110, distance))
    else if (distance < 64) y = blend(s.y, y, smooth(8, 64, distance))
  }
  return y
}
