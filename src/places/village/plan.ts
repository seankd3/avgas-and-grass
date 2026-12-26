import { random } from '../../land'
import { corners, overlap, type Point } from '../solid'
import { deckAt, layFence, layPoles, layWalk, type Fence, type Post, type Walk } from './ground'
import { chooseAdditions, reachOf, type Addition } from './joints'
import { Path } from './path'
import { blend, ceiling, earth, mix, seedOf, type Land, type Site } from './site'

export type HouseKind = 'house' | 'log' | 'store' | 'school' | 'church' | 'clinic' | 'shed'
/** Stands at its middle, facing local +X, with its sill `y` clear of all the ground under it. */
export type Building = Point & {
  kind: HouseKind
  y: number
  heading: number
  depth: number
  width: number
  wall: number
  roof: number
  lit: boolean
  seed: number
  additions: Addition[]
  /** Foot of the front steps. */
  door: Point
}
export type PropKind = 'rack' | 'cache' | 'steam' | 'outhouse' | 'shed' | 'tank' | 'wood' | 'drums' | 'snowmachine' | 'fourwheeler' | 'net' | 'skiff'
export type Prop = Point & { kind: PropKind; y: number; heading: number; seed: number }
export type Lot = { outline: Point[]; building?: Building; props: Prop[]; tanks?: number }
export type Village = {
  site: Site
  /** Centre line of the village's one road, which carries its main boardwalk. */
  road: Path
  lots: Lot[]
  walks: Walk[]
  fences: Fence[]
  poles: Post[]
  /** Everything stands within this circle. */
  center: Point
  radius: number
}

/** Ground each prop needs: across its front, then front to back. */
export const propSize: Record<PropKind, [number, number]> = {
  rack: [2.4, 4.9], cache: [3.2, 2.6], steam: [3.4, 2.7], outhouse: [1.8, 1.8], shed: [4.7, 5.2], tank: [1.4, 2.1],
  wood: [0.9, 1.9], drums: [0.7, 2.1], snowmachine: [3.4, 1.4], fourwheeler: [2.1, 1.4], net: [0.4, 4], skiff: [6, 2.1],
}
const landmarks: { kind: HouseKind | 'tanks'; people: number; depth: number; width: number }[] = [
  { kind: 'store', people: 25, depth: 8, width: 14 },
  { kind: 'tanks', people: 25, depth: 9, width: 9 },
  { kind: 'church', people: 40, depth: 11, width: 8 },
  { kind: 'shed', people: 40, depth: 5, width: 7 }, // the power house
  { kind: 'school', people: 55, depth: 10, width: 23 },
  { kind: 'clinic', people: 75, depth: 7, width: 12 },
]
const paints = [0xa97054, 0x809088, 0xb9935e, 0x9a5242, 0x797f89, 0x8d8266, 0x6f8576]
const roofs = [0x424d51, 0x47685a, 0x924531, 0x8c9090]
const dress: Partial<Record<HouseKind, [number, number]>> = {
  store: [0xc69d72, 0x41484a], school: [0xc68a43, 0x55666d], church: [0xece1c7, 0x485953],
  clinic: [0xd8d1b6, 0x695246], shed: [0x8a8f8b, 0x55585a],
}

const verge = 4.8 // from the middle of the road to the front of a lot
const walkWidth = 2.4
const buffer = 3
const slope = 0.14

const sub = (a: Point, b: Point) => ({ x: a.x - b.x, z: a.z - b.z })
export function area(shape: readonly Point[]) {
  let sum = 0
  shape.forEach((p, i) => {
    const q = shape[(i + 1) % shape.length]
    sum += (p.x * q.z - q.x * p.z) / 2
  })
  return Math.abs(sum)
}
function convex(shape: readonly Point[]) {
  const turns = shape.map((p, i) => {
    const a = sub(shape[(i + 1) % shape.length], p), b = sub(shape[(i + 2) % shape.length], shape[(i + 1) % shape.length])
    return Math.sign(a.x * b.z - a.z * b.x)
  })
  return turns.every(t => t === turns[0] && t !== 0)
}
/** Long thin leftovers, by area over perimeter squared. A square scores 0.0625. */
export const sliver = (shape: readonly Point[]) => {
  const around = shape.reduce((sum, p, i) => sum + Math.hypot(...Object.values(sub(shape[(i + 1) % shape.length], p))), 0)
  return !convex(shape) || area(shape) / around ** 2 < 0.04
}
const within = (outer: readonly Point[], inner: readonly Point[]) => inner.every(p => {
  let side = 0
  return outer.every((a, i) => {
    const b = outer[(i + 1) % outer.length], t = Math.sign((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x))
    if (t && side && t !== side) return false
    side ||= t
    return true
  })
})
const rect = (x: number, z: number, w: number, d: number, heading: number, pad = 0) =>
  corners({ x, z, w, d, turned: { w, d, heading } }, pad)
