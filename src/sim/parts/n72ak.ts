// N72AK as a parts list: a PA-18-150, as the type certificate and the owner's
// handbook give it, on the gear the game draws. Every number the flight model uses is compiled
// from here (./compile.ts), so changing a part or the loading changes how it flies.
//
// Sources, cited by key below:
// - TCDS: FAA Aircraft Specification 1A2 (Sensenich's copy), Model PA-18 "150": datum the wing
//   leading edge, seats at +11 and +37 in, baggage 50 lb at +57, fuel 36 gal in two wing tanks at
//   +24, oil 8 qt at −36, C.G. range +14.0 to +20.0 at 1750 lb and +10.5 to +20.0 at 1300 lb or
//   less, main wheels at +2, tailwheel at +200, propeller at −57, control travels.
// - POH: PA-18 owner's handbook (PA-18-150), Section I specifications and Section III
//   operation; Section VI rigging.
// - BL: Vehicle Build Lab's research (crates/aero, crates/buildlab/src/examples/cub.rs,
//   docs/research/cub-upgrades.md), which cites its own sources.
// - Hoerner: Fluid-Dynamic Drag (1965), through Build Lab's `drag.rs`.
// - Drawn: the game's own model (src/airframe/*), where the parts list must match what the player
//   sees: the gear, the propeller hub, the flap and aileron spans.
// - Judgement: an estimate, marked as one, where no source gives the number.
//
// Positions are stations in inches: [arm aft of the datum, waterline up from the thrust line,
// buttline to the right]. Masses are in pounds.

import { IN } from './units'

export type Station = [arm: number, wl: number, bl: number]

export type Mass = {
  name: string
  lb: number
  at: Station
  // A part spread evenly along an axis (0 arm, 2 buttline) over this many inches, for its inertia.
  spread?: [axis: 0 | 1 | 2, length: number]
  // Mirrored to the left at −bl, each side `lb`.
  pair?: boolean
  wheels?: boolean // comes off with the wheels when the floats go on
  hubs?: boolean // comes off when skis go on the axles
  source: string
}

export type Control = { kind: 'flap' | 'aileron' | 'elevator' | 'rudder'; from: number; to: number; share: number }

export type Surface = {
  name: string
  kind: 'wing' | 'htail' | 'vtail'
  section: 'usa35b' | 'tail'
  root: Station // leading edge at the root
  span: number // in, root to tip along the surface
  chord: number // in
  round: number // in from the tip over which the planform rounds off (elliptically)
  dihedral: number // deg; a vertical surface is 90
  incidence: number // deg at the root, leading edge up
  washout: number // deg less at the tip
  mirror: boolean
  strips: number
  efficiency: number // span efficiency for its induced angle
  controls: Control[]
  source: string
}

export type Blade = [rOverR: number, chordOverD: number, thicknessOverChord: number, pitchOverD: number]

export const datum = {
  // Where the TCDS datum, the wing's leading edge, sits in the game's body frame (metres forward
  // of and above the airplane's reference point). Placed so the TCDS main-wheel arm (+2 in) falls
  // on the drawn main axle (0.56 m forward), which also puts the TCDS propeller arm (−57) within
  // 4 cm of the drawn hub.
  forward: 0.56 + 2 * IN,
  // The thrust line, the drawn propeller hub's height.
  up: 0.034,
}

// Pitot opening on the drawn left wing, in body metres (forward, up, right).
export const pitotHead: [number, number, number] = [datum.forward + 0.148, 0.84, -2.32]

// Axles at rest, in body stations. Arms from TCDS items 201(a) and 203(g).
// Waterlines are estimates for the bungee legs and leaf spring, giving an
// 11.5° stance on 29 in tyres. Track is the drawn half-track in metres.
export const gear = {
  main: [2, -45, 0] as Station,
  tail: [200, -16.5, 0] as Station,
  track: 0.99,
  tailwheelRadius: 3 * IN,
}

