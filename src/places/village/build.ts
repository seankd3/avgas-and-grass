import { localPoint } from '../../land'
import { cabin, type Flue } from '../buildings'
import type { Point } from '../solid'
import { sides, type Yard } from '../yard'
import { buildFence, buildPoles, buildWalk, footings, type Wire } from './ground'
import { buildAddition } from './joints'
import { dressHouse, wornGround } from './dressing'
import { climateOf, lookOf } from './look'
import { tanksOf, type Building, type Lot, type Village } from './plan'
import { fuelTank, props } from './props'
import { earth, type Land } from './site'
import { Path } from './path'

type Pose = Point & { y: number; heading: number }

/**
 * Build a planned village into a place's two yards. `shell` is what is seen from
 * afar and `near` the detail. Both may stand anywhere, at any heading.
 */
export function buildVillage(shell: Yard, near: Yard, smoke: Flue[], village: Village, land: Land = earth) {
  for (const lot of village.lots) buildLot(shell, near, smoke, village, lot, land)
  for (const walk of village.walks) buildWalk(near, walk)
  for (const fence of village.fences) buildFence(near, fence, land)
  buildPoles(shell, near, village.poles, services(village))
  wornGround(shell, village, land)
}

export function buildLot(shell: Yard, near: Yard, smoke: Flue[], village: Village, lot: Lot, land: Land = earth) {
  // Author one thing about its own origin, then take it into the village.
  const set = (at: Pose, emit: (shell: Yard, near: Yard, at: (u: number, v: number) => Point, smoke: Flue[]) => void) => {
    const s = shell.stand(at.x, at.y, at.z, at.heading), n = near.stand(at.x, at.y, at.z, at.heading), flues: Flue[] = []
    emit(s, n, (u, v) => localPoint(s.s, u, v), flues)
    shell.adopt(s, land.ground)
    near.adopt(n, land.ground)
    for (const [u, y, v] of flues) {
      const p = localPoint(s.s, u, v), o = shell.s, dx = p.x - o.x, dz = p.z - o.z
      smoke.push([dx * o.cos + dz * o.sin, at.y + y - o.y, dz * o.cos - dx * o.sin])
    }
  }
  const { building: b } = lot
  if (b) {
    const climate = climateOf(village.site), look = lookOf(b, climate)
    // The cabin's own weathering follows where it is authored. Shift each one
    // so that no two of a size settle alike.
    const shift = { x: b.seed % 61, z: (b.seed >>> 7) % 53 }, origin = localPoint({ x: b.x, z: b.z, cos: Math.cos(b.heading), sin: Math.sin(b.heading) }, -shift.x, -shift.z)
    set({ ...origin, y: b.y, heading: b.heading }, (s, n, at, flues) => {
      cabin(s, n, flues, shift.x, shift.z, look.wall, look.roof, b.depth, b.width, b.kind, b.lit, look)
      const spots = [-1, 1].flatMap(i => [-1, 0, 1].map((j): [number, number] => [shift.x + i * (b.depth / 2 - 0.28), shift.z + j * (b.width / 2 - 0.27)]))
      footings(s, spots, 0.25, land, at)
      // Nobody crawls beneath: close the space under the sill.
      const low = Math.min(...spots.map(([u, v]) => { const p = at(u, v); return land.ground(p.x, p.z) })) - b.y - 0.2
      s.solid(shift.x, shift.z, b.depth, -low, b.width, low, false)
    })
    for (const a of b.additions) {
      const p = localPoint({ x: b.x, z: b.z, cos: Math.cos(b.heading), sin: Math.sin(b.heading) }, a.x, a.z)
      set({ ...p, y: b.y, heading: b.heading + a.heading }, (s, n, at) => buildAddition(s, n, a, look, land, at))
    }
    set(b, (s, n, at) => dressHouse(s, n, b, look, climate, lot, land, at))
  }
  if (lot.tanks) for (const p of tanksOf(village, lot)) {
    const at = { ...p, y: land.ground(p.x, p.z) + 0.1 }
    set(at, (s, n, spot) => fuelTank(s, n, land, spot))
  }
  for (const p of lot.props) set(p, (s, n, at, flues) => props[p.kind](s, n, p.seed, land, at, flues))
}

/** A wire from the nearest pole to the meter on each house, where one is near enough. */
export function services({ lots, poles }: Village): Wire[] {
  const mast = (b: Building) => localPoint({ x: b.x, z: b.z, cos: Math.cos(b.heading), sin: Math.sin(b.heading) }, b.depth / 2 - 0.38, b.width / 2 + 0.08)
  return lots.flatMap(({ building: b }) => {
    if (b?.kind !== 'house') return []
    const m = mast(b), far = (p: Point) => Math.hypot(p.x - m.x, p.z - m.z)
    const pole = poles.reduce((best, p) => !best || far(p) < far(best) ? p : best, undefined as Village['poles'][number] | undefined)
    return pole && far(pole) < 42 ? [{ from: [pole.x, pole.top - 0.5, pole.z], to: [m.x, b.y + 3.33, m.z], sag: 0.015 * far(pole) } as Wire] : []
  })
}

