// The whole map knows roughly where people live. Here each place finds its real
// ground: a harbour by the sea, a camp by its creek. Streets are added until
// everyone is housed or the good ground runs out.
import { writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { clearOf, type Street, type Town } from '../../src/clearings'
import { approach, bank, strips, surveyAltitude, surveyLimit } from '../../src/land'
import { buildVillage, drawPlan, landFrom, planVillage, type Land, type Site, type Village } from '../../src/places/village'
import { nearSupply } from '../../src/places/settlements'
import { Yard } from '../../src/places/yard'
import type { Solid } from '../../src/places/solid'
import survey from '../../src/survey.json'
import { ecology, loadRegion, wayGap } from '../../src/worldsim'

type Point = { x: number; z: number }
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
const mm = (n: number) => Math.round(n * 1000) / 1000
const homesOf = (v: Village) => v.lots.filter(l => l.building?.kind === 'house' || l.building?.kind === 'log').length

const quiet = [...Object.values(survey.sites), ...survey.falls]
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
      if (away > within || Math.max(Math.abs(x), Math.abs(z)) > surveyLimit - 900) continue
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

export async function settle(maps?: string) {
  const none = gzipSync('[]')
  await loadRegion(async name => gunzipSync(name === 'towns' ? none : await readFile(`public/worldsim/${name}.bin`)))
  if (maps) await mkdir(maps, { recursive: true })
  const towns = survey.places.map(p => grow(p, maps) ?? console.log(`${p.name}: no ground to build on`)).filter(t => !!t)
  const blob = gzipSync(JSON.stringify(towns), { level: 9 })
  await writeFile('public/worldsim/towns.bin', blob)
  console.log(`${towns.length} towns, ${(blob.length / 1024).toFixed(0)} kB`)
}
