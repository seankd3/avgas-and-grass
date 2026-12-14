// Fuel on the ground: a 20-litre jerry can poured into an 18-US-gallon wing tank, and refilled at
// the avgas drums. Quantities are litres.
export const gallon = 3.785
export const tankCapacity = 18 * gallon // each wing
export const canCapacity = 20
export const pourRate = 1.5 // litres per second through the spout
export const drumRate = 2.4 // litres per second from the drum pump

export type Tanks = { left: number; right: number }
export const startingFuel = (): Tanks => ({ left: 21, right: 17 })

// Pours from the can into a tank for dt seconds. Fuel that does not fit runs over the wing.
export function pour(can: number, tank: number, dt: number, rate = pourRate) {
  const flow = Math.min(can, rate * dt)
  const room = Math.max(0, tankCapacity - tank)
  const into = Math.min(flow, room)
  return { can: can - flow, tank: tank + into, spilled: flow - into }
}

export function fill(can: number, dt: number, rate = drumRate) {
  return Math.min(canCapacity, can + rate * dt)
}

// Fills both wing tanks evenly from a hose or the career's fuel stand. Returns the tanks and what
// actually went in.
export function fillTanks(t: Tanks, liters: number) {
  const room = 2 * tankCapacity - t.left - t.right
  const into = Math.max(0, Math.min(liters, room))
  // Half to each side; what one side cannot take goes to the other.
  const right = Math.min(tankCapacity, t.right + into / 2)
  const left = Math.min(tankCapacity, t.left + into - (right - t.right))
  return { tanks: { left, right: Math.min(tankCapacity, t.right + into - (left - t.left)) }, into }
}

// The float in the sight gauge, 0 to 1.
export const level = (tank: number) => Math.max(0, Math.min(1, tank / tankCapacity))
