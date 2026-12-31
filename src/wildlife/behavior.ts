import { clamp, smooth } from '../land'
import type { Bird } from './flight'
import { aware, finite, perceive, settle, uneasy, type Sense } from './senses'

export type Mammal = 'bear' | 'moose' | 'caribou' | 'sheep' | 'fox'
export type Species = Mammal | 'eagle' | 'raven'
export type Action = 'graze' | 'walk' | 'listen' | 'stand' | 'warn' | 'bluff' | 'charge' | 'search' | 'flee' | 'dead'
export type Call = 'huff' | 'snap' | 'roar' | 'grunt' | 'croak'
export const flying = ['eagle', 'raven'] as const
export const bird = (s: Species): s is (typeof flying)[number] => s === 'raven' || s === 'eagle'
export const stature = {
  bear: 1.35,
  moose: 2.25,
  caribou: 1.45,
  sheep: 1.02,
  fox: 0.48,
  eagle: 0.32,
  raven: 0.2,
}
/** The same measure for every bird. The span is about seven times it. */
export const wingUnit: Record<Bird, number> = { eagle: stature.eagle, raven: stature.raven, gull: 0.2, duck: 0.135, hen: 0.128, goose: 0.225, swan: 0.32, crane: 0.29 }
const run = { bear: 12, moose: 13, caribou: 15, sheep: 10, fox: 9, eagle: 17, raven: 12 }

