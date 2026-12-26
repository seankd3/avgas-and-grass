// The whole map knows roughly where people live. Here each place finds its real
// ground: a harbour by the sea, a camp by its creek. Streets are added until
// everyone is housed or the good ground runs out.
import { writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { clearOf, type Street, type Town } from '../../src/clearings'
import { approach, bank, detail, strips, surveyAltitude, surveyLimit } from '../../src/land'
import { buildVillage, drawPlan, landFrom, planVillage, type Land, type Site, type Village } from '../../src/places/village'
import { nearSupply } from '../../src/places/settlements'
import { Yard } from '../../src/places/yard'
import type { Solid } from '../../src/places/solid'
import survey from '../../src/survey.json'
import { squaresAbout } from '../../src/roam'
import { coverWidth, ecology, inland, loadRegion, moveRegion, wayGap, ways } from '../../src/worldsim'

type Point = { x: number; z: number }
type Field = Point & { y: number; turn: number; long: number; oneWay: boolean }
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
const mm = (n: number) => Math.round(n * 1000) / 1000
const homesOf = (v: Village) => v.lots.filter(l => l.building?.kind === 'house' || l.building?.kind === 'log').length

const quiet = [...Object.values(survey.sites), ...survey.falls]
/** In the way of anyone landing at or leaving a field. */
const inWay = (s: Field, x: number, z: number) => {
  const a = s.turn * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
  return Math.abs((x - s.x) * cos + (z - s.z) * sin) < 85 && Math.abs((z - s.z) * cos - (x - s.x) * sin) < s.long / 2 + 460
}
const spoken = (streets: readonly Street[]) => {
  const gap = clearOf(streets)
  return (u: number, v: number) => gap(u, v) < 9 || wayGap(u, v) < 6 || approach(u, v, 20) || nearSupply(u, v, 10) ||
    quiet.some(s => Math.hypot(s.x - u, s.z - v) < 70)
}

/** How much of the ground about a spot could carry houses. */
function room(x: number, z: number) {
  let n = 0
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const u = x + i * 45, v = z + j * 45, y = surveyAltitude(u, v)
    if (y < 1.6 || (ecology(u, v)?.moisture ?? 0) > 0.55 || Math.hypot(surveyAltitude(u + 8, v) - y, surveyAltitude(u, v + 8) - y) > 0.9) continue
    n++
  }
  return n / 81
}
function seats(town: Point & { kind: string }, from: Point, within: number, step: number) {
  const out: (Point & { score: number })[] = []
  for (let x = from.x - within; x <= from.x + within; x += step)
    for (let z = from.z - within; z <= from.z + within; z += step) {
      const away = Math.hypot(x - from.x, z - from.z)
      if (away > within || detail(x, z) < 900) continue
      const y = surveyAltitude(x, z), sea = bank(x, z)
      if (town.kind === 'port' && (sea < 25 || sea > 110 || y < 1.5 || y > 22)) continue
      if (strips.some(s => far(s, { x, z }) < 420)) continue
      out.push({ x, z, score: room(x, z) / (1 + away / 5000) })
    }
  const picked: typeof out = []
  for (const s of out.sort((a, b) => b.score - a.score)) {
    if (picked.length >= 24) break
    if (picked.every(p => far(p, s) > step * 1.8)) picked.push(s)
  }
  return picked
}

/** The village as it ships: rounded to a millimetre, then built once for its walls. */
function street(v: Village, land: Land): Street {
  const { road, ...rest } = v
  const plan = JSON.parse(JSON.stringify({ ...rest, road: road.points }, (_, n) => typeof n === 'number' ? mm(n) : n)) as Omit<Street, 'solids'>
  delete plan.site.strip
  const walls: Solid[] = [], yard = new Yard({ x: v.center.x, y: 0, z: v.center.z, cos: 1, sin: 0, type: 'village', width: 0, length: 0 }, walls)
  buildVillage(yard, yard, [], v, land)
  return { ...plan, solids: walls.map(o => {
    const { w, d, heading } = o.turned ?? { w: o.w, d: o.d, heading: 0 }
    return [o.x, o.y, o.z, w, o.h, d, heading].map(mm)
  }) }
}

