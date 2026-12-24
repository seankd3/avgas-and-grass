// Smoke is air: every puff has been carried by the wind that blew since it left the fire, so a gust
// shows as a kink that travels down the plume and a wind shift bends it from the fire outward.
import { Vector3 } from 'three'

export type Wind = (x: number, y: number, z: number, out: Vector3) => unknown

const step = 0.1 // seconds between wind samples
export const puffLife = 30

export class Plume {
  private readonly count = Math.round(puffLife / step) + 2
  private readonly x = new Float64Array(this.count)
  private readonly z = new Float64Array(this.count)
  private readonly air = new Vector3()
  private head = 0
  private left = 0
  time = 0

  constructor(private readonly wind: (out: Vector3) => unknown) {
    // The fire was burning before anyone looked.
    wind(this.air)
    for (let i = 0; i < this.count; i++) {
      this.x[i] = (i - this.count) * step * this.air.x
      this.z[i] = (i - this.count) * step * this.air.z
    }
    this.head = this.count - 1
  }

  advance(dt: number) {
    this.time += dt
    this.left += dt
    // After a long pause only the life of a puff matters.
    if (this.left > puffLife) this.left = puffLife
    while (this.left >= step - 1e-9) {
      this.left = Math.max(0, this.left - step)
      const next = (this.head + 1) % this.count
      this.x[next] = this.x[this.head] + this.air.x * step
      this.z[next] = this.z[this.head] + this.air.z * step
      this.head = next
      this.wind(this.air)
    }
  }

  // Downwind distance of smoke that left the fire `age` seconds ago. Near the ground it lags the wind.
  drift(age: number, out: { x: number; z: number }) {
    const back = Math.max(0, (age - this.left) / step)
    const whole = Math.min(this.count - 2, Math.floor(back)), part = Math.min(1, back - whole)
    const a = (this.head - whole + this.count) % this.count, b = (a - 1 + this.count) % this.count
    const slow = age / (age + 1.5)
    const lead = Math.min(age, this.left)
    out.x = slow * (this.x[this.head] + this.air.x * lead - (this.x[a] + (this.x[b] - this.x[a]) * part))
    out.z = slow * (this.z[this.head] + this.air.z * lead - (this.z[a] + (this.z[b] - this.z[a]) * part))
    return out
  }
}
