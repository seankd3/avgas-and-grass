// A knock felt at a distance: something heavy hits, and moments later it arrives in the view, the
// controller and the ear together. Each has a place, a strength and a reach; the wave crosses to
// the listener at the speed of sound. The view's offset is rebuilt from what is still ringing each
// frame, never added up, so it always comes back exactly to rest.
type Place = { readonly x: number; readonly y: number; readonly z: number }
type Knock = {
  x: number
  y: number
  z: number
  strength: number
  reach: number
  start: number
  heard?: (gain: number) => void
  arrived: boolean
}
const sound = 343 // m/s
const ring = 0.4 // s a knock is felt for
const carry = 6 // a knock is heard this many times further than it is felt

/** What is left of a knock at a distance: all of it beside it, half at half its reach, none beyond. */
export function falloff(distance: number, reach: number) {
  const t = Math.min(1, Math.max(0, distance / reach))
  return 1 - 3 * t * t + 2 * t * t * t
}

export class Jolts {
  private knocks: Knock[] = []
  private clock = 0
  // What the listener feels now: `hit`, the hardest knock that arrived this frame, and how far the
  // head is thrown, in radians. One object, rewritten each frame.
  readonly felt = { hit: 0, pitch: 0, yaw: 0, roll: 0 }

  /** `strength` 0 a tap to 1 as hard as it gets; `heard` plays its sound as it arrives. */
  emit(at: Place, strength: number, reach: number, heard?: (gain: number) => void) {
    if (!(strength > 0) || !(reach > 0)) return
    if (this.knocks.length >= 32) this.knocks.shift()
    this.knocks.push({ x: at.x, y: at.y, z: at.z, strength: Math.min(1, strength), reach, start: this.clock, heard, arrived: false })
  }
  /** Moves time on and gathers what reaches a listener there. */
  update(dt: number, ear: Place) {
    this.clock += dt
    const f = this.felt
    f.hit = f.pitch = f.yaw = f.roll = 0
    let kept = 0
    for (let i = 0; i < this.knocks.length; i++) {
      const k = this.knocks[i]
      const distance = Math.hypot(k.x - ear.x, k.y - ear.y, k.z - ear.z)
      const age = this.clock - k.start - distance / sound
      if (age < 0) {
        this.knocks[kept++] = k
        continue
      }
      const level = k.strength * falloff(distance, k.reach)
      if (!k.arrived) {
        k.arrived = true
        f.hit = Math.max(f.hit, level)
        const loud = falloff(distance, k.reach * carry)
        if (loud > 0) k.heard?.(loud)
      }
      if (age >= ring) continue
      const left = level * (1 - age / ring) ** 3
      f.pitch -= 0.011 * left * Math.cos(age * 52)
      f.yaw += 0.004 * left * Math.sin(age * 43)
      f.roll += 0.005 * left * Math.sin(age * 37)
      this.knocks[kept++] = k
    }
    this.knocks.length = kept
    return f
  }
  clear() {
    this.knocks.length = 0
    this.felt.hit = this.felt.pitch = this.felt.yaw = this.felt.roll = 0
  }
}