const from = (o: Point & { heading: number }, u: number, v: number): Point => {
  const cos = Math.cos(o.heading), sin = Math.sin(o.heading)
  return { x: o.x + u * cos - v * sin, z: o.z + u * sin + v * cos }
}
/** How far the front steps reach out from the wall. */
export const stepsOf = (kind: HouseKind) => (kind === 'house' ? 1.74 : kind === 'log' ? 0.12 : 0) + (kind === 'shed' ? 0.95 : 1.55)

/** Every outline a building covers: its body and eaves, its entry and steps, and what was added on. */
export function footprint(b: Building, pad = 0): Point[][] {
  const reach = stepsOf(b.kind), step = from(b, b.depth / 2 + reach / 2, 0)
  return [
    rect(b.x, b.z, b.depth + 1.1, b.width + 0.8, b.heading, pad),
    rect(step.x, step.z, reach, 2.9, b.heading, pad),
    ...b.additions.map(a => {
      const p = from(b, a.x, a.z), r = reachOf(a)
      return rect(p.x + Math.cos(b.heading + a.heading) * r / 2, p.z + Math.sin(b.heading + a.heading) * r / 2, r, a.span, b.heading + a.heading, pad)
    }),
  ]
}

function samples(shape: readonly Point[]) {
  const mid = shape.reduce((m, p) => ({ x: m.x + p.x / shape.length, z: m.z + p.z / shape.length }), { x: 0, z: 0 })
  return [mid, ...shape.flatMap((p, i) => {
    const q = shape[(i + 1) % shape.length]
    return [p, { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, { x: (p.x + mid.x) / 2, z: (p.z + mid.z) / 2 }]
  })]
}

/** Trace the water's edge as seen from the village, then smooth it. */
function findShore(site: Site, land: Land): Path | undefined {
  if (site.shore) return new Path(site.shore)
  for (let r = 10; r <= 520; r += 10)
    for (let k = 0; k < 48; k++) {
      const a = k * Math.PI / 24, n = { x: Math.cos(a), z: Math.sin(a) }
      if (!land.wet(site.x + n.x * r, site.z + n.z * r)) continue
      const reach = (u: number) => {
        const x = site.x - n.z * u, z = site.z + n.x * u
        for (let d = r - 160; d < r + 160; d += 3) if (land.wet(x + n.x * d, z + n.z * d)) return d
      }
      const found: number[] = [r]
      let first = 0
      for (const way of [1, -1])
        for (let i = 1; i <= 26; i++) {
          const d = reach(way * i * 14), before = way > 0 ? found[found.length - 1] : found[0]
          if (d === undefined || Math.abs(d - before) > 26) break
          if (way > 0) found.push(d)
          else {
            found.unshift(d)
            first--
          }
        }
      // A puddle is not a shore to live on.
      if (found.length < 6) continue
      return new Path(found.map((_, i) => {
        const near = found.slice(Math.max(0, i - 1), i + 2)
        const d = near.reduce((sum, v) => sum + v, 0) / near.length, u = (first + i) * 14
        return { x: site.x + n.x * d - n.z * u, z: site.z + n.z * d + n.x * u }
      }))
    }
}

/** Is there firm, dry, fairly level ground here, clear of the runway? */
function firm(shape: readonly Point[], land: Land, site: Site, height: number, most = slope) {
  const spots = samples(shape), heights = spots.map(p => land.ground(p.x, p.z))
  if (spots.some((p, i) => land.wet(p.x, p.z) || land.taken?.(p.x, p.z) || ceiling(site.strip, p.x, p.z) < heights[i] + height - (site.strip?.y ?? 0))) return false
  const reach = Math.max(...spots.map(p => Math.hypot(p.x - spots[0].x, p.z - spots[0].z)))
  return Math.max(...heights) - Math.min(...heights) <= Math.max(0.3, most * 1.5 * reach)
}

/** The road lies back from the shore, or beside the runway, wherever the most lots will fit. */
function findRoad(site: Site, land: Land, shore: Path | undefined, length: number) {
  const lines: Path[] = []
  const beside = (line: Path, offs: number[]) => {
    for (const off of offs) {
      let points = line.stations(14).map((_, i, all) => line.beside(line.length * i / (all.length - 1), off))
      // A road takes the bends of the shore more gently than the water does.
      for (let k = 0; k < 4; k++) points = points.map((p, i) => {
        const a = points[i - 1], b = points[i + 1]
        return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 } : p
      })
      lines.push(new Path(points))
    }
  }
  if (site.road) lines.push(new Path(site.road))
  else {
    if (shore) {
      const { x, z } = shore.beside(shore.length / 2, 30), side = land.wet(x, z) ? -1 : 1
      beside(shore, [42 * side, 58 * side])
    }
    const s = site.strip, a = s?.heading ?? (seedOf(site) % 628) / 200, half = s ? s.length / 2 : 200
    const middle = new Path([-half, half].map(t => ({ x: (s ?? site).x - t * Math.sin(a), z: (s ?? site).z + t * Math.cos(a) })))
    beside(middle, s ? [72, 88, 108].flatMap(d => [s.width / 2 + d, -s.width / 2 - d]) : [0, 45, -45])
  }
  let best: { path: Path; score: number } | undefined
  for (const line of lines) {
    const step = 6, n = Math.floor(line.length / step)
    const good = Array.from({ length: n + 1 }, (_, i) => {
      const p = line.point(i * step), d = line.along(i * step)
      // Set back from a jutting point, a line can fold over itself. No street turns so sharply.
      const from = line.along(Math.max(0, i - 3) * step), to = line.along(Math.min(n, i + 3) * step)
      if (from.x * to.x + from.z * to.z < 0.5) return 0
      const at = (off: number, reach: number) => rect(p.x - d.z * off, p.z + d.x * off, reach, step, Math.atan2(d.z, d.x) + Math.PI / 2)
      if (!firm(at(0, 7), land, site, 9.5, 0.2)) return 0
      return 0.2 + sidesOf.filter(k => firm(at(k * 15, 16), land, site, 6)).length
    })
    // The best unbroken stretch of the length wanted.
    for (let i = 0; i <= n;) {
      if (!good[i]) {
        i++
        continue
      }
      let j = i
      while (j < n && good[j + 1]) j++
      const span = Math.min(j - i, Math.ceil(length / step))
      for (let a = i; a + span <= j && span >= 5; a++) {
        const p = line.point((a + span / 2) * step), away = Math.hypot(p.x - site.x, p.z - site.z)
        const score = good.slice(a, a + span + 1).reduce((sum, v) => sum + v, 0) / (1 + away / 500)
        if (!best || score > best.score + 1e-9) best = { path: line.slice(a * step, (a + span) * step), score }
      }
      i = j + 1
    }
  }
  return best?.path
}
const sidesOf = [-1, 1]