function grow(place: Omit<Town, 'streets'>, maps?: string): Town | undefined {
  const streets: Street[] = [], plans: Village[] = []
  // A lone street holds some 180. Bigger places add more while there is ground.
  const wanted = Math.max(1, Math.min(6, Math.round(place.people / 190)))
  let middle: Point = place, housed = 0
  while (streets.length < wanted) {
    const first = !streets.length, land: Land = { ...landFrom(surveyAltitude), taken: spoken(streets) }
    let best: { v: Village; score: number } | undefined
    for (const at of seats(place, middle, first ? (place.kind === 'port' ? 6500 : 1200) : 900, first ? 160 : 110)) {
      const site: Site = { name: first ? place.name : `${place.name} ${streets.length + 1}`, kind: place.kind,
        people: Math.max(5, Math.min(185, place.people - housed)), homesOnly: !first, x: at.x, z: at.z }
      const v = planVillage(site, land)
      if (!v) continue
      const shared = v.lots.filter(l => l.tanks || (l.building && !['house', 'log'].includes(l.building.kind))).length
      const score = (homesOf(v) + (first ? 3 * shared : 0)) / (1 + far(v.center, middle) / (first ? 9000 : 900))
      if (!best || score > best.score) best = { v, score }
    }
    if (!best || homesOf(best.v) < (place.people > 60 ? 6 : 2)) break
    const { v } = best
    if (first) middle = v.center
    housed += homesOf(v) * 4.4
    streets.push(street(v, land))
    plans.push(v)
    console.log(`${place.name}: street ${streets.length}, ${homesOf(v)} homes, ${v.lots.length} lots at ${v.center.x.toFixed(0)}, ${v.center.z.toFixed(0)}, ${surveyAltitude(v.center.x, v.center.z).toFixed(1)} m up`)
  }
  if (!streets.length) return
  if (maps) for (const [i, v] of plans.entries())
    writeFileSync(`${maps}/${place.name.replaceAll(' ', '-')}-${i + 1}.svg`, drawPlan(v, landFrom(surveyAltitude)))
  return { ...place, x: mm(middle.x), z: mm(middle.z), streets }
}

const wide = 32
/**
 * Level ground for a runway near a town, its ways in clear of hills and houses,
 * the best first. A one-way field is only clear at its near end,
 * the south one when it lies north: land toward the hill, leave away from it.
 */
const wet = (x: number, z: number, room: number) => inland(x, z) > 0 || bank(x, z) < room
function fields(town: Town, long: number, oneWay: boolean): Field[] {
  const lots = town.streets.flatMap(s => s.lots.flatMap(l => l.outline))
  const doors = town.streets.flatMap(s => s.road)
  const spots: (Field & { cost: number })[] = []
  for (let x = town.x - 2600; x <= town.x + 2600; x += 60) for (let z = town.z - 2600; z <= town.z + 2600; z += 60) {
    const away = Math.min(...doors.map(p => far(p, { x, z })))
    if (away < 100 || away > 2400 || wet(x, z, 40) || Math.max(Math.abs(x), Math.abs(z)) > surveyLimit - 700) continue
    if (strips.some(s => far(s, { x, z }) < 1300) || quiet.some(s => far(s, { x, z }) < 450)) continue
    for (let turn = 0; turn < (oneWay ? 360 : 180); turn += 12) {
      const a = turn * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
      const at = (u: number, v: number) => ({ x: x + u * cos - v * sin, z: z + u * sin + v * cos })
      const heights: number[] = []
      let ok = true
      for (let v = -long / 2 - 70; ok && v <= long / 2 + 70; v += 20) for (const u of [-75, -50, -25, 0, 25, 50, 75]) {
        const p = at(u, v)
        if (inland(p.x, p.z) > 0 || (Math.abs(u) <= 50 && bank(p.x, p.z) < 15) || wayGap(p.x, p.z) < 12) { ok = false; break }
        if (Math.abs(u) <= 25 && Math.abs(v) <= long / 2 + 10) heights.push(surveyAltitude(p.x, p.z))
      }
      if (!ok) continue
      const y = heights.reduce((s, h) => s + h, 0) / heights.length, rough = Math.max(...heights.map(h => Math.abs(h - y)))
      if (rough > 3 || y < 1.5) continue
      let climb = 0
      for (const way of oneWay ? [1] : [-1, 1]) for (let d = 60; d < 2400; d += 60) for (const u of [-50, 0, 50]) {
        const p = at(u, way * (long / 2 + d))
        climb = Math.max(climb, (surveyAltitude(p.x, p.z) - y - 2) / d)
      }
      if (climb > 0.05) continue
      if (lots.some(p => inWay({ x, z, y, turn, long, oneWay }, p.x, p.z))) continue
      spots.push({ x, z, y: Math.round((y + 0.4) * 10) / 10, turn, long, oneWay, cost: away / 600 + rough / 2 + 12 * climb })
    }
  }
  return spots.sort((a, b) => a.cost - b.cost)
}

