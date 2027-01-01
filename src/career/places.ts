// Places come from the world's landing strips. Each strip says what kind of place it is; only a strip
// that says nothing is guessed from its name.
export type PlaceType =
  | 'base' | 'town' | 'village' | 'outpost' | 'mine' | 'lodge' | 'camp' | 'homestead'
  | 'bar' | 'beach' | 'glacier' | 'mountain' | 'strip' | 'lake'
export type Surface = 'paved' | 'gravel' | 'dirt' | 'grass' | 'tundra' | 'sand' | 'snow' | 'rock' | 'ice' | 'water'

export interface StripLike {
  name: string
  x: number
  z: number
  y: number
  length: number
  width: number
  type?: string
  surface?: string
  oneWay?: boolean
  heading?: number // radians, 0 along -z like the airplane; strips without one run along z
}

export interface Place {
  id: string
  name: string
  type: PlaceType
  surface: Surface
  x: number
  y: number
  z: number
  length: number
  width: number
  heading: number
  oneWay?: boolean
  home: boolean
  fuelPrice: number | null // dollars per liter of avgas, null where none is sold
  clinic: boolean
  post: boolean
}

// The one mapping from the world's words for a place (src/survey.json strip types and the settlement
// kinds of tools/alaska/people.py) to the career's.
const kinds: Record<string, PlaceType> = {
  base: 'base', outpost: 'outpost', village: 'village', mine: 'mine', lodge: 'lodge',
  sandbar: 'bar', glacier: 'glacier', mountain: 'mountain', beach: 'beach', homestead: 'homestead',
  port: 'town', 'river town': 'village', 'arctic village': 'village', 'gold camp': 'mine',
  town: 'town', camp: 'camp', bar: 'bar', pass: 'mountain', lake: 'lake', strip: 'strip', 'bush strip': 'strip',
}
export const knownType = (type: string): PlaceType | undefined => kinds[type.trim().toLowerCase()]

const nameWords: [PlaceType, RegExp][] = [
  ['town', /\b(town|airport|city|field)\b/i],
  ['village', /\b(village|native|landing)\b/i],
  ['mine', /\b(mine|mining|placer|claim|diggings)\b/i],
  ['lodge', /\b(lodge|roadhouse|inn)\b/i],
  ['homestead', /\bhomestead\b/i],
  ['camp', /\b(camp|cabin|fish)\b/i],
  ['beach', /\b(beach|cape|spit)\b/i],
  ['bar', /\b(bar|gravel|sandbar)\b/i],
  ['lake', /\b(lake|pond|lagoon)\b/i],
  ['glacier', /\bglacier\b/i],
  ['mountain', /\bpass\b/i],
]
// A stated type is never second-guessed: one the table doesn't know is a plain strip.
const placeType = (s: StripLike): PlaceType =>
  s.type ? (knownType(s.type) ?? 'strip') : (nameWords.find(([, re]) => re.test(s.name))?.[0] ?? 'strip')

const surfaces: Surface[] = ['paved', 'gravel', 'dirt', 'grass', 'tundra', 'sand', 'snow', 'rock', 'ice', 'water']
const defaultSurface: Record<PlaceType, Surface> = {
  base: 'gravel', town: 'gravel', village: 'gravel', outpost: 'gravel', mine: 'dirt', lodge: 'grass', camp: 'tundra', homestead: 'grass',
  bar: 'gravel', beach: 'sand', glacier: 'ice', mountain: 'rock', strip: 'dirt', lake: 'water',
}
// 1997 avgas in dollars per liter: about $4 a gallon at the base, much more out in the bush.
const fuelByType: Partial<Record<PlaceType, number>> = { base: 1.05, town: 1.12, village: 1.48, lodge: 1.72 }

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function placesFrom(strips: readonly StripLike[]): Place[] {
  return strips.map((s, i) => {
    const home = i === 0
    const type: PlaceType = home ? 'base' : placeType(s)
    const given = s.surface?.toLowerCase()
    const surface = surfaces.find((k) => given?.includes(k)) ?? defaultSurface[type]
    return {
      id: slug(s.name) || 'place-' + i,
      name: s.name,
      type,
      surface,
      x: s.x,
      y: s.y,
      z: s.z,
      length: s.length,
      width: s.width,
      heading: s.heading ?? 0,
      oneWay: s.oneWay,
      home,
      fuelPrice: fuelByType[type] ?? null,
      clinic: type === 'base' || type === 'town' || type === 'village',
      post: type === 'base' || type === 'town' || type === 'village' || type === 'lodge',
    }
  })
}

// The wind vector points downwind. Positive crosswind blows from the pilot's left.
export function runwayWind(heading: number, wx: number, wz: number) {
  const c = Math.cos(heading), s = Math.sin(heading)
  return { head: wz * c - wx * s, cross: wx * c + wz * s }
}

// Distance from a point to the strip's rectangle, zero on the strip itself.
export function stripDistance(p: Place, x: number, z: number) {
  const dx = x - p.x,
    dz = z - p.z
  const c = Math.cos(p.heading),
    s = Math.sin(p.heading)
  const across = dx * c + dz * s,
    along = -dx * s + dz * c
  return Math.hypot(Math.max(0, Math.abs(across) - p.width / 2), Math.max(0, Math.abs(along) - p.length / 2))
}
export function placeAt(places: readonly Place[], x: number, z: number, margin = 30) {
  let best: Place | undefined,
    near = margin
  for (const p of places) {
    const d = stripDistance(p, x, z)
    if (d <= near) [best, near] = [p, d]
  }
  return best
}
// A point beside the strip: `side` metres off its right edge, `along` metres from its centre.
export function beside(p: Place, side: number, along: number) {
  const c = Math.cos(p.heading),
    s = Math.sin(p.heading)
  const across = p.width / 2 + side
  return { x: p.x + across * c - along * s, z: p.z + across * s + along * c }
}
export const directions = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** The eight-point direction of a heading over the ground. North is -z. */
export const toward = (dx: number, dz: number) => directions[Math.round((Math.atan2(dx, -dz) / Math.PI) * 4 + 8) % 8]
export const usable = (p: Place) => p.surface !== 'water'
export const distance = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)
