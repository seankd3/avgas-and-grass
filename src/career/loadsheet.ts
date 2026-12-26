// Weight and balance for N72AK, a PA-18-150 Super Cub on 29" tundra tires.
// Arms are metres aft of the wing leading edge datum, like the type certificate's inches.
import type { Ground } from './ground'
import type { Place, Surface } from './places'
import { tires } from '../sim/gear'
import { compile } from '../sim/parts/compile'
import { glide } from '../sim/skis'
import { wallow, type Going } from '../sim/soft'

export type Station = 'rear' | 'baggage' | 'pod'
export interface Load {
  id: string
  kg: number
  m3: number
  passenger?: boolean
  hazmat?: boolean
}
export const arms = { rear: 37, baggage: 57, pod: 40 }
export const shiftIn = 7

// A steep climb, hard stop or a sharp vertical jolt breaks static friction.
export function cargoJolt(speed: number, pitch: number, deceleration: number, verticalAcceleration: number) {
  return speed > 6 && (pitch > 0.34 || deceleration > 4 || Math.abs(verticalAcceleration) > 8)
}

export const cub = {
  emptyKg: 476, // 1050 lb with tundra tires, radio and the bush kit
  emptyArm: 0.36,
  maxGrossKg: 794, // 1750 lb normal category
  stcGrossKg: 907, // 2000 lb with the gross weight increase kit
  pilotKg: 82,
  pilotArm: 0.23,
  fuelArm: 0.61,
  fuelL: 136, // two 18 US gallon wing tanks
  longRangeFuelL: 189, // with the 25 gallon tip tanks
  avgasKgPerL: 0.72,
  burnLph: 30, // about 8 gallons an hour at cruise power
  cgFwd: 0.18, // +7.0 in
  cgAft: 0.51, // +20.0 in
  stations: {
    rear: { arm: arms.rear * 0.0254, maxKg: 125, m3: 0.42 },
    baggage: { arm: arms.baggage * 0.0254, maxKg: 45, m3: 0.22 },
    pod: { arm: arms.pod * 0.0254, maxKg: 70, m3: 0.2 },
  } satisfies Record<Station, { arm: number; maxKg: number; m3: number }>,
}

export type Equipment = { pod: boolean; gross: boolean; longRange: boolean; vgs: boolean }
export const stock: Equipment = { pod: false, gross: false, longRange: false, vgs: false }

export interface Stowed extends Load {
  station: Station
  secured?: boolean
  shifted?: boolean
}
export interface Sheet {
  stowed: Stowed[]
  payloadKg: number
  fuelKg: number
  grossKg: number
  maxGrossKg: number
  overGrossKg: number
  cg: number
  cgOk: boolean
  stationKg: Record<Station, number>
}

// Where an item goes when it is loaded: a passenger takes the rear seat, freight fills the rear
// seat area first, then the baggage compartment, then the belly pod if fitted.
export function stationFor(stowed: readonly Stowed[], item: Load, kit: Equipment, target?: Station): Station | string {
  const used = (s: Station) => stowed.filter((i) => i.station === s)
  const room = (s: Station) => {
    const here = used(s)
    const spec = cub.stations[s]
    return {
      kg: spec.maxKg * 1.35 - here.reduce((t, i) => t + i.kg, 0), // bush pilots overload; the sheet says so
      m3: spec.m3 - here.reduce((t, i) => t + i.m3, 0),
    }
  }
  const aboard = stowed.some((i) => i.passenger)
  if (item.passenger) {
    if (target && target !== 'rear') return 'Passengers ride in the rear seat'
    if (aboard) return 'The rear seat is taken'
    if (stowed.some((i) => i.hazmat)) return 'No passengers with fuel aboard'
    if (used('rear').length) return 'Clear the rear seat for the passenger'
    if (room('rear').kg < item.kg || room('rear').m3 < item.m3) return 'No room left aboard'
    return 'rear'
  }
  if (item.hazmat && aboard) return 'No fuel cans with a passenger aboard'
  const order: Station[] = aboard ? ['baggage', 'pod'] : ['rear', 'baggage', 'pod']
  for (const s of order) {
    if (target && target !== s) continue
    if (s === 'pod' && !kit.pod) continue
    const r = room(s)
    if (r.m3 >= item.m3 - 1e-6 && r.kg >= item.kg) return s
  }
  return item.m3 > cub.stations.rear.m3 ? 'Too bulky for the cabin' : 'No room left aboard'
}

export function stowAt(stowed: readonly Stowed[], item: Load, station: Station, kit: Equipment): Stowed | string {
  if (stowed.some(i => i.id === item.id)) return 'Already aboard'
  const result = stationFor(stowed, item, kit, station)
  return result === station ? { ...item, station, secured: !!item.passenger, shifted: false } : result
}

export function moveStowed(stowed: readonly Stowed[], id: string, station: Station, kit: Equipment) {
  const item = stowed.find(i => i.id === id)
  if (!item) return 'Not aboard'
  if (station === item.station) return item
  return stowAt(stowed.filter(i => i !== item), item, station, kit)
}

