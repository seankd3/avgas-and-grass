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
// Below about a third of its watts the starter solenoid chatters and the pinion won't turn the crank.
export const STARTER_ENGAGE = 0.35

// Rated draw of each load, W (incandescent nav lights, a Whelen strobe pack, a
// 100 W PAR-36 landing lamp, a 10 A heated pitot, the radio and GPS, the starter).
export const LOADS = {
  nav: 70,
  strobe: 50,
  landing: 100,
  pitot: 140,
  radio: 25,
  tape: 9, // the cassette player wired to the bus (src/cockpit/tape.ts), while its motor turns
  starter: 2200,
}
export type Load = keyof typeof LOADS

export type Electrics = { charge: number } // Wh in the battery

/**
 * Wear on the charging system and battery, each 0 new .. 1 worn out. `belt`: the alternator
 * belt glazed by slipping, so it carries less. `battery`: plates sulfated by standing discharged,
 * so it holds and gives less.
 */
export type ElectricWear = { belt: number; battery: number }

export type Switches = {
  master: boolean // BATT
  alternator: boolean // ALT
  on: Partial<Record<Load, boolean>>
}

export type Bus = {
  powered: boolean // the master closed and the battery or alternator holding the bus up
  granted: number // share of every load's request it got, 0..1
  alternator: number // W given
  battery: number // W into the battery; negative discharging
  ammeter: number // A, the panel's reading: charge positive, the starter bypasses it
  draw: number // W the loads asked for
  volts: number // V on the bus: the regulator's setpoint, or the battery's terminals under load
  slip: number // W the alternator was asked for that a slipping belt could not carry
}

export const dead = (): Bus => ({
  powered: false,
  granted: 0,
  alternator: 0,
  battery: 0,
  ammeter: 0,
  draw: 0,
  volts: 0,
  slip: 0,
})

// Cold takes a battery's capacity and its cranking power: about a third less at -18 °C
// (docs/systems.md) and half its cranking at that cold (accessories.md). The charge is
// still there; the cold battery just can't give the bottom of it until it warms.
const chill = (celsius: number) => Math.min(1, Math.max(0, (25 - celsius) / 43))

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/** What the battery holds when full, Wh: sulfated plates hold up to 70 % less. */
export function capacity(wear?: ElectricWear) {
  return BATTERY * (1 - 0.7 * clamp(wear?.battery ?? 0))
}

/** The charge the battery can give at this temperature, Wh. */
export function usable(e: Electrics, celsius: number, wear?: ElectricWear) {
  return Math.max(0, e.charge - capacity(wear) * 0.33 * chill(celsius))
}

/** What the battery can deliver now, W: less as it empties, as it chills and as it sulfates. */
export function crankingWatts(e: Electrics, celsius: number, wear?: ElectricWear) {
  const share = Math.min(1, e.charge / capacity(wear))
  return CRANK * Math.sqrt(share) * (1 - 0.5 * chill(celsius)) * (1 - 0.6 * clamp(wear?.battery ?? 0))
}

// Volts. A lead-acid battery rests at 11.8 V flat to 12.8 V full; its internal resistance is set
// so that at its cranking limit the terminals sag to 65 % of that: about 10.4 V cranking warm and
// 8.3 V cold-soaked at -18 °C, where cold thickens the electrolyte. The regulator holds 14.2 V.
export const SETPOINT = 14.2
const SAG = 0.65

/** The battery's resting voltage, V, from its state of charge. */
export function restingVolts(e: Electrics, wear?: ElectricWear) {
  return 11.8 + clamp(e.charge / capacity(wear))
}

/** The battery's internal resistance, ohm: higher cold, flat and sulfated. */
export function resistance(e: Electrics, celsius: number, wear?: ElectricWear) {
  const v = restingVolts(e, wear)
  return (SAG * (1 - SAG) * v * v) / Math.max(1, crankingWatts(e, celsius, wear))
}

/** The battery's terminal voltage, V, giving `watts` (negative: taking them in). */
export function terminalVolts(e: Electrics, celsius: number, watts: number, wear?: ElectricWear) {
  const v = restingVolts(e, wear),
    r = resistance(e, celsius, wear)
  if (watts <= 0) return v - (watts / v) * r
  // P = V I and V = E - I R: the smaller root, or the sag at maximum power past it.
  const amps = (v - Math.sqrt(Math.max(0, v * v - 4 * r * watts))) / (2 * r)
  return v - amps * r
}

