// Real engineering materials. Room-temperature (20 °C) properties, SI units.
//
// Sources, per family (typical handbook values; design allowables would use MMPDS A/B-basis):
//   Aluminium alloys   ASM Handbook Vol. 2 (1990) and MMPDS-01 (2003) typical values; MatWeb data sheets.
//   4130 / 304 / Grade 5 steel   ASM Handbook Vol. 1; MIL-HDBK-5J; SAE J429 (Grade 5 bolts).
//   Ti-6Al-4V          ASM Materials Properties Handbook: Titanium Alloys (1994), annealed.
//   Wood               USDA Forest Products Laboratory, Wood Handbook FPL-GTR-190 (2010), ch. 4 (thermal)
//                      and Table 5-3a (mechanical) at 12 % moisture. Birch ply: MIL-P-6070 aircraft plywood,
//                      ANC-18 Design of Wood Aircraft Structures (1951).
//   Bearing steel      AISI 52100 through-hardened, SKF and ASM Vol. 1. Lead: CRC Handbook of Chemistry and Physics.
//   Natural rubber     Gent, Engineering with Rubber (3rd ed. 2012); Tg about −70 °C, cold
//                      crystallization/leathery stiffening from about −25 °C; ASTM D2137 brittle point.
//   PTFE, acrylic      DuPont Teflon PTFE and Plexiglas G data sheets.
//   Copper C11000      Copper Development Association; IACS annealed resistivity 1.7241e-8 Ω·m.
//   Gray cast iron     ASTM A48 Class 30, ASM Handbook Vol. 1.
//   Mineral wool       ASHRAE Handbook Fundamentals (2009) ch. 26.
//   Friction           Marks' Standard Handbook for Mechanical Engineers, dry against steel.
//   Corrosion          ISO 9223/9224 first-year rates for a C3 (moderate, coastal-inland) atmosphere, mm/yr.

import { lerpTable } from './math'

export type MaterialId =
  | 'al-6061-t6'
  | 'al-2024-t3'
  | 'al-7075-t6'
  | 'steel-4130'
  | 'steel-304'
  | 'steel-grade5'
  | 'steel-52100'
  | 'lead'
  | 'ti-6al-4v'
  | 'sitka-spruce'
  | 'birch-ply'
  | 'natural-rubber'
  | 'ptfe'
  | 'copper'
  | 'acrylic'
  | 'cast-iron'
  | 'mineral-wool'
  | 'cotton-canvas'

export type MaterialFamily = 'metal' | 'wood' | 'elastomer' | 'polymer' | 'fibre'

export type Material = {
  readonly id: MaterialId
  readonly name: string
  readonly family: MaterialFamily
  readonly density: number // kg/m³
  readonly youngsGPa: number // along the grain for wood
  readonly yieldMPa: number // 0.2 % offset; wood: compression parallel to grain (its "yield")
  readonly ultimateMPa: number // tensile ultimate; wood: modulus of rupture in bending
  readonly shearUltimateMPa: number
  readonly thermalConductivity: number // W/(m·K)
  readonly specificHeat: number // J/(kg·K)
  readonly thermalExpansion: number // 1/K, linear
  readonly resistivity: number // Ω·m at 20 °C, Infinity for an insulator
  readonly resistivityTempCoeff: number // 1/K
  readonly frictionCoeff: number // static, dry, against steel
  readonly corrosionRate: number // mm/yr, uncoated
  /** Wood: strength across the grain as a fraction of along it. 1 for isotropic materials. */
  readonly grainFactor: number
  /** Ferritic steels: ductile-to-brittle transition (Charpy), °C. Gray iron is always brittle. */
  readonly ductileBrittleC?: number
  /** Elastomers: glass transition and brittle point (ASTM D2137), °C. */
  readonly glassTransitionC?: number
  readonly brittlePointC?: number
  readonly alwaysBrittle?: boolean
}

const m = (x: Omit<Material, 'grainFactor' | 'resistivityTempCoeff'> & Partial<Material>): Material => ({
  grainFactor: 1,
  resistivityTempCoeff: 0,
  ...x,
})

