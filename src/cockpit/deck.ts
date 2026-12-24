// The works of a cassette player: which key is down, how fast the capstan turns and where the tape
// is. No sound and no meshes, so it can be stepped and tested on its own.
import type { TapeId } from '../audio/tape'

export const keys = ['rewind', 'play', 'forward', 'stop', 'eject'] as const
export type DeckKey = (typeof keys)[number]
type Running = 'play' | 'rewind' | 'forward'

const WIND = 22 // times playing speed
const FULL = 9 // V the motor's governor needs to hold its speed
const DEAD = 5.5 // V below which it stalls

/** The motor's speed a moment later: it takes about a third of a second to pull the tape up to speed. */
export function motor(speed: number, target: number, dt: number) {
  const next = target + (speed - target) * Math.exp(-dt / (target > speed ? 0.11 : 0.06))
  return Math.abs(next - target) < 0.002 ? target : next
}
/** A worn belt and pinch roller: slow wow and quicker flutter, as a share of the speed. */
export const wow = [
  { hz: 0.55, share: 0.0028 },
  { hz: 1.31, share: 0.0016 },
  { hz: 7.3, share: 0.0009 },
] as const
export const wobble = (t: number) => wow.reduce((sum, w) => sum + w.share * Math.sin(2 * Math.PI * w.hz * t), 0)

export class Deck {
  tape?: TapeId
  /** Seconds of tape, at playing speed, past the head. Each cassette keeps its own place. */
  at = 0
  key?: Running
  open = false
  /** Playing speed is 1. */
  speed = 0
  private places = new Map<TapeId, number>()
  private length: (id: TapeId) => number

  /** `length` of a side in seconds. */
  constructor(length: (id: TapeId) => number) {
    this.length = length
  }

  /** Presses a key. Says which way it moved, or nothing when it did nothing. */
  press(key: DeckKey): 'down' | 'up' | 'lid' | undefined {
    if (key === 'stop') {
      if (!this.key) return undefined
      this.key = undefined
      return 'up'
    }
    if (key === 'eject') {
      if (this.open) return undefined
      this.key = undefined
      this.open = true
      return 'lid'
    }
    if (this.key === key || this.open) return undefined
    this.key = key
    return 'down'
  }

  /** Puts a cassette in and shuts the lid, or just shuts it. */
  load(id?: TapeId) {
    this.key = undefined
    if (this.tape) this.places.set(this.tape, this.at)
    this.tape = id
    this.at = (id && this.places.get(id)) ?? 0
    this.speed = 0
    this.open = false
  }

  /** Whether the head is reading music: a tape in, the key down and the motor turning. */
  get sounding() {
    return this.key === 'play' && !!this.tape && this.speed > 0.05 && this.at < this.length(this.tape)
  }

  /** One step on `volts`. True when the tape ran out and the key popped up. */
  step(dt: number, volts: number) {
    const drive = volts < DEAD ? 0 : Math.min(1, volts / FULL)
    this.speed = motor(this.speed, this.key ? drive : 0, dt)
    if (!this.key || !this.tape) return false
    const way = this.key === 'play' ? 1 : this.key === 'forward' ? WIND : -WIND
    const end = this.length(this.tape)
    this.at = Math.min(end, Math.max(0, this.at + way * this.speed * dt))
    if (this.speed < 0.05 || (way < 0 ? this.at > 0 : this.at < end)) return false
    this.key = undefined
    return true
  }
}