export const empty: Mass[] = [
  // Engine compartment, ahead of the firewall.
  { name: 'Lycoming O-320-A2B, dry', lb: 244, at: [-42, 0, 0], source: 'Lycoming O-320 dry weight 244 lb; its centre 13 in behind the propeller flange at −55 (BL cub.rs FLANGE_ARM; judgement)' },
  { name: 'Sensenich 74DM6-0-56 propeller', lb: 30, at: [-57, 0, 0], source: 'TCDS item 5(a): +30 lb at (−57)' },
  { name: 'Spinner', lb: 2, at: [-60, 0, 0], source: 'judgement' },
  { name: 'Engine mount', lb: 11, at: [-28, -4, 0], source: 'judgement' },
  { name: 'Crossover exhaust', lb: 11, at: [-38, -10, 0], source: 'POH: stainless crossover exhaust; mass judgement' },
  { name: 'Cowling and nose bowl', lb: 18, at: [-42, 2, 0], source: 'judgement' },
  { name: 'Oil cooler', lb: 3, at: [-53, -2, 0], source: 'TCDS item 112: +3 lb at (−53)' },
  { name: 'Carburettor, airbox and baffles', lb: 8, at: [-34, -8, 0], source: 'judgement' },
  { name: 'Starter', lb: 18, at: [-26, -4, 0], source: 'judgement (the optional electrical system, which N72AK has)' },
  { name: 'Generator', lb: 11, at: [-52, -6, 0], source: 'judgement' },
  { name: 'Firewall', lb: 6, at: [-24, 0, 0], source: 'judgement' },
  // Fuselage.
  { name: 'Battery, 12 V 33 Ah', lb: 25, at: [72, 4, 8], source: 'POH: 33 Ah battery; the ELT sits just aft of it on the upper right fuselage; arm judgement' },
  { name: 'Fuselage frame', lb: 95.3, at: [55, -2, 0], spread: [0, 214], source: 'BL cub.rs: 97.5 lb weighed with its fin, less the fin (2.2 lb); centre judgement' },
  { name: 'Fuselage fabric, formers and stringers', lb: 38, at: [70, 0, 0], spread: [0, 200], source: 'judgement' },
  { name: 'Windshield', lb: 5, at: [-10, 20, 0], source: 'judgement' },
  { name: 'Doors and side windows', lb: 12, at: [20, 8, 0], source: 'judgement' },
  { name: 'Skylight', lb: 2, at: [10, 38, 0], source: 'judgement' },
  { name: 'Floorboards, seats and belts', lb: 22, at: [22, -14, 0], source: 'judgement' },
  { name: 'Instrument panel and instruments', lb: 14, at: [-12, 12, 0], source: 'judgement' },
  { name: 'Sticks, cables, torque tube and trim jackscrew', lb: 22, at: [80, -6, 0], spread: [0, 150], source: 'judgement' },
  { name: 'Wiring, switches and lights', lb: 12, at: [30, 6, 0], source: 'judgement' },
  { name: 'Upholstery and headliner', lb: 10, at: [35, 4, 0], source: 'judgement' },
  { name: 'Fuel lines, header tanks and valve', lb: 5, at: [5, 10, 0], source: 'POH: a 2 qt header tank for each wing tank; judgement' },
  { name: 'Unusable fuel, 1 gal', lb: 6, at: [24, 38, 0], source: 'judgement; fuel arm TCDS' },
  // Wings, each side.
  { name: 'Wing panel with flap and aileron', lb: 88, at: [22, 39, 113], spread: [2, 197], pair: true, source: 'judgement; its centre at 35 % of the chord' },
  { name: 'Wing tank (empty)', lb: 9, at: [24, 38, 38], pair: true, source: 'TCDS fuel arm +24; mass judgement' },
  { name: 'Lift struts and jury struts', lb: 13, at: [22, 10, 55], spread: [2, 100], pair: true, source: 'judgement' },
  // Tail.
  { name: 'Stabilisers, elevators and trim', lb: 30, at: [178, 4, 0], spread: [2, 123], source: 'judgement' },
  { name: 'Fin and rudder', lb: 8.2, at: [190, 24, 0], source: 'BL cub.rs: fin 2.2 lb; rudder judgement' },
  { name: 'Tail brace wires and fittings', lb: 4, at: [180, 10, 0], source: 'judgement' },
  // Gear (the tyres are the tyre part's).
  { name: 'Main gear vees, bungees and axles', wheels: true, lb: 36, at: [4, -24, 0], source: 'judgement' },
  { name: 'Main wheels and brakes', wheels: true, hubs: true, lb: 10, at: gear.main, source: 'TCDS item 201(a): +10 lb at (+2)' },
  { name: 'Tailwheel and tail spring', wheels: true, lb: 12, at: gear.tail, source: 'TCDS item 203(g): Scott 3200 at (+200); spring judgement' },
  // What the itemised parts leave of the handbook's 998 lb standard empty weight.
  { name: 'Paint, dope, hardware and fittings', lb: 26.5, at: [40, 4, 0], spread: [0, 200], source: 'POH empty weight 998 lb less the items above; its spread judgement' },
]

