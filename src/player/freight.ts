// Job freight on foot: the rules that keep the on-foot items and the career's record of each load
// in agreement. The career owns where a load is (on the ground, aboard, delivered); the on-foot
// layer owns its pose and whether it is in the pilot's hands. Pure, so it can be tested without a
// scene or a physics world.
import type * as T from 'three'
import type { Load } from '../career/freight'
import type { Station } from '../career/loadsheet'
import { catalog } from './catalog'
import type { Kind } from './inventory'

export type { Load } from '../career/freight'
// What onfoot.ts needs from the career: main.ts passes `career.freight`.
export type FreightPort = {
  revision(): number // changes when a load appears, goes aboard, comes off or goes away
  list(): readonly Load[]
  mesh(id: string): T.Object3D | null
  stations(id: string): Station[]
  secure(): boolean
  load(id: string, station?: Station): true | string
  unload(id: string, x: number, z: number): true | string
  moved(id: string, x: number, z: number): void
}

export type Place = 'world' | 'cargo' | 'carried'
export type Step =
  | { do: 'create'; load: Load } // a load the on-foot layer has no item for yet, placed as the career has it
  | { do: 'stow'; load: Load } // aboard by the career's record, lying on the ground here
  | { do: 'unstow'; load: Load } // on the ground by the career's record, sitting in the cabin here
  | { do: 'collect'; id: string } // the job is over, or the load was lost: the item goes

// Brings the on-foot items in line with the career. An item in the pilot's hands stays there:
// the career only hears about it when it is stowed or set down.
export function reconcile(have: ReadonlyMap<string, Place>, want: readonly Load[]): Step[] {
  const steps: Step[] = []
  const wanted = new Set<string>()
  for (const load of want) {
    wanted.add(load.id)
    const place = have.get(load.id)
    if (!place) steps.push({ do: 'create', load })
    else if (load.at === 'aboard' && place === 'world') steps.push({ do: 'stow', load })
    else if (load.at !== 'aboard' && place === 'cargo') steps.push({ do: 'unstow', load })
  }
  for (const id of have.keys()) if (!wanted.has(id)) steps.push({ do: 'collect', id })
  return steps
}

// Where stowed freight rests, in the aircraft's frame (see anchors.ts): the rear seat cushion, the
// baggage floor behind it, or the belly pod outside, which cannot be seen. Loads lie with their
// long side fore and aft and stack in two piles, a wide one taking the whole seat.
const stations: Record<Station, { at: [number, number, number]; hidden: boolean }> = {
  rear: { at: [0, 0.052, 0.53], hidden: false },
  baggage: { at: [0, -0.29, 1.22], hidden: false },
  pod: { at: [0, -0.6, 0.25], hidden: true },
}
export type Spot = { at: [number, number, number]; turn: boolean; hidden: boolean }
export function layout(stowed: readonly { id: string; station: Station; half: readonly [number, number, number] }[]) {
  const spots = new Map<string, Spot>()
  const piles: Record<Station, [number, number]> = { rear: [0, 0], baggage: [0, 0], pod: [0, 0] }
  for (const s of stowed) {
    const turn = s.half[0] > s.half[2]
    const across = turn ? s.half[2] : s.half[0]
    const pile = piles[s.station]
    const base = stations[s.station]
    let x: number, y: number
    if (across > 0.12) {
      y = Math.max(pile[0], pile[1])
      x = 0
      pile[0] = pile[1] = y + 2 * s.half[1]
    } else {
      const side = pile[0] <= pile[1] ? 0 : 1
      y = pile[side]
      x = side ? 0.11 : -0.11
      pile[side] = y + 2 * s.half[1]
    }
    spots.set(s.id, { at: [base.at[0] + x, base.at[1] + y + s.half[1], base.at[2]], turn, hidden: base.hidden })
  }
  return spots
}

// The pilot's own kit in the baggage bay, for the weight and balance. Freight is weighed by the
// career's load sheet, so it is left out here and counted once.
export function kitAboard(items: Iterable<{ kind: Kind; place: Place; fuel: number }>, fuelKgPerL: number) {
  const out: { name: string; kg: number }[] = []
  for (const it of items)
    if (it.place === 'cargo' && it.kind !== 'freight') out.push({ name: it.kind, kg: catalog[it.kind].mass + it.fuel * fuelKgPerL })
  return out
}
