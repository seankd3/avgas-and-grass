import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { clearOf, townGap, type Street } from '../clearings'
import { approach, barren, localPoint, strips, surveyAltitude, surveyLimit } from '../land'
import { ecology } from '../env/ecology'
import { inland, towns as all, wayGap } from '../worldsim'
import harbors from './harbors.json'
import { corners, covers, overlap, solid } from './solid'
import { berths, harborStreet } from './village/harbor'
import { landOn, open, patchOf, raise, type Raised } from './village/raise'

// Those near home. tests/whole.test.ts travels to the rest.
const towns = all.filter(t => Math.max(Math.abs(t.x), Math.abs(t.z)) < surveyLimit)
const streets = towns.flatMap(t => t.streets)
const orderOf = (id: number, street: Street = streets[id]) => {
  const patch = patchOf(street)
  for (let j = 0; j < patch.side; j++)
    for (let i = 0; i < patch.side; i++)
      patch.heights[j * patch.side + i] = surveyAltitude(patch.x + i * patch.cell, patch.z + j * patch.cell)
  return { id, street, patch }
}

describe('towns', () => {
  it('stand on dry ground of their own, off every road and runway', () => {
    expect(towns.length).toBeGreaterThan(1)
    for (const { name, streets } of towns)
      streets.forEach((s, k) => {
        const others = clearOf(streets.filter((_, i) => i !== k))
        for (const l of s.lots)
          for (const p of l.outline) {
            const at = `${name} ${k + 1} at ${p.x}, ${p.z}`
            expect(surveyAltitude(p.x, p.z), at).toBeGreaterThan(0.8)
            expect(inland(p.x, p.z), at).toBe(0)
            expect(approach(p.x, p.z), at).toBe(false)
            expect(wayGap(p.x, p.z), at).toBeGreaterThan(3)
            expect(others(p.x, p.z), at).toBeGreaterThan(3)
            expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(surveyLimit)
          }
      })
  })

  it('keep plants and loose things off every wall, and nothing else', () => {
    for (const s of streets) {
      for (const [x, , z] of s.solids) {
        expect(townGap(x, z), `${s.site.name} at ${x}, ${z}`).toBeLessThan(0)
        expect(barren(x, z)).toBe(true)
        expect(ecology(x, z).canopy).toBe(0)
      }
      const { center: c, radius: r } = s
      expect(townGap(c.x + 3 * r + 9000, c.z)).toBe(Infinity)
    }
  })

  it('are joined to their runway by a road, with nobody living under the approach', () => {
    const fields = strips.filter(s => s.type === 'port')
    expect(fields.length).toBeGreaterThan(0)
    for (const f of fields) {
      const town = towns.find(t => t.name === f.name)!, open = [localPoint(f, -f.width / 2 - 12, 0), localPoint(f, f.width / 2 + 12, 0)]
      for (let v = -f.length / 2; v <= f.length / 2; v += 4) for (const k of [-1, 1]) open.push(localPoint(f, k * (f.width / 2 + 12), v))
      // Follow the bed from beside the runway, a step at a time.
      const seen = new Set<string>(), queue = open.filter(p => wayGap(p.x, p.z) < 0)
      expect(queue.length, `${f.name} has no road at its runway`).toBeGreaterThan(0)
      let reached = false
      while (queue.length && !reached) {
        const { x, z } = queue.pop()!
        reached = town.streets.some(s => s.road.some(p => Math.hypot(p.x - x, p.z - z) < 25))
        for (const [i, j] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
          const p = { x: x + i, z: z + j }, key = `${Math.round(p.x / 2)},${Math.round(p.z / 2)}`
          if (seen.has(key) || wayGap(p.x, p.z) >= 0) continue
          seen.add(key)
          queue.push(p)
        }
      }
      expect(reached, `${f.name}'s road stops short`).toBe(true)
    }
  })

  it('leave every front door open', () => {
    for (const s of streets) {
      const walls = s.solids.map(([x, y, z, w, h, d, heading]) => solid(x, y, z, w, h, d, heading))
      for (const { building: b } of s.lots) {
        if (!b) continue
        const step = corners({ x: b.door.x, z: b.door.z, w: 0.5, d: 0.5 })
        // Decks and steps are walked on. A wall is not.
        expect(walls.some(o => o.y + o.h > b.y + 0.6 && o.y < b.y + 1.5 && overlap(corners(o), step)), `${b.kind} in ${s.site.name}`).toBe(false)
      }
    }
  })

  it('are raised from numbers alone, close to where their walls were set', () => {
    const order = orderOf(0), ground = landOn(order.patch)
    for (const l of order.street.lots) for (const p of l.outline)
      expect(Math.abs(ground.ground(p.x, p.z) - surveyAltitude(p.x, p.z)), `${p.x}, ${p.z}`).toBeLessThan(0.3)
    const built = structuredClone(raise(order)) as Raised
    expect(built.clusters.length).toBeGreaterThan(3)
    // What leans on the houses is solid too, close by one and never as large.
    expect(built.loose.length).toBeGreaterThan(10)
    for (const o of built.loose) {
      expect(o.h).toBeLessThan(1.4)
      expect(Math.min(...order.street.lots.filter(l => l.building).map(l => Math.hypot(l.building!.x - o.x, l.building!.z - o.z)))).toBeLessThan(24)
    }
    const { center } = order.street, y = surveyAltitude(center.x, center.z)
    let triangles = 0
    for (const { pieces } of [{ pieces: built.shell }, ...built.clusters]) {
      const { boxes, merged } = open(pieces)
      if (boxes) triangles += boxes.matrices.length / 16 * 12
      if (!merged) continue
      triangles += merged.index!.count / 3
      merged.computeBoundingBox()
      const box = merged.boundingBox!.translate(new T.Vector3(center.x, y, center.z))
      expect(box.min.y).toBeGreaterThan(-3)
      expect(Math.max(box.max.x - center.x, center.x - box.min.x, box.max.z - center.z, center.z - box.min.z)).toBeLessThan(order.street.radius + 12)
    }
    expect(triangles).toBeGreaterThan(50_000)
    expect(triangles).toBeLessThan(700_000)
  }, 60_000)

  it('give a port a wharf over deep water, on a road from its street', () => {
    const near = harbors.filter(h => towns.some(t => t.name === h.town))
    expect(near.length).toBeGreaterThan(0)
    for (const h of near) {
      const town = towns.find(t => t.name === h.town)!, street = harborStreet(h), afloat = berths(h)
      const built = raise({ ...orderOf(0, street), afloat, harbor: h }), end = street.road.at(-1)!
      expect(town.streets.some(s => s.road.some(p => Math.hypot(p.x - end.x, p.z - end.z) < 1)), `${h.town} road`).toBe(true)
      for (const b of afloat) {
        expect(surveyAltitude(b.x, b.z), `${b.kind} at ${b.x}, ${b.z}`).toBeLessThan(-0.7)
        for (const o of afloat) if (o !== b) expect(Math.hypot(o.x - b.x, o.z - b.z)).toBeGreaterThan(3.2)
      }
      // The planks of the apron can be walked on, and stand clear of the sea.
      const p = localPoint({ x: h.x, z: h.z, cos: Math.cos(h.heading), sin: Math.sin(h.heading) }, 10, 0)
      expect(built.loose.filter(o => covers(o, p.x, p.z)).some(o => Math.abs(o.y + o.h - 3.1) < 0.01)).toBe(true)
      expect(townGap(street.center.x + 3000, street.center.z)).toBe(Infinity)
      // Its yard keeps to the steps of the beach. The marks' shader makes up for 5 cm (marks.ts).
      const { position: q, onLand } = built.marks!.attributes, y0 = surveyAltitude(street.center.x, street.center.z), index = built.marks!.index!
      let under = 0, all = 0
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = index.subarray(i, i + 3)
        if (!onLand.array[a] || !onLand.array[b] || !onLand.array[c]) continue
        const [x, y, z] = [0, 1, 2].map(k => (q.array[3 * a + k] + q.array[3 * b + k] + q.array[3 * c + k]) / 3)
        all++
        if (surveyAltitude(street.center.x + x, street.center.z + z) - y0 > y + 0.05) under++
      }
      expect(all).toBeGreaterThan(5000)
      expect(under / all).toBeLessThan(0.001)
    }
  }, 60_000)
})