// Main tyre dimensions in inches, shared by mass, drag, ground contact and the mesh.
export const tyres = {
  Tundra: {
    name: 'Alaskan Bushwheel 29 classic',
    lb: 31, // each
    diameter: 29, // in
    width: 13,
    source: 'BL cub-upgrades.md: 29 × 13 in on a 6 in wheel, 31 lb each.',
  },
  Standard: {
    name: '8.00-4 Type III, 4 ply, with tube',
    lb: 10.5,
    diameter: 22,
    width: 8,
    source: 'TCDS item 202(a): the pair +21 lb at (+2); POH tire size 8.00 × 4',
  },
}
export type TyreName = keyof typeof tyres

// Straight floats in place of the wheels: a pair of EDO 89-2000s. Their lines (src/sim/floats.ts
// floats on them, src/airframe/floats.ts draws them) are in metres from the main step: forward,
// and up from the keel at the step.
// - EDO drawing weight 263 lb for the pair with rudders, struts, bars and fittings
//   (supercub.org, "Edo 2000 Weight"); TCDS 1A2 lists about +179 lb exchanged for the wheels.
// - Each displaces 2,000 lb of fresh water, the rating in the name; 14 CFR 23.751 asks 80 % more
//   than the airplane's weight of the pair, which the 1,760 lb seaplane gross meets.
// - The hull's own numbers (length about 17 ft, beam 28 in, 25° of deadrise, an afterbody rising
//   7° behind a 2.4 in step just aft of the centre of gravity) are judgement, scaled to that
//   displacement; FAA-H-8083-23 describes the shape.
export const floats = {
  name: 'EDO 89-2000 floats, struts and rudders',
  lb: 263,
  at: [22, -56, 0] as Station,
  length: 200, // in, for their inertia
  displacement: 2000, // lb each
  track: 1.03, // each keel from the centreline
  step: [-0.12, -1.73] as [forward: number, up: number], // the step's keel in the body frame, m
  rigged: 3.5, // deg the keels point below the thrust line, so the wing meets the air at more angle on the step
  beam: 0.71,
  deadrise: 25, // deg
  fore: 2.8,
  aft: 2.4,
  rise: 7, // deg the afterbody keel climbs from the step
  stepDepth: 0.06,
  // Hoerner ch. 13: a pair of floats with their struts and wires on a light airplane, about
  // C_D 0.22 on the pair's frontal area with the bracing beside it.
  area: 0.17, // m²
}

