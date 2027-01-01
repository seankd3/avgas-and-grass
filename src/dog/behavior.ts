import { strideLength } from './gait'

// Metres, seconds, +Z forward. Only plain state goes through the live reload snapshot.
export const dogKg = 28
export type Mode = 'aboard' | 'following' | 'exploring' | 'finding' | 'alert' | 'resting' | 'shaking'
/** Off to somewhere new, nose down on a spot, standing with its head up, or sitting or lying by its person. */
export type Pastime = 'wander' | 'sniff' | 'look' | 'sit' | 'lie'
export type Point = { x: number; z: number }
export type Ground = {
  height(x: number, z: number): number
  depth(x: number, z: number, y: number): number
  clear(x: number, z: number, y: number): boolean
  sheltered?(x: number, z: number): boolean
  /** Whether a tall shrub stands there. The dog goes round it, or through when there is no way round. */
  thicket?(x: number, z: number): boolean
  shelter(player: Point): Point | undefined
  /** The next point on the way round to the player, when something stands between (wildlife/paths). */
  toward?(x: number, y: number, z: number, out: Point): boolean
}
export type Conditions = { temp: number; rain: number; snow: number }
export type Frame = {
  player: Point
  exit: Point
  walking: boolean
  weather: Conditions
  danger?: Readonly<Point>
  discovery?: Readonly<Point>
}

export class Companion {
  mode: Mode = 'aboard'
  x = 0
  y = 0
  z = 0
  yaw = 0
  speed = 0
  stride = 0
  time = 0
  age = 0
  idle = 0
  wetness = 0
  stay = false
  heel = 0
  bark = false
  /** What it does with its time while the pilot stands about, and how long it has been at that, s. */
  pastime: Pastime = 'wander'
  pastimeAge = 0
  private shake = false
  private cooldown = 0
  private yipDelay = 0
  private lastX = 0
  private lastZ = 0
  private turn = 0
  private way = { x: 0, z: 0 }
  private spot = { x: 0, z: 0 }
  private spots = 0

  whistle(player: Point) {
    if (this.mode === 'aboard') return
    this.stay = !this.stay && Math.hypot(player.x - this.x, player.z - this.z) < 2.1
    this.heel = this.stay ? 0 : 12
    this.idle = 0
    this.enter(this.stay ? 'resting' : 'following')
  }

  reset() {
    this.mode = 'aboard'
    this.x = this.y = this.z = this.yaw = 0
    this.speed = this.stride = this.time = this.age = this.idle = 0
    this.wetness = this.heel = this.cooldown = this.yipDelay = this.lastX = this.lastZ = this.turn = 0
    this.stay = this.shake = this.bark = false
    this.pastime = 'wander'
    this.pastimeAge = this.spots = this.spot.x = this.spot.z = 0
  }

  private enter(mode: Mode) {
    if (this.mode !== mode) this.age = 0
    this.mode = mode
  }

  private land(x: number, z: number, ground: Ground, distance?: number) {
    const y = ground.height(x, z)
    if (distance !== undefined && Math.abs(y - this.y) > 0.095 + distance * 0.8) return false
    if (ground.depth(x, z, y) > 0.21 || !ground.clear(x, z, y)) return false
    this.x = x
    this.y = y
    this.z = z
    return true
  }

  /** Turns on the spot, no quicker than a dog can step round. */
  private face(dt: number, x: number, z: number, rate: number) {
    const off = Math.atan2(x - this.x, z - this.z) - this.yaw, turn = Math.atan2(Math.sin(off), Math.cos(off))
    this.yaw += Math.sign(turn) * Math.min(Math.abs(turn) * (1 - Math.exp(-dt * 9)), rate * dt)
  }

  private take(pastime: Pastime) {
    this.pastime = pastime
    this.pastimeAge = 0
  }

  /** The pilot is standing about. It noses round a few places close by, looks up between them, and before long settles down. */
  private linger(dt: number, player: Point, ground: Ground) {
    if (this.mode !== 'exploring') {
      this.spots = 0
      this.take('look')
    }
    this.enter('exploring')
    this.pastimeAge += dt
    const { pastime, pastimeAge: age } = this
    // Never the same twice: how long, and which way, follow from when it began.
    const roll = (Math.sin(this.spots * 12.9898 + this.lastX * 7.1 + this.lastZ * 3.3) * 43758.5453) % 1, dice = Math.abs(roll)
    if (pastime === 'wander') {
      this.walk(dt, ground, this.spot.x - this.x, this.spot.z - this.z, 0.12, false, 1.15)
      if (this.speed < 0.02 || age > 7) this.take('sniff')
    } else if (pastime === 'sniff') {
      if (age > 2.2 + 3 * dice) this.take('look')
    } else if (pastime === 'look') {
      if (age > 1.6 + 2.5 * dice) {
        if (this.idle > 22) return this.take('sit')
        // The next place is part of the way round the pilot, at another distance.
        const a = Math.atan2(this.x - player.x, this.z - player.z) + (0.7 + 1.1 * dice) * (roll > 0 ? 1 : -1), r = 1.9 + 2.4 * ((dice * 7.7) % 1)
        this.spots++
        this.spot.x = player.x + Math.sin(a) * r
        this.spot.z = player.z + Math.cos(a) * r
        this.take('wander')
      }
    } else {
      this.face(dt, player.x, player.z, pastime === 'sit' && age < 1 ? 2.5 : 0)
      if (pastime === 'sit' && age > 14 + 10 * dice) this.take('lie')
    }
  }

