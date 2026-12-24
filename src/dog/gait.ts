import * as T from 'three'
import { clamp, smooth } from '../land'

// How far a paw may travel either side of its rest under the body before the leg is overstretched.
const reach = 0.155
/** Ground covered in one full stride, m. */
export const strideLength = (speed: number) => Math.min(1.55, 0.63 + speed * 0.13)
/** Share of the stride each paw is down. A faster dog floats more. */
export const contact = (speed: number) => Math.min(0.58, (2 * reach) / strideLength(speed))

/**
 * One paw. While it is down it stays on the spot of ground it landed on, whatever the body does
 * over it, turning included. In the air it swings to where the body will next want it.
 * `x`, `z` are in the dog's own frame; `lift` runs 0..1.
 */
export class Paw {
  x = NaN
  z = NaN
  lift = 0
  down = true
  private spot = new T.Vector3()
  private fromX = 0
  private fromZ = 0
  private began = 0
  // 0..1 through a step out of rhythm, to stand square or to catch up in a tight turn; or -1.
  private shuffle = -1

  private raise(progress: number) {
    this.fromX = this.x
    this.fromZ = this.z
    this.began = progress
    this.down = false
  }
  private toward(x: number, z: number, u: number) {
    const s = smooth(0, 1, u)
    this.x = this.fromX + (x - this.fromX) * s
    this.z = this.fromZ + (z - this.fromZ) * s
  }
  private land(matrix: T.Matrix4) {
    this.spot.set(this.x, 0, this.z).applyMatrix4(matrix)
    this.down = true
    this.lift = 0
    this.shuffle = -1
  }
  /** Stand at (x, z) at once. */
  place(x: number, z: number, matrix: T.Matrix4) {
    this.x = x
    this.z = z
    this.land(matrix)
  }
  /**
   * `phase` is the leg's place in the stride in turns, with the swing centred on a quarter. (x, z)
   * is the paw's rest under the body, `matrix` puts the dog in the world and `inverse` undoes it.
   */
  step(dt: number, speed: number, phase: number, x: number, z: number, matrix: T.Matrix4, inverse: T.Matrix4) {
    if (Number.isNaN(this.x)) this.place(x, z, matrix)
    if (!dt) return
    if (this.down) {
      const { x: wx, y: wy, z: wz } = this.spot
      this.spot.applyMatrix4(inverse)
      this.x = this.spot.x
      this.z = this.spot.z
      this.spot.set(wx, wy, wz)
    }
    const share = contact(speed),
      swing = 1 - share,
      stride = strideLength(speed),
      ahead = (stride * share) / 2
    let t = phase - 0.25 + swing / 2
    t -= Math.floor(t)
    // Where the ground carries a paw that landed on time.
    const rest = z
    if (speed) z += ahead - Math.max(0, t - swing) * stride
    // Moved in one go, as when the dog hops down from the door.
    if (Math.hypot(this.x - x, this.z - rest) > 0.75) return this.place(x, z, matrix)
    const off = Math.hypot(this.x - x, this.z - z)
    if (this.shuffle < 0 && this.down && (speed ? t >= swing && off > 0.16 : off > 0.045)) {
      this.raise(0)
      this.shuffle = 0
    } else if (this.shuffle < 0 && !speed && !this.down) {
      this.raise(0)
      this.shuffle = 0
    }
    if (this.shuffle >= 0) {
      const u = (this.shuffle = Math.min(1, this.shuffle + dt / (speed ? 0.12 : 0.22)))
      this.toward(x, z, u)
      this.lift = 0.45 * Math.sin(Math.PI * u) ** 2
      if (u === 1) this.land(matrix)
    } else if (!speed) return
    else if (t < swing) {
      const s = t / swing
      if (this.down) this.raise(s)
      this.toward(x, z, clamp((s - this.began) / Math.max(0.001, 1 - this.began)))
      this.lift = Math.sin(Math.PI * s) ** 2
    } else if (!this.down) this.place(x, z, matrix)
  }
}