// Straight skis on the axles in place of the wheels: a pair of Federal A2000As, and a small ski
// clamped round the tailwheel.
// - 12 × 66 in, as an owner measured them; the A2000's are 12 × 64 (supercub.org, "Federal Ski Size
//   Question"). Bare, a pair of A2000As weighs 40 to 49 lb by the owners' figures there and in
//   "Federal skis - A2000-A vs. A2000"; with pedestals, cables and bungees 58 lb (judgement).
// - The toe curves up over the first fifth, so 54 in lies flat (judgement). The axle sits 10 in up
//   on its pedestal, near an 8.00-4's rolling radius (judgement).
// - Tail ski 7 × 24 in and 7 lb (judgement).
// - Drag: planks edge on, two blunt pedestals and eight cables; judgement, about what loses a Cub the
//   5 mph its pilots speak of.
export const skis = {
  name: 'Federal A2000A skis',
  lb: 58,
  width: 12,
  length: 66,
  flat: 54,
  ahead: 36, // of the axle, to the tip of the toe
  height: 10,
  area: 0.15, // m² (C_D × area) for the pair
  rigged: 4, // deg the bungees hold the toes above the thrust line in flight
  tail: { lb: 7, width: 7, length: 24, flat: 19 },
}

export const surfaces: Surface[] = [
  {
    name: 'Wing',
    kind: 'wing',
    section: 'usa35b',
    // POH: span 35.3 ft, area 178.5 sq ft. A 62.5 in chord, rounded over the last 29 in (the drawn
    // tip), gives exactly that area over 211.8 in each side from the centreline. The panel runs to
    // the centreline: the cabin roof between the wing roots carries its share of lift.
    root: [0, 39.5, 0],
    span: 211.8,
    chord: 62.5,
    round: 29.2,
    // POH Section VI rigging: the front spars 45 minutes off level (3/8 in in 30 in) for dihedral.
    dihedral: 0.75,
    // Atlee Dodge's PA-18 rigging notes (quoted on supercub.org, "Wing angle of incidence"): +1.843°
    // at the root and 2½° of washout to the tip.
    incidence: 1.843,
    washout: 2.5,
    mirror: true,
    strips: 9,
    efficiency: 0.92, // judgement: a rectangular planform with rounded tips
    controls: [
      // Drawn spans (src/airframe/wing.ts) in inches from the centreline, hinge at 79 % chord.
      // TCDS travels: flap 50° down, aileron 18° up and down.
      { kind: 'flap', from: 22.4, to: 110.6, share: 0.21 },
      { kind: 'aileron', from: 111.4, to: 184.6, share: 0.21 },
    ],
    source: 'POH, TCDS, drawn',
  },
  {
    name: 'Horizontal tail',
    kind: 'htail',
    section: 'tail',
    // Judgement from the drawn tail: 3.12 m span, the elevator hinge at the drawn +182.6 in with
    // 42 % of a 39.4 in chord behind it; about 31 sq ft, a PA-18 tail's size. The stabiliser is the
    // trim (TCDS: 2½° up to 4° down by the jackscrew).
    root: [160, 4, 0],
    span: 61.4,
    chord: 39.4,
    round: 18,
    dihedral: 0,
    incidence: 0,
    washout: 0,
    mirror: true,
    strips: 5,
    efficiency: 0.85,
    controls: [{ kind: 'elevator', from: 3, to: 61.4, share: 0.42 }],
    source: 'drawn, judgement',
  },
  {
    name: 'Fin and rudder',
    kind: 'vtail',
    section: 'tail',
    // Drawn (src/airframe/fuselage.ts): the fin 0.57 m² and the rudder 0.53 m², together 1.1 m tall
    // from the top longerons with their centre at +187 in; sweep is left out. TCDS: rudder 25° each
    // way on the PA-18 "150".
    root: [167, 3.8, 0],
    span: 43.3,
    chord: 39,
    round: 12,
    dihedral: 90,
    incidence: 0,
    washout: 0,
    mirror: false,
    strips: 5,
    efficiency: 0.8,
    controls: [{ kind: 'rudder', from: 0, to: 43.3, share: 0.48 }],
    source: 'drawn',
  },
]