const colors = { house: '#b9653f', log: '#8d6236', store: '#d39a2d', school: '#c47f1e', church: '#e9e2cf', clinic: '#b33a3a', shed: '#77808a' }
/** The plan drawn from above as an SVG, for checking a village by eye. */
export function drawPlan(village: Village, land: Land = earth) {
  const { center: c, radius, site, road, lots, walks, fences, poles } = village, r = radius + 45, step = r / 60
  const xy = (p: Point) => `${(p.x - c.x).toFixed(1)},${(p.z - c.z).toFixed(1)}`
  const shape = (points: readonly Point[], style: string) => `<polygon points="${points.map(xy).join(' ')}" ${style}/>`
  const line = (points: readonly Point[], style: string) => `<polyline points="${points.map(xy).join(' ')}" fill="none" ${style}/>`
  const box = (p: Pose, u: number, v: number, w: number, d: number) => {
    const frame = { x: p.x, z: p.z, cos: Math.cos(p.heading), sin: Math.sin(p.heading) }
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => localPoint(frame, u + i * w / 2, v + j * d / 2))
  }
  const out: string[] = []
  const base = land.ground(c.x, c.z)
  for (let i = -60; i < 60; i++)
    for (let j = -60; j < 60; j++) {
      const x = c.x + (i + 0.5) * step, z = c.z + (j + 0.5) * step, y = land.ground(x, z)
      const light = 74 + Math.max(-26, Math.min(12, 90 * (land.ground(x - 3, z - 3) - y) / 4.2 + (y - base) * 0.35))
      const fill = land.wet(x, z) ? '#8fb6c9' : `hsl(${Math.floor((y + 1e4) % 2 < 1 ? 82 : 76)} 22% ${light.toFixed(0)}%)`
      out.push(`<rect x="${(i * step).toFixed(2)}" y="${(j * step).toFixed(2)}" width="${(step * 1.03).toFixed(2)}" height="${(step * 1.03).toFixed(2)}" fill="${fill}"/>`)
    }
  if (site.strip) {
    const s = { ...site.strip }
    out.push(shape(box(s, 0, 0, s.width, s.length), 'fill="#b9b3a6" stroke="#776" stroke-width=".6"'))
    for (const k of sides) {
      const frame = { x: s.x, z: s.z, cos: Math.cos(s.heading), sin: Math.sin(s.heading) }, half = s.width / 2 + 10
      const at = (u: number, v: number) => localPoint(frame, u, k * v)
      out.push(shape([at(-half, s.length / 2), at(half, s.length / 2), at(half + 66, s.length / 2 + 440), at(-half - 66, s.length / 2 + 440)],
        'fill="#c33" fill-opacity=".12" stroke="#c33" stroke-width=".7" stroke-dasharray="5 4"'))
    }
  }
  for (const l of lots) out.push(shape(l.outline, 'fill="#fff" fill-opacity=".22" stroke="#665" stroke-width=".35"'))
  for (const w of walks) out.push(line(w.nodes, `stroke="#6b4a2f" stroke-width="${w.width}"`))
  for (const f of fences) for (const [i, j] of f.bays) out.push(line([f.posts[i], f.posts[j]], 'stroke="#333" stroke-width=".4"'))
  for (const l of lots) {
    for (const p of l.props) out.push(`<circle cx="${(p.x - c.x).toFixed(1)}" cy="${(p.z - c.z).toFixed(1)}" r="1.3" fill="${({ rack: '#d4442b', skiff: '#2f6f9f', steam: '#7a3fa0', cache: '#111' } as Record<string, string>)[p.kind] ?? '#555'}"/>`)
    if (l.tanks) for (const t of tanksOf(village, l)) out.push(shape(box({ ...t, y: 0 }, 0, 0, 4.8, 2), 'fill="#eee" stroke="#222" stroke-width=".3"'))
    const b = l.building
    if (!b) continue
    for (const a of b.additions) {
      const p = localPoint({ x: b.x, z: b.z, cos: Math.cos(b.heading), sin: Math.sin(b.heading) }, a.x, a.z)
      out.push(shape(box({ ...p, y: 0, heading: b.heading + a.heading }, 1, 0, 2, a.span), 'fill="#d9b48a" stroke="#222" stroke-width=".3"'))
    }
    out.push(shape(box(b, 0, 0, b.depth, b.width), `fill="${colors[b.kind]}" stroke="#222" stroke-width=".4"`))
    out.push(`<circle cx="${(b.door.x - c.x).toFixed(1)}" cy="${(b.door.z - c.z).toFixed(1)}" r=".9" fill="#fff" stroke="#000" stroke-width=".3"/>`)
    if (b.kind !== 'house' && b.kind !== 'log') out.push(`<text x="${(b.x - c.x).toFixed(1)}" y="${(b.z - c.z + 2).toFixed(1)}" font-size="6" text-anchor="middle" font-family="sans-serif" stroke="#fff" stroke-width="1.4" paint-order="stroke">${b.kind === 'shed' ? 'power house' : b.kind}</text>`)
  }
  for (const p of poles) out.push(`<circle cx="${(p.x - c.x).toFixed(1)}" cy="${(p.z - c.z).toFixed(1)}" r=".7" fill="#000"/>`)
  const homes = lots.filter(l => l.building?.kind === 'house' || l.building?.kind === 'log').length
  const m = new Path([{ x: 0, z: 0 }, { x: 50, z: 0 }]).length
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="1100" viewBox="${-r} ${-r} ${2 * r} ${2 * r}"><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" fill="#eee"/>${out.join('')}
<g font-family="sans-serif" stroke="#fff" stroke-width="2" paint-order="stroke"><text x="${-r + 8}" y="${-r + 16}" font-size="12">${site.name}: ${site.people} people, ${homes} homes, road ${road.length.toFixed(0)} m</text><text x="${-r + 8}" y="${r - 14}" font-size="8">50 m, north up. Red dashes: approach kept clear. White dots: doors.</text></g>
<path d="M${-r + 8} ${r - 6}h${m}" stroke="#000" stroke-width="1.5"/></svg>`
}
