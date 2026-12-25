// Entry for tools/season.mjs: many careers over matched seeds, on the land the game ships.
import { fare } from '../src/career/economy'
import { placesFrom } from '../src/career/places'
import { season, styles, type Season } from '../src/career/season'
import { altitude, strips } from '../src/land'
import { loadRegion } from '../src/worldsim'

const mean = (v: number[]) => Math.round(v.reduce((a, b) => a + b, 0) / Math.max(1, v.length))
const at = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))]
function summary(list: Season[]) {
  const total = (pick: (s: Season) => Record<string, number | undefined>) => {
    const out: Record<string, number> = {}
    for (const s of list) for (const [k, n] of Object.entries(pick(s))) out[k] = (out[k] ?? 0) + n! / list.length
    return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, Math.round(n * 10) / 10]))
  }
  const ends = list.map((s) => s.worth) // what they closed with, less the repairs still owed
  return {
    end: { worst: at(ends, 0), fifth: at(ends, 0.2), middle: at(ends, 0.5), best: at(ends, 1) },
    netADay: mean(ends.map((e, i) => (e - 2400) / list[i].days)), lowest: Math.min(...list.map((s) => s.lowest)),
    redDays: mean(list.map((s) => s.redDays)), owed: mean(list.map((s) => s.owed)), broke: list.filter((s) => s.broke).length + ' of ' + list.length,
    crashes: mean(list.map((s) => s.crashes * 10)) / 10, flownHours: mean(list.map((s) => s.flown)),
    earned: mean(list.map((s) => s.earned)), insured: mean(list.map((s) => s.insured)), spent: total((s) => s.spent), jobs: total((s) => s.jobs), results: total((s) => s.results),
  }
}
export async function run(read: (name: string) => Promise<Uint8Array>, seeds: number, days: number) {
  await loadRegion(read)
  const places = placesFrom(strips)
  const quote = { trips: 1, urgent: false, difficulty: 1, weather: 1, standing: 50 }
  const fares = {
    'short hop, 2 km, 40 kg': fare({ ...quote, meters: 2000, kg: 40 }),
    'typical job, 15 km, 90 kg': fare({ ...quote, meters: 15000, kg: 90 }),
    'light run, 180 km, 40 kg': fare({ ...quote, meters: 180000, kg: 40 }),
  }
  const careers = Object.fromEntries(styles.map((s) => [s.name, summary(Array.from({ length: seeds }, (_, i) => season(places, altitude, 1997 + i * 7, s, days)))]))
  return { fares, days, seeds, careers }
}