export const fuselage = {
  // Hoerner ch. 13 (via BL drag.rs): a light aircraft's fuselage with cockpit and installed engine,
  // C_D 0.435 on its frontal area. The Cub's cabin is about 30 in wide and 50 in deep at the
  // windshield (judgement).
  frontal: 0.97, // m²
  drag: 0.435,
  // Its side, about 20 ft long and 2 to 4 ft deep (judgement), meeting crossflow as a blunt body
  // (C_D 1.2, Hoerner ch. 3, via BL); Munk's moment on its volume, k₂ − k₁ 0.85 for fineness ~6
  // (Lamb's apparent mass).
  side: 4.6, // m²
  // Its cabin is about 4 ft deep under the wing (judgement): the crossflow in sideslip goes round it
  // and comes up under the upwind wing root and down on the downwind one.
  depth: 1.2, // m
  across: 1.2,
  volume: 2.6, // m³
  munk: 0.85,
  centre: [45, 2, 0] as Station,
}

// Drag areas (C_D × reference area, m²) by Hoerner, each at its place. The tyres' are added by the
// tyre part (wheel: C_D 0.25 on diameter × width, Hoerner ch. 13 fig. 33).
export const drags: { name: string; area: number; at: Station; wheels?: boolean; source: string }[] = [
  // Streamline struts, 2.36 × 0.96 in (BL foils.md's 1¾ in equivalent), about 115 in long:
  // 2C_f(1 + 2t/c + 60(t/c)⁴) on chord × length, C_f 0.0047 at Re 2.5e5.
  { name: 'Lift struts (4)', area: 4 * 0.0052, at: [22, 10, 0], source: 'Hoerner ch. 6' },
  { name: 'Jury struts (4)', area: 0.008, at: [22, 25, 0], source: 'Hoerner ch. 6, judgement' },
  // Round 1¼ in tubes, about 22 in each, C_D 1.2: four legs, the cross tube and bungee housings.
  { name: 'Main gear vees and bungees', wheels: true, area: 0.09, at: [4, -24, 0], source: 'Hoerner ch. 3, judgement' },
  { name: 'Tailwheel and spring', wheels: true, area: 0.01, at: gear.tail, source: 'judgement' },
  // Eight 3/16 in streamline wires about 34 in long, and the elevator and rudder horns and cables.
  { name: 'Tail brace wires and horns', area: 0.02, at: [180, 10, 0], source: 'Hoerner, judgement' },
  { name: 'Steps, antennas, lights, pitot', area: 0.012, at: [30, 0, 0], source: 'judgement' },
]

export const propeller = {
  name: 'Sensenich 74DM6-0-56',
  diameter: 74, // in, TCDS item 5(a)
  pitch: 56, // in at 75 % radius, POH ("a 56 inch pitch propeller")
  count: 2,
  hub: [-57, 0, 0] as Station, // TCDS
  // Turns clockwise seen from the cockpit: Lycomings turn right-hand.
  turning: 1 as 1 | -1,
  // BL propeller.rs `sensenich_74dm56`: NACA Report 640's 5868-9 blade scaled to 74 in, set to
  // 56 in pitch at 75 % radius: r/R, chord/D, thickness/chord, pitch/D before the setting.
  blades: [
    [0.2, 0.0376, 0.6, 0.449],
    [0.3, 0.057, 0.386, 0.58],
    [0.4, 0.0707, 0.228, 0.635],
    [0.5, 0.076, 0.16, 0.63],
    [0.6, 0.0727, 0.141, 0.63],
    [0.7, 0.0624, 0.126, 0.631],
    [0.8, 0.0521, 0.112, 0.633],
    [0.9, 0.0424, 0.102, 0.638],
    [1.0, 0.034, 0.097, 0.648],
  ] as Blade[],
  section: 'clarky' as const,
  // The stand-in blade absorbs too little held still (BL found the same: 2,621 rpm against the
  // TCDS's 2,350 to 2,450). Its chord is widened by this factor so the full-throttle static run
  // turns 2,400 rpm, the middle of the TCDS's range. Fitted; the POH's 2,400 to 2,450 rpm at 75 %
  // cruise then follows unfitted.
  chordFit: 1.27,
  // The crank, rods and the metal propeller, kg m² (as src/systems/engine.ts: judgement, ~1.2 of
  // it the blades).
  inertia: 1.6,
  source: 'TCDS, POH, BL',
}

