import { Plane, neutral, step, type Wheels } from '../src/flight'
import { laid, packed, turf, type Ground } from './laid'
import { firm, type Going } from '../src/sim/soft'
import { Pilot } from './pilot'
import { cub, stock, takeoffRoll } from '../src/career/loadsheet'
export { loadRegion } from '../src/worldsim'

// Measures what snow and mud do to a take-off, for going.test.ts and tools/going.mjs.

const snow = (fresh: number, more: Partial<Going> = {}): Ground => ({ going: { fresh, ...more }, on: packed })
export const grounds = {
  bare: { going: {}, on: packed },
  'powder 5 cm': snow(0.05), 'powder 10 cm': snow(0.1), 'powder 20 cm': snow(0.2), 'powder 40 cm': snow(0.4), 'powder 60 cm': snow(0.6),
  'crust 20 cm': snow(0.2, { crust: 1 }), 'crust 40 cm': snow(0.4, { crust: 1 }),
  'wet snow 10 cm': snow(0.1, { damp: 1 }), 'wet snow 20 cm': snow(0.2, { damp: 1 }), 'glazed 10 cm': snow(0.1, { glaze: 1 }),
  'packed track 20 cm': snow(0.2, { packed: 0.14 }),
  'dry tundra': { going: {}, on: turf },
  'soaked tundra, high': { going: { soak: 1, low: 0 }, on: turf },
  'soaked tundra, low': { going: { soak: 1, low: 1 }, on: turf },
  'soaked gravel strip': { going: { soak: 1, low: 0.4 }, on: packed },
} satisfies Record<string, Ground>

/** Freight that brings the airplane to its 1,750 lb gross. */
export const full = 156
/**
 * The ground covered from rest at full throttle and full flap until it stays up: the stick right back
 * until `back` m/s, as in any soft field, then a little below the three-point attitude.
 */
export function takeoff({ going, on }: Ground, wheels: Wheels, freight = 0, seconds = 40, back = 6, pitch = 0.15, watch?: (p: Plane, t: number) => void) {
  laid.on = on
  try {
    const p = new Plane(), pilot = new Pilot()
    p.wheels = wheels
    p.setLoad({ passenger: freight })
    p.flaps = 1
    p.reset()
    p.coordinate = false
    p.surfaceWetness = going.soak ?? 0
    p.going = [0, 1, 2].map(() => ({ ...firm(), ...going }))
    for (let i = 0; i < 1 / step; i++) p.tick({ ...neutral, rpm: 0, engine: 0 })
    const { x, z, heading } = p
    p.throttle = 1
    let off = Infinity, up = 0, most = 0, t = 0
    for (; t < seconds; t += step) {
      p.tick({ ...neutral, power: 1, pitch: p.groundSpeed < back ? 1 : pilot.attitude(p, pitch), roll: pilot.bank(p, 0), rudder: Math.max(-1, Math.min(1, 12 * (heading - p.heading) - 3 * p.yawRate)) })
      most = Math.max(most, p.groundSpeed)
      watch?.(p, t)
      if (p.crash || p.damage.parts.prop > 0.5 || (t > 12 && most < 1.5)) break
      if (p.wheelContacts.some(w => w.load > 0)) up = 0
      else if (!up) { off = Math.hypot(p.x - x, p.z - z); up = step }
      else if ((up += step) > 0.7) break
    }
    if (!(up > 0.7)) off = Infinity
    return { off, most, run: Math.hypot(p.x - x, p.z - z), stuck: most < 1.5, mass: p.mass, p, t }
  } finally {
    laid.on = undefined
  }
}

/** What tools/going.mjs prints. */
export function table(only = '') {
  const kinds = (['Tundra', 'Standard'] as const).flatMap(w => [0, full].map(kg => [w, kg] as const))
  console.log(''.padEnd(22) + kinds.map(([w, kg]) => `${w} ${kg ? 'full' : 'light'}`.padEnd(17)).join('') + 'load sheet, full')
  if (!only) console.log(kinds.map(([w, kg]) => takeoff({ going: {}, on: packed }, w, kg, 0.01).mass.toFixed(0) + ' kg').join('  '))
  for (const [name, g] of Object.entries(grounds)) if (name.includes(only)) {
    const cells = kinds.map(([w, kg]) => {
      const { off, most, p } = takeoff(g, w, kg)
      return (off < Infinity ? `${off.toFixed(0)} m` : p.damage.parts.prop > 0.5 ? 'on its nose' : most < 1.5 ? 'stuck' : `no, ${most.toFixed(0)} m/s`).padEnd(17)
    })
    const c = { surface: 'gravel', elevationM: 0, temperatureC: 15, headwindMs: 0, engine: 1 } as const
    const sheet = takeoffRoll(cub.maxGrossKg, { ...c, going: { ...firm(), ...g.going } }, stock)
    console.log(name.padEnd(22) + cells.join('') + `${sheet.toFixed(0)} m`)
  }
}