/** Alternator output available at an engine rpm, W. */
export function alternatorWatts(rpm: number) {
  return ALTERNATOR * Math.min(1, Math.max(0, (rpm - CUT_IN) / (FULL_AT - CUT_IN)))
}

// The V-belt from the crank pulley carries power in proportion to its speed and its grip. New
// and warm it carries 800 W at 1,500 rpm, above the alternator's rating; a cold, stiff belt grips
// 40 % less at -18 °C, and glazing takes the rest. Slipping glazes it: a full slip ruins it in
// about five minutes. Even carrying its load it wears out over about 2,000 hours.
const BELT_GRIP = 800,
  GLAZE = 1 / 300, // per second of full slip
  BELT_LIFE = 2000 * 3600 // s at the alternator's rating

/** The power the alternator belt can carry at an engine rpm, W. */
export function beltWatts(rpm: number, celsius: number, wear?: ElectricWear) {
  return BELT_GRIP * (Math.max(0, rpm) / FULL_AT) * (1 - 0.4 * chill(celsius)) * (1 - clamp(wear?.belt ?? 0))
}

// Standing below half charge the plates sulfate: a battery left flat for a few days is ruined.
const SULFATE = 1 / (72 * 3600) // per second, flat

/**
 * One step: supplies meet demand. The alternator gives first, the battery takes up the
 * difference within its watt limit, and when neither can, every load gets the same
 * share. Mutates `e`, fills and returns `bus`.
 */
export function balance(
  e: Electrics,
  s: Switches,
  rpm: number,
  celsius: number,
  dt: number,
  bus = dead(),
  wear?: ElectricWear,
) {
  // A bad step must not overwrite the bus or write NaN into the battery or the wear for good.
  if (!Number.isFinite(dt) || dt <= 0) return bus
  Object.assign(bus, dead())
  const full = capacity(wear)
  e.charge = Math.min(e.charge, full)
  if (wear) wear.battery = clamp(wear.battery + SULFATE * clamp(1 - (2 * e.charge) / full) * dt)
  if (!s.master) return bus
  let draw = 0,
    starter = 0
  for (const key of Object.keys(LOADS) as Load[])
    if (s.on[key]) {
      draw += LOADS[key]
      if (key === 'starter') starter = LOADS[key]
    }
  // The alternator's field is excited from the bus, so it needs the master too.
  const room = full - e.charge
  const accept = room > 0 ? Math.min(ACCEPT * Math.sqrt(Math.min(1, room / BATTERY)) + 4, (room * 3600) / dt) : 0
  let supply = s.alternator ? alternatorWatts(rpm) : 0
  // With wear tracked, the belt carries what it can of what the bus and battery ask for.
  if (wear && supply > 0) {
    const asked = Math.min(supply, draw + accept)
    const carried = beltWatts(rpm, celsius, wear)
    if (asked > carried) {
      bus.slip = asked - carried
      supply = carried
    }
    wear.belt = clamp(
      wear.belt + (GLAZE * (bus.slip / Math.max(asked, 1)) + Math.min(supply, asked) / ALTERNATOR / BELT_LIFE) * dt,
    )
  }
  const stored = usable(e, celsius, wear)
  const limit = Math.min(crankingWatts(e, celsius, wear), (stored * 3600) / dt)
  let battery: number
  if (supply >= draw) {
    // The surplus charges what the battery will take. The regulator holds the rest back.
    battery = Math.min(supply - draw, accept)
    bus.alternator = draw + battery
    bus.granted = 1
  } else {
    const deficit = draw - supply
    battery = -Math.min(deficit, limit)
    bus.alternator = supply
    bus.granted = draw > 0 ? (supply - battery) / draw : 1
  }
  // The regulator holds its setpoint while the alternator has more to give; flat out, or not
  // turning, the bus sits at the battery's terminals.
  const regulated = supply > 0 && supply - draw > battery + 1e-9
  bus.volts = regulated ? SETPOINT : Math.min(SETPOINT, terminalVolts(e, celsius, -battery, wear))
  e.charge = Math.max(0, e.charge + (battery * dt) / 3600)
  bus.powered = supply > 0 || usable(e, celsius, wear) > 0
  if (!bus.powered) bus.volts = 0
  bus.battery = battery
  bus.draw = draw
  // The starter cable runs from the solenoid straight to the battery, round the ammeter.
  bus.ammeter = (battery + starter * bus.granted) / BUS_VOLTS
  return bus
}