export const MATERIALS: Readonly<Record<MaterialId, Material>> = {
  // 6061-T6: the do-everything extrusion and plate alloy.
  'al-6061-t6': m({
    id: 'al-6061-t6', name: '6061-T6 aluminium', family: 'metal',
    density: 2700, youngsGPa: 68.9, yieldMPa: 276, ultimateMPa: 310, shearUltimateMPa: 207,
    thermalConductivity: 167, specificHeat: 896, thermalExpansion: 23.6e-6,
    resistivity: 3.99e-8, resistivityTempCoeff: 0.0035, frictionCoeff: 0.61, corrosionRate: 0.001,
  }),
  // 2024-T3: aircraft skin sheet. Strong, poor corrosion resistance bare (hence Alclad).
  'al-2024-t3': m({
    id: 'al-2024-t3', name: '2024-T3 aluminium sheet', family: 'metal',
    density: 2780, youngsGPa: 73.1, yieldMPa: 345, ultimateMPa: 483, shearUltimateMPa: 283,
    thermalConductivity: 121, specificHeat: 875, thermalExpansion: 23.2e-6,
    resistivity: 5.82e-8, resistivityTempCoeff: 0.0029, frictionCoeff: 0.61, corrosionRate: 0.005,
  }),
  // 7075-T6: high-strength forgings and fittings.
  'al-7075-t6': m({
    id: 'al-7075-t6', name: '7075-T6 aluminium', family: 'metal',
    density: 2810, youngsGPa: 71.7, yieldMPa: 503, ultimateMPa: 572, shearUltimateMPa: 331,
    thermalConductivity: 130, specificHeat: 960, thermalExpansion: 23.6e-6,
    resistivity: 5.15e-8, resistivityTempCoeff: 0.0031, frictionCoeff: 0.61, corrosionRate: 0.004,
  }),
  // 4130 normalized: welded aircraft tube (MIL-T-6736). Transition about −45 °C normalized.
  'steel-4130': m({
    id: 'steel-4130', name: '4130 chromoly steel, normalized', family: 'metal',
    density: 7850, youngsGPa: 205, yieldMPa: 435, ultimateMPa: 670, shearUltimateMPa: 400,
    thermalConductivity: 42.7, specificHeat: 477, thermalExpansion: 12.3e-6,
    resistivity: 2.23e-7, resistivityTempCoeff: 0.0045, frictionCoeff: 0.74, corrosionRate: 0.03,
    ductileBrittleC: -45,
  }),
  // 304 austenitic stainless: no ductile-brittle transition.
  'steel-304': m({
    id: 'steel-304', name: '304 stainless steel', family: 'metal',
    density: 8000, youngsGPa: 193, yieldMPa: 215, ultimateMPa: 505, shearUltimateMPa: 370,
    thermalConductivity: 16.2, specificHeat: 500, thermalExpansion: 17.3e-6,
    resistivity: 7.2e-7, resistivityTempCoeff: 0.001, frictionCoeff: 0.6, corrosionRate: 0.0001,
  }),
  // SAE J429 Grade 5 (medium-carbon, quenched and tempered): the hardware-store bolt.
  'steel-grade5': m({
    id: 'steel-grade5', name: 'SAE Grade 5 bolt steel', family: 'metal',
    density: 7850, youngsGPa: 205, yieldMPa: 634, ultimateMPa: 827, shearUltimateMPa: 496,
    thermalConductivity: 46, specificHeat: 475, thermalExpansion: 11.5e-6,
    resistivity: 2.0e-7, resistivityTempCoeff: 0.004, frictionCoeff: 0.74, corrosionRate: 0.025,
    ductileBrittleC: -50,
  }),
  // AISI 52100 through-hardened (60 HRC): ball and roller bearing rings and balls.
  'steel-52100': m({
    id: 'steel-52100', name: '52100 bearing steel, hardened', family: 'metal',
    density: 7810, youngsGPa: 210, yieldMPa: 2030, ultimateMPa: 2240, shearUltimateMPa: 1300,
    thermalConductivity: 46.6, specificHeat: 475, thermalExpansion: 11.9e-6,
    resistivity: 2.19e-7, resistivityTempCoeff: 0.004, frictionCoeff: 0.6, corrosionRate: 0.03,
    alwaysBrittle: true,
  }),
  // Lead (battery plates and grids).
  'lead': m({
    id: 'lead', name: 'Lead', family: 'metal',
    density: 11340, youngsGPa: 16, yieldMPa: 5.5, ultimateMPa: 18, shearUltimateMPa: 12,
    thermalConductivity: 35.3, specificHeat: 129, thermalExpansion: 28.9e-6,
    resistivity: 2.08e-7, resistivityTempCoeff: 0.0039, frictionCoeff: 0.5, corrosionRate: 0.001,
  }),
  // Ti-6Al-4V annealed.
  'ti-6al-4v': m({
    id: 'ti-6al-4v', name: 'Ti-6Al-4V titanium, annealed', family: 'metal',
    density: 4430, youngsGPa: 113.8, yieldMPa: 880, ultimateMPa: 950, shearUltimateMPa: 550,
    thermalConductivity: 6.7, specificHeat: 526, thermalExpansion: 8.6e-6,
    resistivity: 1.78e-6, resistivityTempCoeff: 0.0012, frictionCoeff: 0.36, corrosionRate: 0,
  }),
  // Sitka spruce, 12 % MC: E_L 10.8 GPa, MOR 70 MPa, compression ∥ 38.7 MPa, shear ∥ 7.9 MPa,
  // tension ⊥ 2.6 MPa (Wood Handbook Table 5-3a). Grain factor = tension ⊥ / MOR.
  'sitka-spruce': m({
    id: 'sitka-spruce', name: 'Sitka spruce', family: 'wood',
    density: 425, youngsGPa: 10.8, yieldMPa: 38.7, ultimateMPa: 70, shearUltimateMPa: 7.9,
    thermalConductivity: 0.11, specificHeat: 1700, thermalExpansion: 3.5e-6,
    resistivity: Infinity, frictionCoeff: 0.4, corrosionRate: 0, grainFactor: 0.037,
  }),
  // Birch aircraft plywood (MIL-P-6070): face-grain properties of the laminate (ANC-18).
  'birch-ply': m({
    id: 'birch-ply', name: 'Birch aircraft plywood', family: 'wood',
    density: 680, youngsGPa: 9.0, yieldMPa: 40, ultimateMPa: 65, shearUltimateMPa: 8,
    thermalConductivity: 0.15, specificHeat: 1600, thermalExpansion: 5e-6,
    resistivity: Infinity, frictionCoeff: 0.45, corrosionRate: 0, grainFactor: 0.6,
  }),
  // Natural rubber (tyre-tread grade, carbon black filled). Modulus at small strain.
  'natural-rubber': m({
    id: 'natural-rubber', name: 'Natural rubber', family: 'elastomer',
    density: 1100, youngsGPa: 0.004, yieldMPa: 15, ultimateMPa: 25, shearUltimateMPa: 15,
    thermalConductivity: 0.13, specificHeat: 1880, thermalExpansion: 2.2e-4,
    resistivity: Infinity, frictionCoeff: 0.9, corrosionRate: 0,
    glassTransitionC: -70, brittlePointC: -55,
  }),
  'ptfe': m({
    id: 'ptfe', name: 'PTFE (Teflon)', family: 'polymer',
    density: 2200, youngsGPa: 0.5, yieldMPa: 9, ultimateMPa: 25, shearUltimateMPa: 12,
    thermalConductivity: 0.25, specificHeat: 1000, thermalExpansion: 1.35e-4,
    resistivity: Infinity, frictionCoeff: 0.05, corrosionRate: 0,
  }),
  // C11000 electrolytic tough pitch copper, annealed.
  'copper': m({
    id: 'copper', name: 'Copper C11000', family: 'metal',
    density: 8960, youngsGPa: 117, yieldMPa: 69, ultimateMPa: 220, shearUltimateMPa: 150,
    thermalConductivity: 391, specificHeat: 385, thermalExpansion: 16.5e-6,
    resistivity: 1.7241e-8, resistivityTempCoeff: 0.00393, frictionCoeff: 0.53, corrosionRate: 0.001,
  }),
  // Cast acrylic (PMMA) glazing. Brittle: no yield before fracture.
  'acrylic': m({
    id: 'acrylic', name: 'Acrylic (PMMA)', family: 'polymer',
    density: 1180, youngsGPa: 3.2, yieldMPa: 70, ultimateMPa: 72, shearUltimateMPa: 62,
    thermalConductivity: 0.19, specificHeat: 1466, thermalExpansion: 7e-5,
    resistivity: Infinity, frictionCoeff: 0.5, corrosionRate: 0, alwaysBrittle: true,
  }),
  // Gray cast iron ASTM A48 Class 30: weak in tension, strong in compression, brittle.
  'cast-iron': m({
    id: 'cast-iron', name: 'Gray cast iron (A48 Class 30)', family: 'metal',
    density: 7200, youngsGPa: 100, yieldMPa: 180, ultimateMPa: 214, shearUltimateMPa: 303,
    thermalConductivity: 52, specificHeat: 490, thermalExpansion: 10.8e-6,
    resistivity: 1.0e-6, resistivityTempCoeff: 0.002, frictionCoeff: 0.4, corrosionRate: 0.04,
    alwaysBrittle: true,
  }),
  // Mineral-wool batt insulation (non-structural).
  'mineral-wool': m({
    id: 'mineral-wool', name: 'Mineral wool batt', family: 'fibre',
    density: 30, youngsGPa: 0.00001, yieldMPa: 0.005, ultimateMPa: 0.01, shearUltimateMPa: 0.005,
    thermalConductivity: 0.04, specificHeat: 840, thermalExpansion: 1e-5,
    resistivity: Infinity, frictionCoeff: 0.6, corrosionRate: 0,
  }),
  // 12 oz cotton duck canvas (tents, windsocks of the era), properties per unit solid volume.
  'cotton-canvas': m({
    id: 'cotton-canvas', name: 'Cotton duck canvas', family: 'fibre',
    density: 650, youngsGPa: 0.3, yieldMPa: 20, ultimateMPa: 30, shearUltimateMPa: 10,
    thermalConductivity: 0.06, specificHeat: 1300, thermalExpansion: 1e-5,
    resistivity: Infinity, frictionCoeff: 0.5, corrosionRate: 0,
  }),
}