/** A dry way from the side of the first field that has one to the nearest street. */
function join(town: Town, spots: readonly Field[]): { field: Field; road: Point[] } | undefined {
  const gap = clearOf(town.streets), doors = town.streets.flatMap(s => s.road)
  for (const s of spots.slice(0, 400)) {
    const a = s.turn * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
    for (const door of [...doors].sort((p, q) => far(p, s) - far(q, s)).slice(0, 12)) {
      const u = (door.x - s.x) * cos + (door.z - s.z) * sin, v = (door.z - s.z) * cos - (door.x - s.x) * sin
      if (Math.abs(u) < 40) continue
      const edge = Math.sign(u) * (wide / 2 + 6), along = Math.max(-s.long / 2 + 30, Math.min(s.long / 2 - 30, v))
      const from = { x: s.x + edge * cos - along * sin, z: s.z + edge * sin + along * cos }, n = Math.ceil(far(from, door) / 5)
      const road = Array.from({ length: n + 1 }, (_, i) => {
        // A little wander, none at the ends.
        const t = i / n, off = Math.min(14, n / 8) * Math.sin(t * Math.PI) * Math.sin(t * Math.PI * 3 + s.x)
        return { x: from.x + (door.x - from.x) * t - (door.z - from.z) / (n * 5) * off, z: from.z + (door.z - from.z) * t + (door.x - from.x) / (n * 5) * off }
      })
      const end = n - Math.ceil(9 / 5)
      const good = road.every((p, i) => !wet(p.x, p.z, 8) && surveyAltitude(p.x, p.z) > 0.9 && (i > end || gap(p.x, p.z) > 3.5) &&
        (!i || Math.abs(surveyAltitude(p.x, p.z) - surveyAltitude(road[i - 1].x, road[i - 1].z)) < 0.8))
      if (good) return { field: s, road: road.slice(0, end + 1) }
    }
  }
}

/** Add roads to the plane that ways.py wrote: side and distance of the nearest way, then its width. */
function pave(ways: Uint8Array, roads: readonly Point[][]) {
  const side = coverWidth, cell = 2 * surveyLimit / (side - 1), half = 2.6
  for (const road of roads) {
    const near = new Map<number, number>()
    for (let i = 1; i < road.length; i++) {
      const a = road[i - 1], b = road[i], dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz), reach = 62
      for (let r = Math.ceil((Math.min(a.z, b.z) - reach + surveyLimit) / cell); r * cell - surveyLimit <= Math.max(a.z, b.z) + reach; r++)
        for (let c = Math.ceil((Math.min(a.x, b.x) - reach + surveyLimit) / cell); c * cell - surveyLimit <= Math.max(a.x, b.x) + reach; c++) {
          const x = c * cell - surveyLimit - a.x, z = r * cell - surveyLimit - a.z, t = Math.max(0, Math.min(1, (x * dx + z * dz) / run ** 2))
          const d = Math.hypot(x - t * dx, z - t * dz), k = r * side + c
          if (d < reach && d < Math.abs(near.get(k) ?? Infinity)) near.set(k, (z * dx - x * dz < 0 ? -1 : 1) * Math.max(d, 1e-6))
        }
    }
    for (const [k, d] of near) {
      if (ways[k] !== 255 && Math.abs(ways[k] - 128) / 2 < Math.abs(d)) continue
      ways[k] = Math.max(1, Math.min(254, Math.round(128 + 2 * d)))
      ways[side * side + k] = Math.round(half * 50)
    }
  }
}

export async function settle(maps?: string) {
  const none = gzipSync('[]')
  const read = async (name: string) => new Uint8Array(gunzipSync(name === 'towns' ? none : await readFile(`public/worldsim/${name}.bin`)))
  await loadRegion(read)
  if (maps) await mkdir(maps, { recursive: true })
  const roads: Point[][] = [], towns: Town[] = [], sheet = JSON.parse(await readFile('src/survey.json', 'utf8'))
  for (const p of survey.places) {
    // Hold the land about home for the places there, whose roads and fields reach across it.
    const local = Math.max(Math.abs(p.x), Math.abs(p.z)) < surveyLimit - 1000
    await moveRegion(read, ...local ? [0, 0] as const : squaresAbout(p.x, p.z))
    const town = grow(p, maps)
    let air: ReturnType<typeof join>
    if (!town) {
      console.log(`${p.name}: no ground to build on`)
      continue
    }
    if (p.kind === 'port' && local) {
      const sizes = [false, true].flatMap(oneWay => [600, 500, 400, 320].map(long => ({ long, oneWay })))
      for (const { long, oneWay } of sizes) air ??= join(town, fields(town, long, oneWay))
      if (air) {
        const { field: f, road } = air
        roads.push(road)
        sheet.strips.push({ name: p.name, type: 'port', surface: 'gravel', x: Math.round(f.x), z: Math.round(f.z), length: f.long, width: wide,
          y: f.y, degrees: f.turn > 180 ? f.turn - 360 : f.turn, oneWay: f.oneWay })
        console.log(`${p.name}: runway at ${f.x.toFixed(0)}, ${f.z.toFixed(0)}, ${f.y} m up, ${f.long} m long, heading ${f.turn}${f.oneWay ? ', one way' : ''}, ${5 * road.length} m of road`)
      } else console.log(`${p.name}: no ground for a runway`)
    }
    towns.push(town)
  }
  pave(ways!, roads)
  await writeFile('public/worldsim/ways.bin', gzipSync(ways!, { level: 9 }))
  await writeFile('src/survey.json', JSON.stringify(sheet, null, 1) + '\n')
  const blob = gzipSync(JSON.stringify(towns), { level: 9 })
  await writeFile('public/worldsim/towns.bin', blob)
  console.log(`${towns.length} towns, ${(blob.length / 1024).toFixed(0)} kB`)
}
