export type Hud = {
  airspeed: number
  height: number
  climb: number
  power: number
  heading: number
  bearing: number
  distance: number
}
export type Inputs = { power: number; pitch: number; roll: number; rudder: number; brake: boolean }
export function createPilot(runwayHalf: number): { readonly phase: string; step(h: Hud, dt: number): Inputs }
export function createKeys(): (c: Inputs, ticks: number) => Inputs