export const MATERIAL_IDS = Object.keys(MATERIALS) as MaterialId[]
// Own keys only: "__proto__", "constructor" or "toString" are not materials.
export const isMaterialId = (s: unknown): s is MaterialId => typeof s === 'string' && Object.hasOwn(MATERIALS, s)

export function material(id: MaterialId): Material {
  if (!isMaterialId(id)) throw new Error(`unknown material "${String(id)}"`)
  return MATERIALS[id]
}

export type MaterialAtTemp = Material & {
  readonly tempC: number
  /** Linear thermal strain from 20 °C: negative is contraction. */
  readonly thermalStrain: number
  /** Stiffness relative to 20 °C. */
  readonly stiffnessFactor: number
  /** Friction (grip) relative to 20 °C. */
  readonly frictionFactor: number
  /** Below its ductile-brittle transition or brittle point: fractures without yielding. */
  readonly brittle: boolean
}

// Natural rubber stiffening as it cools toward its glass transition (Gent 2012, fig. 2.6;
// tyre-compound dynamic modulus): mild to −25 °C, leathery below, glassy at −70 °C.
const RUBBER_STIFFNESS: readonly [number, number][] = [
  [-75, 500], [-70, 300], [-60, 60], [-55, 25], [-45, 10], [-35, 5], [-25, 2.2], [-10, 1.5], [0, 1.3], [20, 1], [60, 0.9],
]
// Rubber grip falls as the compound hardens (cold tyres on cold ground).
const RUBBER_GRIP: readonly [number, number][] = [[-55, 0.45], [-40, 0.6], [-25, 0.8], [0, 0.95], [20, 1]]