/** Lay out a whole village. The same site on the same land always gives the same one. */
export function planVillage(site: Site, land: Land = earth): Village | undefined {
  const seed = seedOf(site), rng = random(seed)
  const wanted = Math.max(1, Math.min(42, Math.round(site.people / 4.4)))
  const marks = landmarks.filter(m => !site.homesOnly && site.people >= m.people)
  if (site.people < 1) return
  const road = findRoad(site, land, findShore(site, land), Math.min(640, 40 + wanted * 17 + marks.length * 16))
  if (!road) return
  // The runway may have put the village by other water than the nearest to the site.
  const shore = findShore({ ...site, ...road.point(road.length / 2) }, land)
  const main = layWalk(road, walkWidth, land)
  const walks = [main], lots: Lot[] = [], fences: Fence[] = []
  // Outlines nothing else may touch: the road and the way to the runway.
  const taken: Point[][] = road.stations(8).slice(1).map((p, i, all) => {
    const a = i ? all[i - 1] : road.point(0)
    return rect((a.x + p.x) / 2, (a.z + p.z) / 2, 7.8, Math.hypot(p.x - a.x, p.z - a.z), Math.atan2(a.x - p.x, p.z - a.z))
  })
  const free = (shape: readonly Point[]) => !taken.some(t => overlap(t, shape))
  /** A whole lot must be dry, no steeper than a yard can be, and out of the approach to its last corner. */
  const sound = (outline: readonly Point[]) => !sliver(outline) && free(outline) && firm(outline, land, site, 0, 0.2) &&
    samples(outline).every(p => ceiling(site.strip, p.x, p.z) > 0)
  const link = toRunway(site, road, land)
  if (link) {
    walks.push(layWalk(link, 1.7, land, deckAt(main, link.points[0].x, link.points[0].z)))
    const [a, b] = link.points
    taken.push(rect((a.x + b.x) / 2, (a.z + b.z) / 2, 4.4, link.length, Math.atan2(a.x - b.x, b.z - a.z)))
  }

  /** A lot fronting the road from s0 to s1 on one side. */
  const parcel = (s0: number, s1: number, side: number, depth: number) => [
    road.beside(s0, side * verge), road.beside(s1, side * verge), road.beside(s1, side * (verge + depth)), road.beside(s0, side * (verge + depth)),
  ]
  /** Turn a house to the road, then lean it toward the lie of the shore and the runway. */
  const face = (s: number, side: number, x: number, z: number) => {
    const d = road.along(s), front = Math.atan2(-d.x * side, d.z * side)
    const lines = [{ angle: front, weight: 1 }]
    if (shore) {
      const { s: at, distance } = shore.nearest(x, z), t = shore.along(at)
      lines.push({ angle: Math.atan2(t.x, -t.z), weight: 0.5 * Math.max(0, 1 - distance / 110) })
    }
    if (site.strip) {
      const away = Math.hypot(x - site.strip.x, z - site.strip.z)
      lines.push({ angle: site.strip.heading, weight: 0.35 * Math.max(0, 1 - away / 320) })
    }
    return blend(front, lines)
  }
  const raise = (kind: HouseKind, s: number, side: number, back: number, depth: number, width: number, outline: Point[], lit: boolean): Building | undefined => {
    const at = road.beside(s, side * (verge + back + stepsOf(kind) + depth / 2)), own = mix(seed, Math.round(s * 8) * 2 + (side > 0 ? 1 : 0))
    const swing = kind === 'house' || kind === 'log' ? (rng() - 0.5) * 0.26 : 0
    const [wall, roof] = dress[kind] ?? [kind === 'log' ? 0x997655 : paints[own % paints.length], roofs[(own >>> 8) % roofs.length]]
    const b: Building = { ...at, kind, heading: face(s, side, at.x, at.z) + swing, y: 0, depth, width, wall, roof, lit, seed: own, additions: [], door: at }
    const fits = () => {
      const parts = footprint(b), tall = kind === 'church' ? 13 : 7
      return parts.every(p => within(outline, p) && firm(p, land, site, tall)) && !(b.additions.length > 1 && overlap(parts[2], parts[3]))
    }
    if (!fits()) return
    if (kind !== 'church') for (const a of chooseAdditions(b)) {
      b.additions.push(a)
      if (!fits()) b.additions.pop()
    }
    b.y = 0.06 + Math.max(...footprint(b).flatMap(samples).map(p => land.ground(p.x, p.z)))
    // The walk starts under the lowest step, so nobody drops between the two.
    b.door = from(b, depth / 2 + stepsOf(kind) - 0.45, 0)
    const spur = spurOf(b)
    const drop = Math.abs(b.y - deckAt(main, spur.points[1].x, spur.points[1].z))
    return drop < 0.7 * spur.length ? b : undefined
  }
  const spurOf = (b: Point & { door: Point }) => {
    const near = road.nearest(b.door.x, b.door.z), p = road.point(near.s), d = sub(b.door, p), far = Math.hypot(d.x, d.z)
    return new Path([b.door, { x: p.x + d.x / far * walkWidth / 2, z: p.z + d.z / far * walkWidth / 2 }])
  }
  const connect = (door: Point, sill: number) => {
    const spur = spurOf({ ...door, door }), end = spur.points[1]
    const walk = layWalk(spur, 1.25, land, sill, deckAt(main, end.x, end.z))
    walks.push(walk)
    return walk
  }

  // The places everyone uses go first, nearest the way to the runway.
  const heart = link ? road.nearest(link.points[0].x, link.points[0].z).s : road.length / 2
  const claimed: { side: number; from: number; to: number }[] = []
  for (const m of marks) {
    const wide = m.width + 6, deep = m.depth + 8
    const spots = Array.from({ length: Math.floor(road.length / 4) + 1 }, (_, i) => i * 4)
      .filter(s => s - wide / 2 >= 0 && s + wide / 2 <= road.length)
      .flatMap(s => sidesOf.map(side => ({ s, side })))
      .sort((a, b) => Math.abs(a.s - heart) - Math.abs(b.s - heart) || a.side - b.side)
    for (const { s, side } of spots) {
      const outline = parcel(s - wide / 2, s + wide / 2, side, deep)
      if (!sound(outline)) continue
      if (claimed.some(c => c.side === side && s + wide / 2 + buffer > c.from && s - wide / 2 - buffer < c.to)) continue
      const lot: Lot = { outline, props: [] }
      if (m.kind === 'tanks') {
        const yard = tankYard(road, s, side, m.width, m.depth)
        if (!firm(yard.outline, land, site, 4)) continue
        lot.tanks = Math.max(1, Math.min(4, Math.round(site.people / 90)))
        fences.push(layFence(yard.outline, yard.gate, 2, 'wire', land))
        connect(yard.gate, land.ground(yard.gate.x, yard.gate.z))
      } else {
        const b = raise(m.kind, s, side, 1.6, m.depth, m.width, outline, true)
        if (!b) continue
        lot.building = b
        connect(b.door, b.y)
      }
      lots.push(lot)
      taken.push(outline)
      claimed.push({ side, from: s - wide / 2, to: s + wide / 2 })
      break
    }
  }

  // Then house lots take what frontage is left, starting from the middle.
  const free1: { side: number; from: number; to: number }[] = []
  for (const side of sidesOf) {
    let at = 0
    for (const c of [...claimed.filter(c => c.side === side).sort((a, b) => a.from - b.from), { from: road.length + buffer, to: 0 }]) {
      if (c.from - buffer - at > 15) free1.push({ side, from: at, to: c.from - buffer })
      at = c.to + buffer
    }
  }
  const parcels = free1.flatMap(({ side, from, to }) => {
    const out: { side: number; from: number; to: number; order: number }[] = []
    for (let s = from; to - s > 15;) {
      let wide = 17 + 9 * rng()
      if (to - s - wide < 0.8 * 17) wide = Math.min(28, to - s)
      out.push({ side, from: s, to: s + wide, order: Math.abs(s + wide / 2 - heart) + 60 * rng() })
      s += wide
    }
    return out
  }).sort((a, b) => a.order - b.order)
  let homes = 0
  for (const p of parcels) {
    if (homes >= wanted) break
    const outline = parcel(p.from + 0.2, p.to - 0.2, p.side, 27 + 9 * rng())
    if (!sound(outline)) continue
    // Some ground is left empty between neighbours.
    if (rng() < 0.24) continue
    const wide = p.to - p.from, log = rng() < 0.17
    const width = Math.min(7 + Math.floor(rng() * 4), wide - 8), depth = 5.6 + Math.floor(rng() * 3) * 0.8
    const b = raise(log ? 'log' : 'house', (p.from + p.to) / 2 + (rng() - 0.5) * (wide - width - 7), p.side, 1.5 + 12 * rng() ** 1.6, depth, width, outline, rng() < 0.4)
    if (!b) continue
    homes++
    const spur = connect(b.door, b.y), lot: Lot = { outline, building: b, props: [] }
    lots.push(lot)
    taken.push(outline)
    const path = rect((b.door.x + spur.nodes[spur.nodes.length - 1].x) / 2, (b.door.z + spur.nodes[spur.nodes.length - 1].z) / 2, 2.4,
      Math.hypot(b.door.x - spur.nodes[spur.nodes.length - 1].x, b.door.z - spur.nodes[spur.nodes.length - 1].z),
      Math.atan2(b.door.x - spur.nodes[spur.nodes.length - 1].x, spur.nodes[spur.nodes.length - 1].z - b.door.z))
    furnish(lot, b, [path, ...footprint(b, 0.8)])
  }

  function furnish(lot: Lot, b: Building, busy: Point[][]) {
    const want: PropKind[] = ['tank']
    const chance = (kind: PropKind, odds: number) => { if (rng() < odds) want.push(kind) }
    chance('outhouse', 0.55)
    chance('steam', 0.4)
    chance('cache', 0.22)
    chance('shed', 0.3)
    chance('wood', 0.6)
    chance('drums', 0.4)
    chance('snowmachine', 0.55)
    chance('fourwheeler', 0.45)
    chance('net', shore ? 0.3 : 0.08)
    chance('rack', shore ? 0.12 : 0.3)
    const back = -b.depth / 2, side = b.width / 2
    for (const kind of want) {
      const [w, d] = propSize[kind]
      for (let tries = 0; tries < 14; tries++) {
        const beside = kind === 'tank' || kind === 'wood' || kind === 'drums' || rng() < 0.35, way = rng() < 0.5 ? 1 : -1
        const u = beside ? back + rng() * (b.depth + 1) : back - 2.4 - rng() * 11
        const v = beside ? way * (side + (kind === 'tank' ? 1.7 : 2.1 + rng() * 3) + d / 2) : (rng() - 0.5) * (b.width + 14)
        const p = from(b, u, v), heading = b.heading + (beside ? 0 : (rng() - 0.5) * 0.7)
        const shape = rect(p.x, p.z, w, d, heading)
        if (!within(lot.outline, shape) || !firm(shape, land, site, 4.6) || busy.some(q => overlap(q, shape))) continue
        lot.props.push({ ...p, kind, heading, y: Math.max(...samples(shape).map(q => land.ground(q.x, q.z))), seed: mix(b.seed, want.indexOf(kind)) })
        busy.push(rect(p.x, p.z, w, d, heading, 0.9))
        break
      }
    }
  }

  if (!homes) return

  // Boats, racks and nets along the water.
  if (shore) {
    const beach: Lot[] = []
    // Work outward both ways from the water nearest the middle.
    const p0 = road.point(heart), landing = shore.nearest(p0.x, p0.z).s
    for (let step = 0, way = 1; step < shore.length && beach.length < Math.min(14, 1 + homes * 0.6); way = -way) {
      if (way > 0) step += 9 + rng() * 9
      const s = landing + way * step
      if (s < 6 || s > shore.length - 6) continue
      const p = shore.point(s)
      if (road.nearest(p.x, p.z).distance > 130) continue
      const side = land.wet(...at(shore.beside(s, 14))) ? -1 : 1, roll = rng()
      const kind: PropKind = roll < 0.42 ? 'skiff' : roll < 0.78 ? 'rack' : roll < 0.9 ? 'net' : 'steam'
      const [w, d] = propSize[kind], t = shore.along(s)
      const heading = Math.atan2(-t.x * side, t.z * side) + (rng() - 0.5) * 0.4
      for (let back = 5; back < 24; back += 2) {
        const c = shore.beside(s, side * (back + w / 2)), outline = rect(c.x, c.z, w + 1, d + 1, heading), shape = rect(c.x, c.z, w, d, heading)
        if (!firm(outline, land, site, 4.6, 0.22) || !sound(outline)) continue
        beach.push({ outline, props: [{ ...c, kind, heading, seed: mix(seed, Math.round(s)), y: Math.max(...samples(shape).map(q => land.ground(q.x, q.z))) }] })
        taken.push(outline)
        break
      }
    }
    lots.push(...beach)
  }

  // The walk goes no farther than the last lot.
  const used = [...lots.filter(l => l.building || l.tanks).flatMap(l => l.outline), ...(link ? [link.points[0]] : [])].map(p => road.nearest(p.x, p.z).s)
  const gap = road.length / (main.nodes.length - 1)
  const first = Math.max(0, Math.floor(Math.min(...used) / gap) - 2), last = Math.min(main.nodes.length, Math.ceil(Math.max(...used) / gap) + 3)
  main.nodes = main.nodes.slice(first, last)
  main.posts = main.posts.slice(2 * first, 2 * last)
  const street = new Path(main.nodes)

  const poles = marks.some(m => m.kind === 'shed') ? layPoles(poleLine(street, walks.slice(1)), land) : []
  const all = [...street.points, ...lots.flatMap(l => l.outline), ...walks.flatMap(w => w.nodes)]
  const xs = all.map(p => p.x), zs = all.map(p => p.z)
  const center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }
  return { site, road: street, lots, walks, fences, poles, center, radius: Math.max(...all.map(p => Math.hypot(p.x - center.x, p.z - center.z))) + 3 }
}
const at = (p: Point): [number, number] => [p.x, p.z]

