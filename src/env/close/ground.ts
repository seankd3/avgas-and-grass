import survey from '../../survey.json'
import { altitude, apron, bank, clamp, ice, smooth, strips } from '../../land'
import { ecology, runoff, signedInland } from '../../worldsim'
import type { Ground, Site } from './erode'

const sites = Object.values(survey.sites)

/** Built ground, runways and water keep the exact shape they were given. */
function free(x: number, z: number) {
  let f = smooth(4, 16, apron(x, z)) * smooth(4, 14, bank(x, z)) * smooth(0.05, 0.24, -signedInland(x, z))
  if (!f) return 0
  for (const [u, v] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) if (signedInland(x + u, z + v) > 0) return 0
  for (const s of strips) {
    const dx = x - s.x, dz = z - s.z
    if (Math.abs(dx) > 900 || Math.abs(dz) > 900) continue
    // Cabins, pads and fuel stand within 75 m of the centre line.
    const across = Math.abs(dx * s.cos + dz * s.sin) - 75
    const along = Math.abs(dz * s.cos - dx * s.sin) - s.length / 2 - 30
    f *= smooth(0, 14, Math.max(across, along))
  }
  for (const s of sites) f *= smooth(14, 24, Math.hypot(x - s.x, z - s.z))
  return f
}

function site(x: number, z: number): Site {
  const slope = Math.hypot(altitude(x + 6, z) - altitude(x - 6, z), altitude(x, z + 6) - altitude(x, z - 6)) / 12
  const e = ecology(x, z), glacier = ice(x, z)
  const bare = e?.scree ?? smooth(300, 700, altitude(x, z))
  const rock = Math.max(smooth(0.55, 0.95, slope), smooth(0.35, 0.7, slope) * smooth(0.3, 0.8, bare)) * (1 - glacier)
  const grown = e ? e.canopy + e.willow + e.alder + e.dwarfBirch + e.tussock + e.heath : 1 - bare
  return {
    free: free(x, z),
    rock,
    plants: clamp(grown * 1.2) * (1 - rock) * (1 - glacier),
    gravel: smooth(0.3, 0.8, bare) * smooth(0.3, 0.08, slope) * (1 - glacier),
    ice: glacier,
    runoff: clamp(Math.log2(1 + (runoff(x, z)?.area ?? 0)) / 12),
  }
}

export const ground: Ground = { height: altitude, site }
