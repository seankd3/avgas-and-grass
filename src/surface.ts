import { altitude, apron, bank, clamp, ice, noise, runway, smooth, type Strip } from './land'

export type SurfaceKind = Strip['surface'] | 'tundra'

// Relative to the tyre on packed gravel. Brake scales the contact friction
// limit, not the torque available from the drum.
const materials = {
  gravel: { roll: 1, brake: 1, grip: 1, roughness: 0.16 },
  grass:  { roll: 1.28, brake: 0.84, grip: 0.86, roughness: 0.27 },
  sand:   { roll: 2.65, brake: 0.62, grip: 0.6, roughness: 0.32 },
  ice:    { roll: 0.2, brake: 0.108, grip: 0.09, roughness: 0.035 },
  rock:   { roll: 1.15, brake: 0.91, grip: 0.88, roughness: 0.49 },
  tundra: { roll: 1, brake: 0.76, grip: 1, roughness: 0.54 },
}

export function sampleSurface(x: number, z: number, wetness = 0, height = altitude(x, z), water = 0, frozen = false) {
  const strip = runway(x, z)
  const ramp = apron(x, z)
  const submerged = water > 0
  const kind: SurfaceKind = frozen ? 'ice' : strip?.surface ?? (ramp < 0 ? 'gravel'
    : ice(x, z) > 0.3 ? 'ice' : submerged || height < 2.5 ? 'sand' : height > 550 ? 'rock' : 'tundra')
  const damp = smooth(35, 0, bank(x, z)) * smooth(12, 2, height)
  const moisture = submerged ? 1 : clamp(wetness + (1 - wetness) * damp * 0.6)
  let compaction = 0.9 * smooth(0, -3, ramp)
  if (strip) {
    // Match the two worn ruts and broader centre wear in env/terrain.
    const across = Math.abs((x - strip.x) * strip.cos + (z - strip.z) * strip.sin)
    const track = 1 - smooth(0.15, 0.65, Math.abs(across - 1.07))
    const shoulder = smooth(strip.width / 2 - 4, strip.width / 2, across)
    compaction = Math.max(compaction, (1 - shoulder) * (0.92 + 0.08 * track - 0.15 * smooth(2, 5, across)))
  }
  const base = materials[kind]
  const loose = kind === 'ice' ? 0 : 1 - compaction
  const roughness = clamp(base.roughness + loose * 0.46)
  const wetLoss = moisture * (kind === 'grass' ? 0.8 : kind === 'rock' ? 0.48 : 0.15)
  // Loose aggregate shears on the shoulders. Intact sod still holds a steering tyre.
  const traction = (1 - wetLoss) * (kind === 'tundra' ? 1 : 1 - loose * 0.28)
  return {
    kind, moisture, compaction, roughness,
    softness: kind === 'tundra' ? 1 : kind === 'sand' ? 0.25 * loose * (1 - moisture) : 0,
    roll: base.roll * (1 + loose * 0.56) * (kind === 'sand' ? 1 - 0.25 * moisture : 1),
    brake: base.brake * traction,
    grip: base.grip * traction,
    bump: roughness * (0.05 + 0.16 * roughness),
  }
}

export type Surface = ReturnType<typeof sampleSurface>

const profiles: Record<SurfaceKind, { readonly broad: number; readonly fine: number; readonly fineWeight: number }> = {
  tundra: { broad: 2.2, fine: 0.72, fineWeight: 0.35 },
  gravel: { broad: 1.35, fine: 0.32, fineWeight: 0.25 },
  rock: { broad: 0.95, fine: 0.32, fineWeight: 0.45 },
  sand: { broad: 2.4, fine: 0.75, fineWeight: 0.2 },
  grass: { broad: 1.5, fine: 0.52, fineWeight: 0.33 },
  ice: { broad: 3.6, fine: 1.1, fineWeight: 0.15 },
}

// Spatial micro-relief in metres, shaped per surface (tundra frost hummocks,
// loose gravel chatter, ridged scree, damped wet sand, subtle ice sastrugi).
// Fades out at walking pace so parked gear rests on the exact ground plane.
export function displacement(s: Surface, x: number, z: number, speed: number) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(speed)) return 0
  const pace = smooth(0.1, 3, speed)
  if (pace <= 0 || s.bump <= 0) return 0
  const p = profiles[s.kind]
  const rawBroad = noise(x / p.broad, z / p.broad)
  const rawFine = noise(x / p.fine + 31, z / p.fine + 7)
  // Ridged facets on rock give sharper angular scree steps than smooth rolling swells.
  const broad = s.kind === 'rock' ? 0.5 - 2 * Math.abs(rawBroad - 0.5) : rawBroad - 0.5
  const fine = s.kind === 'rock' ? 0.5 - 2 * Math.abs(rawFine - 0.5) : rawFine - 0.5
  const fineWeight = s.kind === 'gravel' ? p.fineWeight + 0.3 * (1 - s.compaction) : p.fineWeight
  const damp = s.kind === 'sand' ? 1 - 0.35 * s.moisture : 1
  return pace * s.bump * damp * ((1 - fineWeight) * broad + fineWeight * fine)
}
