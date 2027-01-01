import { Color, type Vector3 } from 'three'
import { snowUniforms } from '../env/snowCover'
import { altitude, barren, blend, clamp, ice, runway, smooth } from '../land'
import { snowfield } from '../sim/soft'
import { contact } from '../wilderness/water'
import { baseline, type Season } from '../wilderness/seasons'
import { ecology } from '../worldsim'

// The colour of the light the ground sends back up, by what lies under the viewer: grey gravel,
// green country, dark water, rock or snow. Shares of the light that falls on it, linear.
const gravel = [0.245, 0.215, 0.175], meadow = [0.155, 0.17, 0.09], woods = [0.075, 0.095, 0.05]
const rock = [0.2, 0.195, 0.185], water = [0.045, 0.07, 0.085], white = [0.66, 0.7, 0.75]

/** The season as the world has it (world.ts). */
export const land: { season: Season } = { season: baseline }

/** What one place sends back, given how soaked the soil is and how hard it snows. */
export function groundColour(x: number, z: number, wetness: number, snowing: number, out: Color) {
  const y = altitude(x, z), { top, bed, ice: frozen } = contact(x, z, land.season, y)
  if (top > bed && !frozen) return out.setRGB(water[0], water[1], water[2])
  // Nothing grows on ice, roads and strips, whatever stands beside them.
  const plants = frozen || runway(x, z) || barren(x, z) ? undefined : ecology(x, z), stony = smooth(620, 1000, y)
  const open = plants ? plants.scree : 1, canopy = plants ? plants.canopy : 0
  // Damp soil and leaves are darker. Snow is not.
  const damp = 1 - 0.4 * wetness
  const lying = Math.max(snowUniforms.snowFrame.value.w, frozen ? 0 : snowfield(y, land.season.snowlineShiftM))
  const snow = Math.max(Math.max(smooth(0, 0.05, lying), 0.7 * snowing) * (1 - 0.5 * canopy), 0.8 * smooth(0.2, 0.6, ice(x, z)))
  const one = (k: number) => blend(damp * blend(blend(blend(meadow[k], woods[k], canopy), gravel[k], open), rock[k], stony), white[k], snow)
  return out.setRGB(one(0), one(1), one(2))
}

const places = 24
/** Looks at one place a frame, round and round the same ring of them, and lets the light follow. */
export class Below {
  readonly colour = new Color(NaN, 0, 0)
  private readonly seen = Array.from({ length: places }, () => new Color())
  private readonly mean = new Color()
  private next = 0
  private x = 0
  private z = 0
  private look(eye: Vector3, height: number, wetness: number, snowing: number) {
    // Even shares of a disc. From higher up the light comes from a wider stretch of land.
    const i = this.next, a = 2.39996 * i, r = (12 + 1.1 * clamp(height, 0, 1500)) * Math.sqrt((i + 0.5) / places)
    groundColour(eye.x + r * Math.cos(a), eye.z + r * Math.sin(a), wetness, snowing, this.seen[i])
    this.next = (i + 1) % places
  }
  update(eye: Vector3, wetness: number, snowing: number, dt: number) {
    const { colour, mean, seen } = this
    const height = eye.y - Math.max(0, altitude(eye.x, eye.z))
    // A cut to another place sees all of it at once.
    const cut = !(colour.r >= 0) || Math.hypot(eye.x - this.x, eye.z - this.z) > 300
    for (let i = cut ? places : 1; i--;) this.look(eye, height, wetness, snowing)
    this.x = eye.x
    this.z = eye.z
    mean.setRGB(0, 0, 0)
    for (const c of seen) mean.add(c)
    mean.multiplyScalar(1 / places)
    if (cut) colour.copy(mean)
    else colour.lerp(mean, 1 - Math.exp(-dt / 1.5))
    return colour
  }
}
