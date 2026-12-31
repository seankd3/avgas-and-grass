import { blend, clamp, noise, smooth } from '../../land'

// Indices in groundModels().cover. Three sprays for upright plants,
// five for cushions, and a fan of arched blades up close.
export const plant = {
  grass: 0, sedge: 1, dwarf: 2, berry: 3, fireweed: 4,
  moss: 5, lichen: 6, reindeer: 7, blades: 8,
} as const

type Moisture = { wetness: number; tussock: number }

// Share the sampled bank distance and survey with muskeg. In the analytic
// world, damp benches extend inland in irregular pockets.
export function wetSite(x: number, z: number, shore: number, habitat?: Moisture): boolean {
  if (habitat) return habitat.wetness + habitat.tussock > 0.5
  return shore < 53 || noise(x / 17 + 7, z / 18) > 0.68
}

export type Limb = { x: number; z: number; dx: number; dz: number }

// dx,dz run from the midpoint to one end. Include both rounded ends of
// the moss bed even when a limb reaches across an 8 m plot boundary.
export function besideLimb(x: number, z: number, limbs: Limb[]) {
  for (const limb of limbs) {
    const u = x - limb.x, v = z - limb.z
    const { dx, dz } = limb
    const t = clamp((u * dx + v * dz) / (dx * dx + dz * dz), -1, 1)
    if ((u - t * dx) ** 2 + (v - t * dz) ** 2 < 1.25 ** 2) return true
  }
  return false
}

// Subtract the local grade. Shared corners give the same reference height
// from either side of a plot, with just four samples per fine plot.
export function localRelief(x: number, z: number, surface: (x: number, z: number) => number) {
  const nw = surface(x, z), ne = surface(x + 8, z)
  const sw = surface(x, z + 8), se = surface(x + 8, z + 8)
  return (u: number, v: number, y: number) => {
    const t = (u - x) / 8
    return y - blend(blend(nw, ne, t), blend(sw, se, t), (v - z) / 8)
  }
}

// How closely low shrubs, lichen and sedge knit together on open ground, from
// 0 in a wood or on stones to 1 on good tundra.
export function heathMat(e?: { tussock: number; heath: number; permafrost: number; dwarfBirch: number; canopy: number; scree: number }) {
  if (!e) return 0
  return clamp(1.3 * (e.tussock + e.heath + e.dwarfBirch) + .7 * e.permafrost) * (1 - smooth(.2, .55, e.canopy)) * (1 - smooth(.15, .6, e.scree))
}

type Damp = { moisture: number; permafrost: number; scree: number; soil: number; willow: number; alder: number; canopy: number }
/**
 * How far bluejoint has the ground to itself, 0 to 1. It stands chest high on deep,
 * damp soil that thaws: below the last trees, in open woods, along mild coasts, and
 * wherever someone has `cleared` the forest. Frost, stones and shade keep it out.
 */
export function bluejoint(e?: Damp, cleared = false) {
  if (!e) return 0
  return smooth(.19, .28, e.moisture) * smooth(.2, .45, e.soil) * (1 - smooth(.25, .7, e.permafrost)) * (1 - smooth(.1, .35, e.scree)) *
    (1 - smooth(.3, .8, e.willow + e.alder)) * (cleared ? 1 : 1 - smooth(.3, .75, e.canopy))
}

// Both rings share the same openings, independent of the plot seed.
export function exposedLitter(patch: number, heath: number) {
  return 0.72 * patch + 0.28 * heath < 0.36
}

// Keep the original root depth and vertex allowance when changing species.
export function cushionSlot(inner: boolean, roll: number) {
  return inner && roll < 0.15
}

export function groundGroup(site: {
  x: number
  z: number
  inner: boolean
  roll: number
  patch: number
  heath: number
  shade: number
  wet: boolean
  rise: number
  fallen: boolean
  shore?: number
  y?: number
  verge?: boolean
  mat?: number
  habitat?: { burnAge: number; dwarfBirch: number }
}) {
  const { x, z, inner, roll, patch, heath, shade, wet, rise, fallen, shore, y, habitat } = site
  // Oblique pools of light narrow under closed crowns.
  const light = 0.74 * noise((x + 0.45 * z) / 10, (z - 0.45 * x) / 7 + 17) + 0.26 * (1 - shade)
  if (inner) {
    // Only trade down in vertex count. A short grass slot can never pay
    // for a cushion, but a tuft of individual blades can.
    const blades = roll > 0.57
    const cushion = cushionSlot(inner, roll)
    // Active flood-scoured gravel bars near the waterline carry sparse
    // riparian grass/blades rather than forest-floor moss cushions.
    const strand = !fallen && shore !== undefined && y !== undefined && shore < 11 && y < 1.5 && shade < 0.45
    // Tundra leaves no gaps. Lichen and moss fill in between shrubs no higher
    // than an ankle, with the blades of sedge standing over them.
    if (site.mat && site.mat > .35 && !strand && !fallen) {
      if (cushion) return wet ? plant.moss : heath > .5 ? plant.reindeer : plant.lichen
      if (blades && (wet ? roll > .68 : roll > .84)) return plant.blades
      return patch + .3 * (light - .5) > .5 ? plant.berry : heath > .42 ? plant.dwarf : plant.grass
    }
    if (cushion || blades) {
      if (strand) {
        if (blades && light > 0.34) return plant.blades
        return
      }
      if (fallen) return plant.moss
      const raised = !wet && patch + clamp(rise * 18, -0.3, 0.3) > 0.61
      if (raised) return heath > 0.54 ? plant.reindeer : plant.lichen
      if (light < (wet ? 0.61 : 0.38) || (wet && cushion)) return plant.moss
      if (blades) return plant.blades
    }
    if (fallen) return
    // Blueberry and crowberry stand the shade that grass does not.
    if (light < 0.27) return shade > .3 && heath > .3 ? plant.berry : undefined
    return plant.grass
  }
  // Trade existing coarse grass slots for flowering drifts and wet tussocks.
  // Leave the fine grid, litter gaps and shaded forest interior intact.
  if (light > 0.34 && wet && patch > 0.54 && heath > 0.46 && roll > 0.66) return plant.sedge
  if (site.verge && light > 0.36 && !wet && patch > 0.49 && roll < 0.31)
    return heath > 0.56 ? plant.fireweed : plant.dwarf
  if (light > 0.39 && light < 0.64 && roll < 0.5) {
    // A dry burn flowers most after the first few years, before the
    // returning hardwoods shade it out. Keep a few old stands elsewhere.
    const age = habitat?.burnAge ?? 255
    const bloom = !wet && age < 15 ? (age < 5 ? 0.62 : 0.44) : 0.78
    if (heath > bloom) return plant.fireweed
    return heath > 0.45 - (habitat?.dwarfBirch ?? 0) ? plant.dwarf : plant.berry
  }
  if (light < 0.28) return
  if (heath > (wet ? 0.73 : 0.82) && roll < 0.64) return plant.sedge
  return plant.grass
}