/** A straight walk from the road to the edge of the runway's clear ground, if one can be had. */
function toRunway(site: Site, road: Path, land: Land) {
  const s = site.strip
  if (!s) return
  const cos = Math.cos(s.heading), sin = Math.sin(s.heading)
  let best: { path: Path; cost: number } | undefined
  for (let t = 0; t <= road.length; t += 6) {
    const p = road.point(t), dx = p.x - s.x, dz = p.z - s.z
    const across = dx * cos + dz * sin, along = Math.max(-s.length * 0.4, Math.min(s.length * 0.4, dz * cos - dx * sin))
    const edge = Math.sign(across) * (s.width / 2 + 12)
    const end = { x: s.x + edge * cos - along * sin, z: s.z + edge * sin + along * cos }
    const far = Math.hypot(end.x - p.x, end.z - p.z), n = { x: (end.x - p.x) / far, z: (end.z - p.z) / far }
    const path = new Path([{ x: p.x + n.x * walkWidth / 2, z: p.z + n.z * walkWidth / 2 }, end])
    if (path.length > 280) continue
    // A short walk, but from somewhere near the middle.
    const cost = path.length + 0.45 * Math.abs(t - road.length / 2)
    if (best && cost > best.cost - 1) continue
    // It leaves the road squarely enough not to run along the lots.
    const d = road.along(t)
    if (Math.abs(d.x * n.x + d.z * n.z) > 0.5) continue
    const spots = path.stations(4)
    if (spots.some((q, i) => land.wet(q.x, q.z) || (i > 0 && Math.abs(land.ground(q.x, q.z) - land.ground(spots[i - 1].x, spots[i - 1].z)) > 1.3))) continue
    best = { path, cost }
  }
  return best?.path
}