// The O-320-A2B as a mean-value engine: indicated torque against friction and pumping, the charge
// set by the throttle's flow against the engine's demand. The constants are src/systems/engine.ts's
// so the flight model's own engine (used when the systems don't supply power) agrees with it.
export const engine = {
  name: 'Lycoming O-320-A2B',
  rated: { hp: 150, rpm: 2700 }, // TCDS
  bore: 5.125, // in, POH
  stroke: 3.875,
  compression: 7,
  indicated: 448, // N m at full throttle, standard air, best power: friction leaves 396 (150 hp at 2700)
  friction: 25, // N m at rest
  frictionSlope: 0.09, // N m per rad/s
  pumping: 30, // N m against a closed throttle
  idle: { rpm: 650, charge: 0.195 }, // the throttle's stop passes a fixed flow
  airFlow: 0.1023, // kg/s at full throttle, 2700 rpm, standard air
  fullRich: 0.085, // fuel-air ratio (aviation.rs, Taylor vol. 1, Lycoming 60297-30)
  bestPower: 0.078,
  leanLimit: 0.05,
  carbHeatRise: 50, // K (14 CFR 23.1093(a))
  source: 'TCDS, POH, src/systems/engine.ts (after BL aviation.rs)',
}

// Fuel in the wing roots (TCDS: 36 gal in two tanks at +24).
export const tanks = [
  { name: 'Left wing tank', gal: 18, at: [24, 38, -38] as Station },
  { name: 'Right wing tank', gal: 18, at: [24, 38, 38] as Station },
]

// Where loads sit (TCDS arms; heights judgement: a seated adult's centre about the thrust line).
export const stations = {
  pilot: [11, 0, 0] as Station,
  passenger: [37, 0, 0] as Station,
  baggage: [57, -4, 0] as Station,
  oil: [-36, -12, 0] as Station,
}

export const limits = {
  gross: 1750, // lb, TCDS normal category
  // TCDS C.G. range, normal category: (weight lb, forward in, aft in), straight lines between.
  envelope: [
    [1300, 10.5, 20],
    [1750, 14, 20],
  ] as [number, number, number][],
  baggage: 50,
  oil: 8, // qt, TCDS
  flapSpeed: 85, // mph, TCDS
  neverExceed: 153,
}

// The pitot-static installation: what the airspeed needle shows. The handbook's speeds are read
// off this needle. Its static source is the cabin and the pitot sits under the wing, so near the
// stall the needle reads low (BL pitot.rs; owners' four-way GPS stalls at full flap read about
// 6 mph over the needle, supercub.org "CAS vs IAS" via BL flight-handbook.md). The error grows with
// the wing's angle of attack from its cruise angle to its stall and holds there. Its size is fitted
// to the handbook's flaps-up stall (47 mph indicated at gross), which leaves the full-flap stall
// (43 mph) as an independent check.
export const pitot = {
  error: 1.6, // m/s the needle reads low at the stall
  from: 0.05, // rad of wing angle of attack where the error starts (about 75 mph)
  to: 0.2, // and where it is full (the clean stall)
  source: 'judgement, fitted to the POH flaps-up stall',
}
