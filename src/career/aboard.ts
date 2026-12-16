// What the career has loaded, as the flight model's load: each loadsheet station sits at a station
// on N72AK (inches aft of the datum, up from the thrust line), and the tanks hold what the fuel
// system says is in them.
import type { Load } from '../flight'
import type { Station as Place } from '../sim/parts/n72ak'
import { arms, shiftIn, type Sheet, type Station } from './loadsheet'

const at: Record<Station, Place> = {
  rear: [arms.rear, 0, 0], // the rear seat
  baggage: [arms.baggage, -4, 0], // the baggage compartment behind it
  pod: [arms.pod, -30, 0], // a belly pod under the cabin (judgement)
}

const shifted = ([x, y, z]: Place): Place => [x + shiftIn, y, z]

// `kit` is the pilot's own gear stowed in the baggage bay on foot (guns, cans, tools): it rides at
// the baggage station with the career's freight.
export function aboard(
  sheet: Pick<Sheet, 'stowed'>,
  fuel: [number, number],
  kit: readonly { name: string; kg: number }[] = [],
  companionKg = 0,
): Partial<Load> {
  return {
    passenger: companionKg, // people on the career sheet already travel as named cargo
    baggage: 0,
    fuel,
    cargo: [
      ...sheet.stowed.map((i) => ({ name: i.id, kg: i.kg, at: i.shifted ? shifted(at[i.station]) : at[i.station] })),
      ...kit.map((k) => ({ name: k.name, kg: k.kg, at: at.baggage })),
    ],
  }
}

// Whether two loads differ enough to refit the airplane's mass (refitting every tick is wasteful;
// a litre of fuel makes no difference you can feel).
export function changed(a: Partial<Load> | undefined, b: Partial<Load>) {
  if (!a) return true
  return (
    a.passenger !== b.passenger ||
    (a.cargo?.length ?? 0) !== (b.cargo?.length ?? 0) ||
    a.cargo?.some((item, i) => {
      const next = b.cargo![i]
      return item.kg !== next.kg || item.at.some((v, axis) => v !== next.at[axis])
    }) ||
    Math.abs((a.fuel?.[0] ?? 0) - (b.fuel?.[0] ?? 0)) > 1 ||
    Math.abs((a.fuel?.[1] ?? 0) - (b.fuel?.[1] ?? 0)) > 1
  )
}
