import { altitude, apron, bank, clamp, ice, noise, runway, smooth, type Strip } from './land'
import { wayGap } from './worldsim'
import { stripWater } from './sim/stripWater'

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

// Per-surface weights over three shared continuous noise octaves (2.4 m, 1.1 m,
// 0.35 m) plus angular sharpness (1 on rock scree). Blending these smoothly
// across terrain and strip boundaries keeps phase continuous so wheels never hit
// a synthetic step at material edges.
const spectrum: Record<SurfaceKind, readonly [number, number, number, number]> = {
  tundra: [0.65, 0.25, 0.1, 0],
  gravel: [0.35, 0.45, 0.2, 0],
  rock: [0.15, 0.35, 0.5, 1],
  sand: [0.65, 0.25, 0.1, 0],
  grass: [0.4, 0.4, 0.2, 0],
  ice: [0.75, 0.2, 0.05, 0],
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function mixProfile(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number,
): [number, number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)]
}

const bumpOf = (roughness: number) => roughness * (0.05 + 0.16 * roughness)

function offStripMicro(height: number, glacial: number, submerged: boolean) {
  const sandW = submerged ? 1 : 1 - smooth(2, 3, height)
  const rockW = smooth(540, 560, height)
  const iceW = smooth(0.2, 0.4, glacial)
  let profile = mixProfile(spectrum.tundra, spectrum.rock, rockW)
  profile = mixProfile(profile, spectrum.ice, iceW)
  let rough = lerp(1, 0.78, sandW)
  rough = lerp(rough, 0.95, rockW)
  rough = lerp(rough, 0.035, iceW)
  return {
    profile,
    sandDamp: sandW * (1 - iceW),
    bump: bumpOf(rough),
  }
}

export function sampleSurface(x: number, z: number, wetness = 0, height = altitude(x, z), water = 0, frozen = false) {
  const strip = runway(x, z)
  const ramp = apron(x, z)
  const submerged = water > 0
  const glacial = ice(x, z)
  const worn = wayGap(x, z)
  const kind: SurfaceKind = frozen ? 'ice' : strip?.surface ?? (ramp < 0 || (worn < 0 && !submerged) ? 'gravel'
    : glacial > 0.3 ? 'ice' : submerged || height < 2.5 ? 'sand' : height > 550 ? 'rock' : 'tundra')
  const damp = smooth(35, 0, bank(x, z)) * smooth(12, 2, height)
  const moisture = submerged ? 1 : clamp(wetness + (1 - wetness) * damp * 0.6)
  let compaction = Math.max(0.9 * smooth(0, -3, ramp), strip || submerged ? 0 : 0.8 * smooth(0.2, -0.8, worn))
  let edge = 0, puddle = 0
  if (strip) {
    // Match the two worn ruts and broader centre wear in env/terrain.
    const dx = x - strip.x, dz = z - strip.z
    const u = dx * strip.cos + dz * strip.sin, v = dz * strip.cos - dx * strip.sin
    const across = Math.abs(u), along = Math.abs(v)
    const track = 1 - smooth(0.15, 0.65, Math.abs(across - 1.07))
    const shoulder = smooth(strip.width / 2 - 4, strip.width / 2, across)
    compaction = Math.max(compaction, (1 - shoulder) * (0.92 + 0.08 * track - 0.15 * smooth(2, 5, across)))
    const stripDist = Math.max(across - strip.width / 2, along - strip.length / 2)
    // The pilot's stakes leave the natural drainage alone.
    if (!strip.staked && !frozen && !submerged) puddle = stripWater(x, z, u, v, stripDist, strip.surface, wetness)
    edge = smooth(-2, 0, ramp < 0 ? Math.min(stripDist, ramp) : stripDist)
  } else if (ramp < 0) {
    edge = smooth(-2, 0, ramp)
  }
  const base = materials[kind]
  const loose = kind === 'ice' ? 0 : 1 - compaction
  const roughness = clamp(base.roughness + loose * 0.46)
  const bump = bumpOf(roughness)
  const wetLoss = moisture * (kind === 'grass' ? 0.8 : kind === 'rock' ? 0.48 : 0.15)
  // Loose aggregate shears on the shoulders. Intact sod still holds a steering tyre.
  const traction = (1 - wetLoss) * (kind === 'tundra' ? 1 : 1 - loose * 0.28)
  let micro: [number, number, number, number]
  let sandDamp = 0
  let microBump = bump
  if (frozen) {
    micro = [...spectrum.ice]
  } else {
    const outside = offStripMicro(height, glacial, submerged)
    if (strip || ramp < 0) {
      const inside = [...spectrum[kind]] as [number, number, number, number]
      if (kind === 'gravel') {
        inside[0] -= 0.2 * loose
        inside[1] -= 0.15 * loose
        inside[2] += 0.35 * loose
      }
      micro = mixProfile(inside, outside.profile, edge)
      sandDamp = lerp(kind === 'sand' ? 1 : 0, outside.sandDamp, edge)
      microBump = lerp(bump, outside.bump, edge)
    } else {
      micro = outside.profile
      sandDamp = outside.sandDamp
      microBump = outside.bump
    }
  }
  return {
    kind, moisture, compaction, roughness,
    // A dry wheel keeps the same recorded state as on earlier flights.
    puddle: puddle || undefined,
    softness: kind === 'tundra' ? 1 : kind === 'sand' ? 0.25 * loose * (1 - moisture) : 0,
    roll: base.roll * (1 + loose * 0.56) * (kind === 'sand' ? 1 - 0.25 * moisture : 1),
    brake: base.brake * traction,
    grip: base.grip * traction,
    bump,
    micro,
    sandDamp,
    microBump,
  }
}

export type Surface = ReturnType<typeof sampleSurface>

// Odd-symmetric step sharpener on [-0.5, 0.5] -> [-0.5, 0.5]: preserves exact
// zero mean and sign while giving rock steeper angular scree transitions.
const ridge = (u: number) => u / (0.35 + 1.3 * Math.abs(u))

// Spatial micro-relief in metres, shaped per surface (tundra frost hummocks,
// loose gravel chatter, angular scree, damped wet sand, subtle ice sastrugi).
// Fades out at walking pace so parked gear rests on the exact ground plane.
export function displacement(s: Surface, x: number, z: number, speed: number) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(speed)) return 0
  const pace = smooth(0.1, 3, speed)
  if (pace <= 0 || s.microBump <= 0) return 0
  let broad = noise(x / 2.4, z / 2.4) - 0.5
  let mid = noise(x / 1.1 + 13, z / 1.1 + 19) - 0.5
  let fine = noise(x / 0.35 + 31, z / 0.35 + 7) - 0.5
  const [wb, wm, wf, sharp] = s.micro
  if (sharp > 0) {
    broad = lerp(broad, ridge(broad), sharp)
    mid = lerp(mid, ridge(mid), sharp)
    fine = lerp(fine, ridge(fine), sharp)
  }
  const damp = 1 - 0.35 * clamp(s.moisture) * s.sandDamp
  return pace * s.microBump * damp * (wb * broad + wm * mid + wf * fine)
}