/**
 * A material's properties at a temperature. Pure: models the cold effects that matter in Alaska:
 * rubber stiffening and embrittlement, conductor resistance, thermal contraction, metal and wood
 * strength rising in the cold, and ferritic steel crossing its ductile-brittle transition.
 */
export function materialAtTemp(id: MaterialId, tempC: number): MaterialAtTemp {
  const base = material(id)
  const dT = tempC - 20
  let stiffnessFactor = 1
  let strengthFactor = 1
  let frictionFactor = 1
  let brittle = !!base.alwaysBrittle
  switch (base.family) {
    case 'metal':
      // E falls about 0.03 %/K warming (ASM Vol. 1, elastic modulus vs temperature);
      // yield rises about 0.1 %/K cooling for Al and steels down to −80 °C (MIL-HDBK-5J fig. 3.2.1.1.1).
      stiffnessFactor = 1 - 3e-4 * dT
      strengthFactor = 1 - 1e-3 * Math.max(-100, Math.min(dT, 0)) - 6e-4 * Math.max(0, dT)
      if (base.ductileBrittleC !== undefined && tempC < base.ductileBrittleC) brittle = true
      break
    case 'wood':
      // Wood Handbook ch. 5 (temperature effects at 12 % MC): stiffer and stronger when cold.
      stiffnessFactor = 1 - 1.5e-3 * dT
      strengthFactor = 1 - 3e-3 * dT
      break
    case 'elastomer':
      stiffnessFactor = lerpTable(RUBBER_STIFFNESS, tempC)
      frictionFactor = lerpTable(RUBBER_GRIP, tempC)
      if (base.brittlePointC !== undefined && tempC <= base.brittlePointC) brittle = true
      break
    case 'polymer':
      stiffnessFactor = 1 - 2e-3 * dT
      strengthFactor = 1 - 2e-3 * dT
      break
    case 'fibre':
      break
  }
  const resistivity = Number.isFinite(base.resistivity)
    ? base.resistivity * (1 + base.resistivityTempCoeff * dT)
    : Infinity
  return {
    ...base,
    tempC,
    youngsGPa: base.youngsGPa * stiffnessFactor,
    yieldMPa: base.yieldMPa * strengthFactor,
    ultimateMPa: base.ultimateMPa * strengthFactor,
    shearUltimateMPa: base.shearUltimateMPa * strengthFactor,
    resistivity,
    frictionCoeff: base.frictionCoeff * frictionFactor,
    thermalStrain: base.thermalExpansion * dT,
    stiffnessFactor,
    frictionFactor,
    brittle,
  }
}
