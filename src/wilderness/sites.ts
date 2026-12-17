import { altitude, bank, stripDistance, strips } from '../land'
import { inland, region } from '../worldsim'
import { contact } from './water'
import { baseline, type Season } from './seasons'

type Point = { x: number; z: number }
export type SiteDiscovery = Readonly<
  Point & {
    id: string
    name: string
    year: number
    kind: 'woods' | 'lake' | 'survey' | 'bank'
    y: number
    radius: number
    vantage?: Readonly<Point>
    historyNote: string
    salvageParts: readonly string[]
  }
>

function nearestDryShore(x: number, z: number): Point | undefined {
  for (let r = 8; r <= 240; r += 4) {
    const steps = Math.max(16, Math.round((2 * Math.PI * r) / 6))
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2
      const u = x + Math.cos(a) * r,
        v = z + Math.sin(a) * r
      const y = altitude(u, v)
      if (!Number.isFinite(y) || y < 0.18) continue
      const c = contact(u, v, baseline, y)
      if (c.top - c.bed > 0.05) continue
      const sx = Math.abs(altitude(u + 2, v) - altitude(u - 2, v)) / 4
      const sz = Math.abs(altitude(u, v + 2) - altitude(u, v - 2)) / 4
      if (Math.hypot(sx, sz) > 0.55) continue
      return { x: Math.round(u * 10) / 10, z: Math.round(v * 10) / 10 }
    }
  }
  return undefined
}

// Authored locations keep field notes stable across saves. The analytic
// valley lacks the surveyed high lake, so use the northern tarn there.
const clearing = { x: 213, z: 2000 }
const bench = { x: -8730, z: 1800 }

// Exclude stems after sampling so the rest of each stand keeps its RNG sequence.
export function siteClearing(x: number, z: number) {
  return (
    (Math.abs(x - clearing.x) < 6 && Math.abs(z - clearing.z) < 7) ||
    (Math.abs(x - bench.x) < 8 && Math.abs(z - bench.z) < 32)
  )
}

export function generateSites(): SiteDiscovery[] {
  const records: Omit<SiteDiscovery, 'y'>[] = [
    {
      ...clearing,
      id: 'n4182c',
      kind: 'woods',
      name: 'Airplane in the Woods',
      year: 1964,
      radius: 7,
      historyNote:
        'N4182C clipped spruce carrying relief stores after the 1964 quake. The crew walked out along the river.',
      salvageParts: ['tundra wheel hub', 'lift strut', 'steel fuel can'],
    },
    {
      ...(region ? { x: 12764, z: -6192 } : { x: 1540, z: -18078 }),
      id: 'tarn',
      kind: 'lake',
      name: 'Sunken Floatplane',
      year: 1958,
      radius: 7,
      historyNote: 'A leaking float pulled the charter under at its mooring. One pontoon drifted ashore at thaw.',
      salvageParts: ['aluminium float', 'float spreader bars', 'wing spar'],
    },
    {
      ...bench,
      id: 'bench',
      kind: 'survey',
      name: 'Survey Strip & Cache',
      year: 1967,
      radius: 32,
      historyNote:
        'A triangulation crew cut this bench for supply flights. Snow broke the cache roof the following winter.',
      salvageParts: ['DC generator', 'steel tubing bundle', 'cast-iron stove'],
    },
    {
      x: -78.33,
      z: 6160,
      id: 'cutbank',
      kind: 'bank',
      name: 'Cutbank Gear',
      year: 1972,
      radius: 3,
      historyNote:
        'Spring ice took the bar where a mail pilot ground-looped. The river still uncovers pieces each fall.',
      salvageParts: ['landing gear strut', 'axle', 'wingtip ribs'],
    },
  ]
  return records.map((site) => {
    const { x, z, radius, kind } = site
    const y = altitude(x, z)
    const authored = strips.filter((s) => !s.staked)
    const inApproach = authored.some((s) => {
      const dx = x - s.x,
        dz = z - s.z
      return Math.abs(dx * s.cos + dz * s.sin) < 62 && Math.abs(dz * s.cos - dx * s.sin) < s.length / 2 + 440
    })
    if (inApproach || authored.some((s) => stripDistance(s, x, z) < radius + 500))
      throw Error('Site encroaches on airfield or dock: ' + site.id)
    for (const dx of [-1, 0, 1])
      for (const dz of [-1, 0, 1]) {
        const u = x + dx * Math.min(6, radius),
          v = z + dz * radius
        const bed = altitude(u, v)
        const depth = Math.max(-bed, inland(u, v))
        const wet = kind === 'lake'
        if (!Number.isFinite(bed) || Math.abs(bed - y) > 2 || (wet ? depth <= 1.2 : kind !== 'bank' && depth > 0))
          throw Error('Invalid wilderness footprint: ' + site.id)
      }
    if (kind === 'bank' && !(bank(x, z) > 0 && y > 0 && y < 0.35)) throw Error('Cutbank has moved')
    const vantage = kind === 'lake' ? nearestDryShore(x, z) : undefined
    if (kind === 'lake' && !vantage) throw Error('No reachable shore vantage for lake site: ' + site.id)
    return { ...site, y, ...(vantage ? { vantage } : {}) }
  })
}

// Called only for a live walk. A record goes into the pilot's book before
// the dog chooses a lead. Do not point at gear under floodwater.
export function discoveryNear(
  sites: readonly SiteDiscovery[],
  known: readonly string[],
  pilot: Point,
  season: Season = baseline,
) {
  for (const site of sites) {
    if (known.includes(site.id)) continue
    const target = site.vantage && !season.frozenLakes ? site.vantage : site
    const distance = Math.min(
      Math.hypot(target.x - pilot.x, target.z - pilot.z),
      Math.hypot(site.x - pilot.x, site.z - pilot.z),
    )
    if (distance > 65) continue
    if (site.kind === 'bank' && contact(site.x, site.z, season).top > site.y) continue
    if (distance <= 12) return { found: site }
    return { lead: site, target }
  }
}
