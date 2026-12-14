// What the career has loaded, as the flight model's load: each loadsheet station sits at a station
// on N72AK (inches aft of the datum, up from the thrust line), and the tanks hold what the fuel
// system says is in them.
import type { Load } from '../flight'
import type { Station as Place } from '../sim/parts/n72ak'
import type { Sheet, Station } from './loadsheet'

const at: Record<Station, Place> = {
  rear: [37, 0, 0], // the rear seat
  baggage: [57, -4, 0], // the baggage compartment behind it
  pod: [40, -30, 0], // a belly pod under the cabin (judgement)
}

export function aboard(sheet: Pick<Sheet, 'stowed'>, fuel: [number, number]): Partial<Load> {
  return {
    passenger: 0,
    baggage: 0,
    fuel,
    cargo: sheet.stowed.map((i) => ({ name: i.id, kg: i.kg, at: at[i.station] })),
  }
}

// Whether two loads differ enough to refit the airplane's mass (refitting every tick is wasteful;
// a litre of fuel or a few hundred grams of cargo makes no difference you can feel).
export function changed(a: Partial<Load> | undefined, b: Partial<Load>) {
  if (!a) return true
  const kg = (l: Partial<Load>) => (l.cargo ?? []).reduce((t, c) => t + c.kg, 0)
  return (
    (a.cargo?.length ?? 0) !== (b.cargo?.length ?? 0) ||
    Math.abs(kg(a) - kg(b)) > 0.25 ||
    Math.abs((a.fuel?.[0] ?? 0) - (b.fuel?.[0] ?? 0)) > 1 ||
    Math.abs((a.fuel?.[1] ?? 0) - (b.fuel?.[1] ?? 0)) > 1
  )
}