export function loadSheet(stowed: readonly Stowed[], fuelL: number, kit: Equipment, pilotKg = cub.pilotKg): Sheet {
  const stationKg: Record<Station, number> = { rear: 0, baggage: 0, pod: 0 }
  for (const i of stowed) stationKg[i.station] += i.kg
  const payloadKg = stowed.reduce((t, i) => t + i.kg, 0)
  const fuelKg = fuelL * cub.avgasKgPerL
  const grossKg = cub.emptyKg + pilotKg + fuelKg + payloadKg
  const moment =
    cub.emptyKg * cub.emptyArm +
    pilotKg * cub.pilotArm +
    fuelKg * cub.fuelArm +
    stowed.reduce((t, i) => t + i.kg * (cub.stations[i.station].arm + (i.shifted ? shiftIn * 0.0254 : 0)), 0)
  const cg = moment / grossKg
  const maxGrossKg = kit.gross ? cub.stcGrossKg : cub.maxGrossKg
  return {
    stowed: [...stowed],
    payloadKg,
    fuelKg,
    grossKg,
    maxGrossKg,
    overGrossKg: Math.max(0, grossKg - maxGrossKg),
    cg,
    cgOk: cg >= cub.cgFwd && cg <= cub.cgAft,
    stationKg,
  }
}

// Payload left for freight with a given fuel load.
export const usefulPayload = (fuelL: number, kit: Equipment) =>
  (kit.gross ? cub.stcGrossKg : cub.maxGrossKg) - cub.emptyKg - cub.pilotKg - fuelL * cub.avgasKgPerL

const surfaceDrag: Record<Surface, number> = {
  paved: 1, gravel: 1.1, dirt: 1.12, grass: 1.18, tundra: 1.35, sand: 1.55, rock: 1.25, ice: 1.08, snow: 1.3, water: 9,
}
// Snow and mud eat into what the propeller has left to accelerate with: its pull standing still, N, less
// the rolling. The wings soon lift the wheels out of a little, but what takes nearly all of the pull never
// lets go. Fitted to the airplane itself (tools/going.mjs).
const pull = 3250
function bog(grossKg: number, { going, skis, temperatureC }: Pick<Conditions, 'going' | 'skis' | 'temperatureC'>) {
  if (!going) return 1
  const weight = grossKg * 9.81, load = weight / 2, on = { kind: 'gravel', compaction: 0.9, moisture: 0 } as const, spare = pull / weight - tires.Tundra.roll
  // A ski is held back by what it slides on, all the way until it lifts. On bare gravel that may be never: ten times the run says so.
  if (skis) return 1 / Math.max(0.1, 1 - (wallow(load, planks, on, going).drag / load + glide(on, going, temperatureC, 9).drag - tires.Tundra.roll) / 0.4)
  const held = Math.min(1, wallow(load, tires.Tundra, on, going).drag / load / spare)
  return 1 / (1 - Math.min(0.88, 0.55 * held + 0.45 * held ** 10))
}
const [planks] = compile('Skis').gear.contacts
export interface Conditions {
  surface: Surface
  elevationM: number
  temperatureC: number
  headwindMs: number
  wetness?: number
  going?: Going // the snow and mud the wheels stand in
  skis?: boolean // on skis, not wheels
  engine: number // 0..1 health
}
// Ground roll in metres, scaled from the Super Cub's ~61 m at gross on a calm sea-level day.
export function takeoffRoll(grossKg: number, c: Conditions, kit: Equipment) {
  const isaC = 15 - (6.5 * c.elevationM) / 1000
  const densityAltFt = (c.elevationM + 36.6 * (c.temperatureC - isaC)) * 3.28084
  const vLof = 18 // lift-off speed, m/s
  const wind = Math.max(0.05, 1 - c.headwindMs / vLof) ** 1.9
  const power = 0.6 + 0.4 * Math.max(0, Math.min(1, c.engine))
  return (
    61 *
    (grossKg / cub.maxGrossKg) ** 2 *
    surfaceDrag[c.surface] *
    (1 + 0.18 * Math.max(0, Math.min(1, c.wetness ?? 0))) *
    (1 + 0.12 * Math.max(0, densityAltFt) / 1000) *
    wind *
    bog(grossKg, c) *
    (kit.vgs ? 0.88 : 1) /
    power
  )
}
// Heaviest takeoff that leaves half the strip as margin.
export function maxTakeoffKg(stripM: number, c: Conditions, kit: Equipment) {
  const allowed = stripM / 1.5
  const at = takeoffRoll(cub.maxGrossKg, c, kit)
  return Math.min(kit.gross ? cub.stcGrossKg : cub.maxGrossKg, cub.maxGrossKg * Math.sqrt(allowed / at))
}

// Use the runway end facing the nose. Weather vectors point downwind.
export function departure(strip: Place, heading: number, grossKg: number, kit: Equipment,
  air: { wx: number; wz: number; temperatureC: number; wetness: number; engine: number; going?: Going; skis?: boolean }) {
  const direction = Math.cos(heading - strip.heading) >= 0 ? 1 : -1
  const headwindMs = direction * (air.wz * Math.cos(strip.heading) - air.wx * Math.sin(strip.heading))
  const roll = takeoffRoll(grossKg, { ...air, surface: strip.surface, elevationM: strip.y, headwindMs }, kit)
  return { roll: Math.ceil(roll), length: strip.length, surface: strip.surface, wet: air.wetness > 0.1, snowy: Math.max(air.going?.fresh ?? 0, air.going?.old ?? 0) > 0.02 }
}

export interface LiveLoad {
  grossKg: number
  arm: number
  forward: number
  aft: number
  baggageKg: number
  companionKg?: number
  roll?: ReturnType<typeof departure>
  ground?: Ground // the state of the strip under this load
  grounded?: boolean
}
