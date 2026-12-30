import type { Behavior, Mammal } from './behavior'
import { footfalls as falls, skeleton, type Skeleton } from './bones'
import { designs } from './designs'

const known = new Map<Mammal, Skeleton>()
/** How a kind of mammal is jointed. */
export function rig(species: Mammal) {
  let found = known.get(species)
  if (!found) known.set(species, (found = skeleton(species, designs[species].frame)))
  return found
}

/** Calls back for each foot that comes down between two strides, in metres right and ahead of the body. */
export const footfalls = (b: Behavior, before: number, scale: number, land: (right: number, ahead: number) => void) =>
  falls(designs[b.species as Mammal].frame, b, before, scale, land)
