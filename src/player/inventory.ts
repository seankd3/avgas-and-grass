// What the player carries. A long gun on the sling, a revolver in the holster, and at most one
// bulky thing in both hands: some of the pilot's kit, or a job's freight. Bulky things are never
// put away: to draw a gun you set them down.
export type Kit = 'shotgun' | 'revolver' | 'jerrycan' | 'toolbox' | 'crate' | 'firewood' | 'shovel' | 'snowshoes' | 'planks'
export type Kind = Kit | 'freight'
export type Slot = 'long' | 'side' | 'hands'
export const slotOf: Record<Kind, Slot> = {
  shotgun: 'long',
  revolver: 'side',
  jerrycan: 'hands',
  toolbox: 'hands',
  crate: 'hands',
  firewood: 'hands',
  shovel: 'hands',
  snowshoes: 'hands',
  planks: 'hands',
  freight: 'hands',
}
export const isGun = (k: Kind) => slotOf[k] !== 'hands'

export type Carried = { id: string; kind: Kind }
export type Inventory = {
  long: Carried | null
  side: Carried | null
  hands: Carried | null
  feet?: Carried | null // snowshoes, strapped on
  held: Slot | null // never points at an empty slot; always 'hands' while hands is full
}
export const empty = (): Inventory => ({ long: null, side: null, hands: null, held: null })

export const heldItem = (inv: Inventory) => (inv.held ? inv[inv.held] : null)

// Picks something up into its slot and holds it. Whatever was in that slot is dropped, and so is
// a bulky thing if a gun comes into the hands.
export function pickUp(inv: Inventory, item: Carried): { inv: Inventory; dropped: Carried[] } {
  const slot = slotOf[item.kind]
  const dropped: Carried[] = []
  const next = { ...inv }
  const previous = next[slot]
  if (previous) dropped.push(previous)
  if (slot !== 'hands' && next.hands) {
    dropped.push(next.hands)
    next.hands = null
  }
  next[slot] = item
  next.held = slot
  return { inv: next, dropped }
}

// Lets go of whatever is in the hands. The next gun is not drawn automatically.
export function drop(inv: Inventory): { inv: Inventory; dropped: Carried | null } {
  const item = heldItem(inv)
  if (!item || !inv.held) return { inv, dropped: null }
  return { inv: { ...inv, [inv.held]: null, held: null }, dropped: item }
}

// Y, like a shooter's weapon swap: between the two guns, or between the one gun and empty hands.
// From empty hands it draws the long gun first. Holding something bulky sets it down first.
export function cycle(inv: Inventory): { inv: Inventory; dropped: Carried | null } {
  if (inv.held === 'hands') {
    const { inv: next, dropped } = drop(inv)
    return { inv: { ...next, held: next.long ? 'long' : next.side ? 'side' : null }, dropped }
  }
  const next: Slot | null =
    inv.held === 'long' ? (inv.side ? 'side' : null) : inv.held === 'side' ? (inv.long ? 'long' : null) : inv.long ? 'long' : inv.side ? 'side' : null
  return { inv: { ...inv, held: next }, dropped: null }
}

// Holding Y puts the gun away for empty hands.
export const holster = (inv: Inventory): Inventory => (inv.held === 'hands' ? inv : { ...inv, held: null })

// 1, 2, 3 on the keyboard: long gun, revolver, the bulky thing (or empty hands).
export function select(inv: Inventory, slot: Slot | null): { inv: Inventory; dropped: Carried | null } {
  if (slot === inv.held) return { inv, dropped: null }
  if (slot && !inv[slot]) return { inv, dropped: null }
  if (inv.held === 'hands') {
    const { inv: next, dropped } = drop(inv)
    return { inv: { ...next, held: slot === 'hands' ? null : slot }, dropped }
  }
  return { inv: { ...inv, held: slot }, dropped: null }
}

// Removes a carried item by id, for stowing it in the aircraft.
export function remove(inv: Inventory, id: string): Inventory {
  const next = { ...inv }
  for (const slot of ['long', 'side', 'hands'] as const)
    if (next[slot]?.id === id) {
      next[slot] = null
      if (next.held === slot) next.held = null
    }
  if (next.feet?.id === id) next.feet = null
  return next
}

export const carried = (inv: Inventory) => [inv.long, inv.side, inv.hands, inv.feet].filter((c): c is Carried => !!c)

// Snowshoes go from the hands to the feet, and back into empty hands.
export const strapOn = (inv: Inventory): Inventory =>
  inv.hands?.kind === 'snowshoes' && !inv.feet ? { ...inv, feet: inv.hands, hands: null, held: null } : inv
export const strapOff = (inv: Inventory): Inventory =>
  inv.feet && !inv.hands ? { ...inv, hands: inv.feet, feet: null, held: 'hands' } : inv

// Bulky things slow the walk, and the crate keeps you from sprinting. Freight slows it by its
// weight (`kg`): light loads still allow a jog; past 30 kg (a crate of parts, a barrel stove, a
// quarter of moose) it is a slow plod with the load on the shoulder, and no jumping.
export function burden(inv: Inventory, kg = 0) {
  const k = inv.hands?.kind
  if (k === 'freight') return { speed: Math.min(0.85, Math.max(0.45, 0.9 - kg * 0.008)), sprint: kg < 15, jump: kg < 30 }
  return k === 'crate' ? { speed: 0.72, sprint: false, jump: true } : k ? { speed: 0.85, sprint: true, jump: true } : { speed: 1, sprint: true, jump: true }
}
