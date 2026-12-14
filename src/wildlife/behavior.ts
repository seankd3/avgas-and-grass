import { clamp, smooth } from '../land'

export type Mammal = 'bear' | 'moose' | 'caribou' | 'sheep' | 'fox'
export type Species = Mammal | 'eagle' | 'raven'
export type Action = 'graze' | 'walk' | 'stand' | 'warn' | 'bluff' | 'charge' | 'flee' | 'dead'
export type Call = 'huff' | 'snap' | 'roar' | 'grunt' | 'croak'
export const bird = (s: Species) => s === 'raven' || s === 'eagle'
export const stature = {
  bear: 1.35,
  moose: 2.25,
  caribou: 1.45,
  sheep: 1.02,
  fox: 0.48,
  eagle: 0.32,
  raven: 0.2,
}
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
    this.action = state
    this.age = 0
    if (state === 'warn' || state === 'stand') this.call = 'huff'
    if (state === 'charge' || state === 'bluff') this.call = 'roar'
    if (state === 'flee' && this.species === 'moose') this.call = 'grunt'
  }
  shot(damage: number) {
    if (this.action === 'dead') return
    this.hp = Math.max(0, this.hp - damage)
    if (!this.hp) this.enter('dead')
    else if (
      this.species !== 'bear' ||
      this.nerve < 0.75 ||
      this.hp < 80 ||
      (this.action !== 'charge' && this.action !== 'warn')
    )
      this.enter('flee')
    else this.enter('charge')
  }
  // Distance is horizontal for a pedestrian. Engine pressure uses 3D slant range.
  step(dt: number, pedestrian: number, engine: boolean) {
    this.age += dt
    this.cooldown -= dt
    this.callDelay -= dt
    const s = this.species
    if (this.action === 'dead') {
      this.speed = 0
      return 0
    }
    if (engine || (s !== 'bear' && pedestrian < (s === 'moose' ? 17 : 29))) {
      this.enter('flee')
    } else if (this.action === 'flee') {
      if (this.age > 6 && pedestrian > 42) this.enter('walk')
    } else if (s === 'bear' && (pedestrian < 34 || this.alert)) {
      if (pedestrian > 45) this.enter('flee')
      else if (this.action === 'bluff') {
        if (pedestrian < 6 || this.age > 3) this.enter('flee')
      } else if (this.action === 'charge') {
        if (this.age > 9) this.enter('flee')
      } else if (this.action === 'stand') {
        if (this.age >= 2 || pedestrian < 10) this.enter('warn')
      } else if (this.action === 'warn') {
        if (this.age - dt < 0.35 && this.age >= 0.35) this.call = 'snap'
        if (this.age > 1.25) this.enter(pedestrian < 12 || this.nerve > 0.6 ? 'charge' : 'bluff')
      } else this.enter(pedestrian < 12 ? 'warn' : 'stand')
    } else if (this.age > 5 + 4 * this.nerve) {
      this.enter(this.action === 'walk' ? 'graze' : 'walk')
    }
    if (this.callDelay <= 0) {
      if (s === 'raven') this.call = 'croak'
      if (s === 'moose') this.call = 'grunt'
      this.callDelay = 14 + this.nerve * 23
    }
    const contact = this.action === 'charge' && pedestrian < 1.65
    const target = contact
      ? 0
      : this.action === 'flee' || this.action === 'charge' || this.action === 'bluff'
        ? run[s]
        : bird(s)
          ? run[s] * 0.67
          : this.action === 'walk'
            ? 1.2
            : 0
    this.speed += clamp(target - this.speed, -dt * 23, dt * 10)
    this.stride += (dt * this.speed * 6.28) / (1.3 + 3.5 * smooth(0, 12, this.speed))
    if (contact && this.cooldown <= 0) {
      this.cooldown = 1.15
      return 35
    }
    return 0
  }
  get alert() {
    return (
      this.action === 'stand' || this.action === 'warn' || this.action === 'bluff' || this.action === 'charge'
    )
  }
  get rise() {
    return this.action === 'stand' ? smooth(0, 0.65, this.age) * smooth(2, 1.45, this.age) : 0
  }
}
