// Finds the working waterfront of each port: a straight stretch of dry shore with deep
// water close in, near its street and off everybody's lot. Run it after towns.ts.
import { readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { clearOf, yards } from '../../src/clearings'
import { approach, bank, stripsBy, stripDistance, surveyAltitude, surveyLimit } from '../../src/land'
import { squaresAbout } from '../../src/roam'
import { inland, loadRegion, moveRegion, towns, wayGap } from '../../src/worldsim'

type Point = { x: number; z: number }
const round = (n: number) => Math.round(n * 100) / 100
const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, i) => from + i * step)

export async function harbors() {
  const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
  await loadRegion(read)
  const out = []
  for (const town of towns.filter(t => t.kind === 'port')) {
    const local = Math.max(Math.abs(town.x), Math.abs(town.z)) < surveyLimit - 1000
    await moveRegion(read, ...local ? [0, 0] as const : squaresAbout(town.x, town.z))
    const gap = clearOf(town.streets, [...yards(false), ...yards(true)]), roads = town.streets.flatMap(s => s.road), why: Record<string, number> = {}
    let best: { x: number; z: number; heading: number; road: Point[]; cost: number } | undefined
    const seen = new Set<string>()
    // Take the straightest and lowest shore there is. Settle for a rougher one only where that finds none.
    for (const rough of [0, 1, 2]) {
      if (best) break
      seen.clear()
      for (const door of roads) for (let a = 0; a < 6.28; a += 0.2) for (let r = 20; r <= 620; r += 8) {
        const x = Math.round((door.x + r * Math.cos(a)) / 6) * 6, z = Math.round((door.z + r * Math.sin(a)) / 6) * 6, key = `${x},${z}`
        if (seen.has(key)) continue
        seen.add(key)
        if (Math.abs(bank(x, z)) > 5) continue
        const no = (reason: string) => { why[reason] = (why[reason] ?? 0) + 1 }
        // Straight out to sea is the way the shore distance falls fastest.
        const dx = bank(x + 25, z) - bank(x - 25, z), dz = bank(x, z + 25) - bank(x, z - 25), d = Math.hypot(dx, dz)
        if (d < 30) { no('point'); continue }
        const heading = Math.atan2(-dz, -dx), cos = Math.cos(heading), sin = Math.sin(heading)
        const at = (u: number, v: number) => ({ x: x + u * cos - v * sin, z: z + u * sin + v * cos })
        const sea = (u: number, v: number) => { const p = at(u, v); return bank(p.x, p.z) }
        if (range(-54 + 9 * rough, 54, 9).some(v => sea(30, v) > -14 + 3 * rough || sea(12, v) > -1 + 2 * rough || sea(-14, v) < 3 - 1.5 * rough)) { no('crooked'); continue }
        if (approach(x, z, 60) || stripsBy(x, z).some(s => stripDistance(s, x, z) < 150)) { no('runway'); continue }
        const ground = range(-46, -16, 6).flatMap(u => range(-50, 50, 10).map(v => ({ ...at(u, v), u })))
        const heights = ground.map(p => surveyAltitude(p.x, p.z))
        if (Math.min(...heights) < 0.9 - 0.1 * rough || Math.max(...heights) > 9 + 4 * rough || ground.some(p => inland(p.x, p.z) > 0)) { no('steep or wet'); continue }
        if (ground.some(p => gap(p.x, p.z) < 5 || wayGap(p.x, p.z) < 3)) { no('lots'); continue }
        const from = at(-40, 2)
        for (const to of [...roads].sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z)).slice(0, 8)) {
          const far = Math.hypot(to.x - from.x, to.z - from.z), n = Math.max(2, Math.ceil(far / 6))
          const bend = 0.06 * far * Math.sin(x + z), road = range(0, n, 1).map(i => {
            const t = i / n, off = bend * Math.sin(Math.PI * t)
            return { x: round(from.x + (to.x - from.x) * t - (to.z - from.z) / far * off), z: round(from.z + (to.z - from.z) * t + (to.x - from.x) / far * off) }
          })
          const lots = clearOf(town.streets.map(s => ({ road: [s.road[0], s.road[0]], lots: s.lots, walks: [] })))
          if (road.some((p, i) => surveyAltitude(p.x, p.z) < 0.8 || inland(p.x, p.z) > 0 || lots(p.x, p.z) < 2.6 && i < n - 1)) { no('no way in'); continue }
          const cost = far + 12 * (Math.max(...heights) - Math.min(...heights))
          if (!best || cost < best.cost) best = { x: round(at(0, 0).x), z: round(at(0, 0).z), heading: Math.round(heading * 1e4) / 1e4, road, cost }
        }
      }
    }
    console.log(town.name, best ? { ...best, road: best.road.length } : 'none', why, seen.size)
    if (best) out.push({ town: town.name, x: best.x, z: best.z, heading: best.heading, road: best.road.flatMap(p => [p.x, p.z]) })
  }
  await writeFile('src/places/harbors.json', JSON.stringify(out, null, 1) + '\n')
}