/** A fenced square for the fuel tanks, its gate toward the road. */
function tankYard(road: Path, s: number, side: number, width: number, depth: number) {
  const d = road.along(s), heading = Math.atan2(-d.x * side, d.z * side), c = road.beside(s, side * (verge + 2.2 + depth / 2))
  return { heading, x: c.x, z: c.z, outline: rect(c.x, c.z, depth, width, heading), gate: from({ ...c, heading }, depth / 2, 0) }
}
export function tanksOf(village: Village, lot: Lot) {
  const mid = lot.outline.reduce((m, p) => ({ x: m.x + p.x / 4, z: m.z + p.z / 4 }), { x: 0, z: 0 })
  const { s } = village.road.nearest(mid.x, mid.z), d = village.road.along(s), p = village.road.point(s)
  const side = Math.sign((mid.x - p.x) * -d.z + (mid.z - p.z) * d.x)
  const yard = tankYard(village.road, s, side, 9, 9)
  return Array.from({ length: lot.tanks! }, (_, i) => ({ ...from(yard, -1.6, (i - (lot.tanks! - 1) / 2) * 2.15), heading: yard.heading }))
}

/** Poles beside the road, each stepped along to miss the walks that cross the verge. */
function poleLine(road: Path, walks: readonly Walk[]) {
  const out: Point[] = [], off = 3.5
  const blocked = (p: Point) => walks.some(w => new Path(w.nodes).nearest(p.x, p.z).distance < w.width / 2 + 0.55)
  const n = Math.max(1, Math.round(road.length / 34))
  for (let i = 0; i <= n; i++) {
    const s = Math.min(road.length - 1, Math.max(1, road.length * i / n))
    for (let shift = 0; shift < 9; shift += 0.5) {
      const spot = [s + shift, s - shift].filter(t => t >= 0 && t <= road.length).map(t => road.beside(t, off)).find(p => !blocked(p))
      if (!spot) continue
      out.push(spot)
      break
    }
  }
  return out
}

/** Tells whether ground belongs to the village. Keep trees, brush and rocks off it. */
export function clearing({ center, radius, road, walks, lots }: Village) {
  const paths = walks.map(w => ({ path: new Path(w.nodes), half: w.width / 2 + 0.6 }))
  return (x: number, z: number, pad = 0) => {
    if (Math.hypot(x - center.x, z - center.z) > radius + pad) return false
    if (road.nearest(x, z).distance < verge + pad || paths.some(p => p.path.nearest(x, z).distance < p.half + pad)) return true
    const spot = rect(x, z, 2 * pad + 0.02, 2 * pad + 0.02, 0)
    return lots.some(l => overlap(l.outline, spot))
  }
}