export class Behavior {
  action: Action = 'graze'
  age = 0
  speed = 0
  stride = 0
  hp: number
  cooldown = 0
  call?: Call
  callDelay: number
  /** How sure the animal is of the pilot, 0..1. */
  alertness = 0
  /** Seconds since it last had any sight, sound or scent of the pilot. */
  blind = 0
  /** Share of its running pace, for a band keeping together. */
  effort = 1
  // Watched the pilot long enough to go back to feeding.
  private used = false
  // Smoothed pilot approach speed, m/s. Undefined until a caller reports it.
  private pace?: number
  // Time in the current state of its decisive beat, such as a bluff planting its feet.
  private mark = -1
  constructor(
    readonly species: Species,
    readonly nerve: number,
  ) {
    this.hp = species === 'bear' ? 175 : species === 'moose' ? 140 : 65
    this.age = nerve * 7
    this.stride = nerve * 6.28
    this.callDelay = 2 + nerve * 16
  }
  private enter(state: Action) {
    if (this.action === state) return
    // A fright is not forgotten in a moment.
    if (state === 'flee' && this.action !== 'dead') this.alertness = Math.max(this.alertness, 0.8)
    this.action = state
    this.age = 0
    this.mark = -1
    const moose = this.species === 'moose'
    if (state === 'warn' || state === 'stand') this.call = moose ? (state === 'warn' ? 'grunt' : undefined) : 'huff'
    if (state === 'charge' || state === 'bluff') this.call = moose ? 'grunt' : 'roar'
    if (state === 'flee' && moose) this.call = 'grunt'
  }
  shot(damage: number) {
    if (this.action === 'dead' || !(damage >= 0)) return
    this.hp = Math.max(0, this.hp - damage)
    if (!this.hp) this.enter('dead')
    else if (
      this.species !== 'bear' ||
      this.nerve < 0.75 ||
      this.hp < 80 ||
      (this.action !== 'charge' && this.action !== 'warn' && this.action !== 'bluff')
    )
      this.enter('flee')
    else this.enter('charge')
  }
  /** A report that missed, `distance` m from the gun. Wounds go through `shot`. */
  startle(distance: number, intensity = 1) {
    if (this.action === 'dead' || !(distance >= 0) || !(intensity > 0)) return
    if (intensity * (1 - smooth(30, 140, distance)) < 0.2) return
    const a = this.action
    // A bold bear that is already confronting the pilot takes the shot as a challenge.
    if (this.species === 'bear' && this.nerve >= 0.75 && (a === 'charge' || a === 'warn' || a === 'bluff'))
      this.enter('charge')
    else if (!(this.species === 'moose' && a === 'charge')) this.enter('flee')
  }
  /** A herd-mate bolted nearby. True if this animal joins it. */
  alarm() {
    if (this.action === 'dead' || this.action === 'flee') return false
    this.enter('flee')
    return true
  }
  // Distance is horizontal for a pedestrian. Engine pressure uses 3D slant range.
  step(dt: number, pedestrian: number, engine: boolean, sense?: Sense) {
    if (!(dt > 0)) return 0
    dt = Math.min(dt, 1)
    pedestrian = Number.isNaN(pedestrian) ? Infinity : Math.max(0, pedestrian)
    this.age += dt
    this.cooldown -= dt
    this.callDelay -= dt
    const s = this.species
    if (this.action === 'dead') {
      this.speed = 0
      return 0
    }
    const approach = finite(sense?.approach)
    this.pace =
      approach === undefined ? undefined : approach + ((this.pace ?? approach) - approach) * Math.exp(-dt / 0.35)
    const seen = perceive(s, pedestrian, sense)
    this.alertness = settle(this.alertness, seen, dt)
    this.blind = seen < uneasy ? this.blind + dt : 0
    if (engine) this.enter('flee')
    else if (this.action === 'flee') {
      if (this.age > 6 && pedestrian > 42 && !this.aware) this.enter('walk')
    } else if (s === 'bear') this.bear(dt, pedestrian, sense)
    else if (s === 'moose') this.moose(pedestrian)
    else if (bird(s) ? pedestrian < 29 : this.aware) this.enter('flee')
    else this.idle()
    if (this.callDelay <= 0) {
      if (s === 'raven') this.call = 'croak'
      if (s === 'moose') this.call = 'grunt'
      // Ravens over a carcass keep up a running commentary.
      this.callDelay = s === 'raven' && (finite(sense?.carcass) ?? Infinity) < 180 ? 3 + this.nerve * 5 : 14 + this.nerve * 23
    }
    const contact = this.action === 'charge' && pedestrian < 1.65 && !sense?.barred
    const target =
      contact || (this.action === 'bluff' && this.mark >= 0)
        ? 0
        : this.action === 'flee' || this.action === 'charge' || this.action === 'bluff'
          ? run[s] * this.effort
          : bird(s)
            ? run[s] * 0.67
            : this.action === 'walk'
              ? 1.2 * this.effort
              : this.action === 'search'
                ? 2.1
                : 0
    this.speed += clamp(target - this.speed, -dt * 23, dt * 10)
    this.stride += (dt * this.speed * 6.28) / (1.3 + 3.5 * smooth(0, 12, this.speed))
    if (contact && this.cooldown <= 0) {
      this.cooldown = 1.15
      return 35
    }
    return 0
  }
  private get aware() {
    return this.alertness >= aware
  }
  // Feed and move on. A hint of the pilot stops it with its head up until it makes them out,
  // loses them again or gets used to them.
  private idle() {
    if (this.alertness < uneasy * 0.7) this.used = false
    if (this.action === 'listen') {
      if (this.age > 7) this.used = true
      if (this.used || this.alertness < uneasy * 0.7) this.enter('graze')
    } else if (this.alertness > uneasy && !this.used && !bird(this.species)) this.enter('listen')
    else if (this.action !== 'graze' && this.action !== 'walk') this.enter('walk')
    else if (this.age > 5 + 4 * this.nerve) this.enter(this.action === 'walk' ? 'graze' : 'walk')
  }
  // Done with the pilot, though it knows they are there.
  private moveOff() {
    this.used = true
    this.enter('walk')
  }
  /** Go after the rest of the band. */
  follow() {
    if (this.action === 'graze') this.enter('walk')
    else if (this.action === 'walk') this.age = Math.min(this.age, 4)
  }
  // Holding still or backing off slowly reads as no threat. Sprinting away invites a
  // chase; pressing closer is a challenge. Walking away is neither.
  private bear(dt: number, pedestrian: number, sense?: Sense) {
    if (!this.alert) {
      if (this.aware) this.enter(pedestrian < 12 ? 'warn' : 'stand')
      // It casts about where it last had them, then gives up.
      else if (this.action !== 'search') this.idle()
      else if (this.age > 13) this.moveOff()
      return
    }
    // Aboard, or out of reach altogether.
    if (pedestrian === Infinity) return this.enter('flee')
    if (this.blind > 2) {
      // It needs to make them out afresh to take the encounter up again.
      this.alertness = Math.min(this.alertness, aware - 0.05)
      return this.enter('search')
    }
    const pace = this.pace
    const composed = pace !== undefined && pace < 0.6 && pace > -2.8
    const provoked = pace !== undefined && ((pace < -5 && pedestrian < 35) || (pace > 1.2 && pedestrian < 25))
    // A dog working between them splits the bear's attention.
    const hesitate = 1.6 * clamp(finite(sense?.dog) ?? 0)
    const a = this.action
    if (provoked && a !== 'charge') return this.enter('charge')
    if (a === 'charge') {
      if (this.age > 9) this.enter('flee')
    } else if (a === 'bluff') {
      if (this.mark < 0) {
        // Plant the front feet short of the pilot and pop the jaw.
        if (pedestrian < 8 + 4 * (1 - this.nerve)) {
          this.mark = this.age
          this.call = 'snap'
        }
      } else {
        const held = this.age - this.mark
        if (held - dt < 0.7 && held >= 0.7) this.call = 'huff'
        if (held > 1.6) return this.enter('flee')
      }
      if (pedestrian < 2.5 || this.age > 4.5) this.enter('flee')
    } else if (a === 'stand') {
      if (pedestrian < 10) this.enter('warn')
      else if (this.age >= 2 + hesitate) {
        // Having winded or studied a pilot who keeps their distance, it moves off.
        const leave = pedestrian > 34 || (composed && this.nerve < 0.6 && pedestrian > 18)
        this.enter(leave ? 'flee' : 'warn')
      }
    } else if (a === 'warn') {
      if (this.age - dt < 0.35 && this.age >= 0.35) this.call = 'snap'
      if (this.age > 1.25 + hesitate)
        this.enter(pedestrian < 12 || this.nerve > (composed ? 0.85 : 0.6) ? 'charge' : 'bluff')
    }
  }
  // A cow or bull holds its ground. Crowd it and it warns, then runs you down.
  private moose(pedestrian: number) {
    const a = this.action
    if (a === 'warn' || a === 'charge' || a === 'stand') {
      if (this.blind > 4) return this.moveOff()
    } else if (!this.aware) return this.idle()
    if (a === 'charge') {
      if (this.age > 4 || pedestrian > 20) this.enter(pedestrian < 13 ? 'warn' : 'flee')
    } else if (a === 'warn') {
      const crowding = this.age > 3 && (this.pace ?? 0) > -0.5
      if (pedestrian < 7 || (crowding && pedestrian < 13)) this.enter('charge')
      else if (pedestrian > 17) this.nerve > 0.5 ? this.enter('flee') : this.moveOff()
    } else if (pedestrian < 13) this.enter('warn')
    else if (a === 'stand') {
      if (pedestrian > 30 || this.age > 8) this.moveOff()
    } else if (pedestrian < 24 && a !== 'walk') this.enter(this.nerve > 0.8 ? 'flee' : 'stand')
    else this.idle()
  }
  get alert() {
    return (
      this.action === 'stand' || this.action === 'warn' || this.action === 'bluff' || this.action === 'charge'
    )
  }
  get rise() {
    return this.species === 'bear' && this.action === 'stand'
      ? smooth(0, 0.65, this.age) * smooth(2, 1.45, this.age)
      : 0
  }
}
