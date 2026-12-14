// The PA-18's electrical system counted in watts (Vehicle Build Lab's
// `docs/systems.md`: no volts, fuses or grounds; batteries store watt-hours and
// take up the difference). Its numbers come from `crates/sim/src/electrics.rs`:
// a 12 V, 33 Ah battery on the master (BATT), an alternator on its field switch
// (ALT) that cuts in near 1,000 engine rpm, and the starter, lights, pitot heat
// and radio drawing on the bus.

export const BATTERY = 412 // Wh: 33 Ah at 12.5 V
const CRANK = 3000 // W the charged battery gives at 25 °C (about 250 A at 12 V)
const ACCEPT = 250 // W it takes when flat, tapering as it fills
const ALTERNATOR = 490 // W: 35 A at 14 V
const CUT_IN = 950, // engine rpm where the alternator starts to give
  FULL_AT = 1500 // and where it reaches its rating
export const BUS_VOLTS = 14 // only for the ammeter's scale

// Rated draw of each load, W (incandescent nav lights, a Whelen strobe pack, a
// 100 W PAR-36 landing lamp, a 10 A heated pitot, the radio and GPS, the starter).
export const LOADS = {
  nav: 70,
  strobe: 50,
  landing: 100,
  pitot: 140,
  radio: 25,
  starter: 2200,
}
export type Load = keyof typeof LOADS

export type Electrics = { charge: number } // Wh in the battery

export type Switches = {
  master: boolean // BATT
  alternator: boolean // ALT
  on: Record<Load, boolean>
}

export type Bus = {
  powered: boolean // the master closed and the battery or alternator holding the bus up
  granted: number // share of every load's request it got, 0..1
  alternator: number // W given
  battery: number // W into the battery; negative discharging
  ammeter: number // A, the panel's reading: charge positive, the starter bypasses it
  draw: number // W the loads asked for
}

export const dead = (): Bus => ({ powered: false, granted: 0, alternator: 0, battery: 0, ammeter: 0, draw: 0 })

// Cold takes a battery's capacity and its cranking power: about a third less at -18 °C
// (docs/systems.md) and half its cranking at that cold (accessories.md). The charge is
// still there; the cold battery just can't give the bottom of it until it warms.
const chill = (celsius: number) => Math.min(1, Math.max(0, (25 - celsius) / 43))

/** The charge the battery can give at this temperature, Wh. */
export function usable(e: Electrics, celsius: number) {
  return Math.max(0, e.charge - BATTERY * 0.33 * chill(celsius))
}

/** What the battery can deliver now, W: less as it empties and as it chills. */
export function crankingWatts(e: Electrics, celsius: number) {
  const share = Math.min(1, e.charge / BATTERY)
  return CRANK * Math.sqrt(share) * (1 - 0.5 * chill(celsius))
}

/** Alternator output available at an engine rpm, W. */
export function alternatorWatts(rpm: number) {
  return ALTERNATOR * Math.min(1, Math.max(0, (rpm - CUT_IN) / (FULL_AT - CUT_IN)))
}

/**
 * One step: supplies meet demand. The alternator gives first, the battery takes up the
 * difference within its watt limit, and when neither can, every load gets the same
 * share. Mutates `e`, fills and returns `bus`.
 */
export function balance(e: Electrics, s: Switches, rpm: number, celsius: number, dt: number, bus = dead()) {
  Object.assign(bus, dead())
  if (!s.master) return bus
  let draw = 0,
    starter = 0
  for (const key of Object.keys(LOADS) as Load[])
    if (s.on[key]) {
      draw += LOADS[key]
      if (key === 'starter') starter = LOADS[key]
    }
  // The alternator's field is excited from the bus, so it needs the master too.
  const supply = s.alternator ? alternatorWatts(rpm) : 0
  const room = BATTERY - e.charge
  const stored = usable(e, celsius)
  const limit = Math.min(crankingWatts(e, celsius), (stored * 3600) / dt)
  let battery: number
  if (supply >= draw) {
    // The surplus charges what the battery will take. The regulator holds the rest back.
    const accept = room > 0 ? ACCEPT * Math.sqrt(Math.min(1, room / BATTERY)) + 4 : 0
    battery = Math.min(supply - draw, accept, (room * 3600) / dt)
    bus.alternator = draw + battery
    bus.granted = 1
  } else {
    const deficit = draw - supply
    battery = -Math.min(deficit, limit)
    bus.alternator = supply
    bus.granted = draw > 0 ? (supply - battery) / draw : 1
  }
  e.charge = Math.max(0, e.charge + (battery * dt) / 3600)
  bus.powered = supply > 0 || usable(e, celsius) > 0
  bus.battery = battery
  bus.draw = draw
  // The starter cable runs from the solenoid straight to the battery, round the ammeter.
  bus.ammeter = (battery + starter * bus.granted) / BUS_VOLTS
  return bus
}