  private walk(dt: number, ground: Ground, dx: number, dz: number, stop: number, home = false, most = 8) {
    let gap = Math.hypot(dx, dz) - stop
    if (home && ground.toward?.(this.x, this.y, this.z, this.way)) {
      // The player is round the corner, however near. Take the way there at a good trot.
      dx = this.way.x - this.x
      dz = this.way.z - this.z
      gap = Math.max(gap, Math.hypot(dx, dz) + 1)
    }
    if (!dt || gap < 0.035) return
    const target = Math.atan2(dx, dz)
    const distance = Math.min(gap, dt * Math.min(most, 0.55 + gap * 1.3))
    // Fan out on both sides of the direct line. Keep the chosen side while
    // skirting a wall so a head-on approach doesn't alternate left and right.
    const within = ground.thicket?.(this.x, this.z)
    for (const wary of ground.thicket && !within ? [true, false] : [false]) for (let i = 0; i <= (wary ? 7 : 10); i++) {
      const side = (this.turn || 1) * (i % 2 ? 1 : -1)
      const heading = target + side * Math.ceil(i / 2) * 0.38
      const x = this.x + Math.sin(heading) * distance
      const z = this.z + Math.cos(heading) * distance
      if (wary && (ground.thicket!(x, z) || ground.thicket!(this.x + Math.sin(heading) * 0.3, this.z + Math.cos(heading) * 0.3))) continue
      if (!this.land(x, z, ground, distance)) continue
      this.turn = i ? side : 0
      const angle = heading - this.yaw
      this.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 12))
      this.speed = distance / dt
      this.stride += Math.PI * 2 * distance / strideLength(this.speed)
      return
    }
  }

  step(dt: number, frame: Frame, ground: Ground) {
    const { player, exit, weather, danger, discovery } = frame
    this.bark = false
    this.time += dt
    this.age += dt
    this.yipDelay = Math.max(0, this.yipDelay - dt)
    this.cooldown = Math.max(0, this.cooldown - dt)
    this.heel = Math.max(0, this.heel - dt)
    this.speed = 0
    if (!frame.walking) {
      this.enter('aboard')
      this.stay = this.shake = false
      this.idle = this.heel = 0
      this.wetness = Math.max(0, this.wetness - dt / 90)
      return
    }
    if (this.mode === 'aboard') {
      // Look for a safe landing beside the door, including when parked at the waterline.
      let found = this.land(exit.x, exit.z, ground)
      for (let i = 1; !found && i <= 48; i++) {
        const r = Math.sqrt(i) * 0.56
        found = this.land(exit.x + r * Math.sin(i * 2.4), exit.z + r * Math.cos(i * 2.4), ground)
      }
      if (!found) return
      this.enter('following')
      this.yaw = Math.atan2(player.x - this.x, player.z - this.z)
      this.lastX = player.x
      this.lastZ = player.z
    }
    if (Math.hypot(player.x - this.lastX, player.z - this.lastZ) > 0.22) {
      this.lastX = player.x
      this.lastZ = player.z
      this.idle = 0
    } else this.idle += dt
    const wading = ground.depth(this.x, this.z, this.y) > 0.025
    const shelter = ground.shelter(player)
    const covered = ground.sheltered?.(this.x, this.z) ?? (shelter && Math.hypot(shelter.x - this.x, shelter.z - this.z) < 1)
    const rain = covered ? 0 : weather.rain
    this.wetness = wading ? 1 : Math.min(1, Math.max(0, this.wetness + dt * (rain * 0.24 - 0.016)))
    if (this.wetness > 0.54) this.shake = true

    if (danger && this.heel < 9 && Math.hypot(danger.x - this.x, danger.z - this.z) <= 55) {
      this.bark = this.mode !== 'alert' && !this.cooldown
      if (this.bark) this.cooldown = 6
      this.enter('alert')
      this.face(dt, danger.x, danger.z, 7)
      return
    }
    if (this.shake && !wading && rain < 0.1) {
      this.enter('shaking')
      if (this.age < 1.25) return
      this.shake = false
      this.wetness *= 0.35
    }
    if (this.stay) {
      this.enter('resting')
      return
    }
    const dx = player.x - this.x, dz = player.z - this.z
    if (discovery && !danger && !this.heel) {
      const east = discovery.x - player.x, south = discovery.z - player.z
      const range = Math.hypot(east, south)
      if (range > 12 && range <= 65) {
        this.bark = this.mode !== 'finding' && !this.yipDelay
        if (this.bark) this.yipDelay = 8
        this.enter('finding')
        // Wait short of the wreck or 18 m ahead, then turn back to
        // check on the pilot. Use the same obstacle fan as following.
        const lead = Math.min(18, range - 7) / range
        this.walk(dt, ground, dx + east * lead, dz + south * lead, 0.15)
        if (!this.speed) {
          const back = Math.atan2(dx, dz) - this.yaw
          this.yaw += Math.atan2(Math.sin(back), Math.cos(back)) * (1 - Math.exp(-dt * 6))
        }
        return
      }
    }
    if (this.idle > 7 && !this.heel && shelter && (weather.temp - Math.max(0, this.y) * 0.0065 < 4 || weather.rain > 0.1 || this.wetness > 0.3)) {
      const sx = shelter.x - this.x, sz = shelter.z - this.z
      if (Math.hypot(sx, sz) < 0.25) this.enter('resting')
      else {
        this.enter('following')
        this.walk(dt, ground, sx, sz, 0.14)
      }
    } else if (!this.heel && this.idle > 4 && Math.hypot(dx, dz) < 6) {
      this.linger(dt, player, ground)
    } else {
      this.enter('following')
      this.walk(dt, ground, dx, dz, this.heel ? 0.95 : 1.7, true)
    }
  }
}
