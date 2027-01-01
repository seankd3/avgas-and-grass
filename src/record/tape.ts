// Exact replay of a flight, to find where two runs of the flight model part. The tape holds the
// airplane as it was, then for every physics step the controls, anything else the game changed on
// the airplane (weather, load, a tree in the way) and a hash of the state that came out. Flying the
// tape again must give the same hash at every step; the first that differs is where to look.
import { fingerprint } from '../build/extent'
import { Plane, step, type Controls } from '../flight'
import type { Season } from '../wilderness/seasons'

type Leaf = number | string | boolean | null
type State = Record<string, Leaf>
type Step = { input: Controls; set?: State; core: Leaf[]; hash: string }
export type Tape = {
  season: Season
  start: ReturnType<Plane['snapshot']>
  steps: Step[]
  /** The whole state every so many steps, to name a field outside the core. */
  full: Record<number, State>
}
export type Divergence = {
  step: number
  seconds: number
  /** The first field that differs, and the step it was seen at if only a later full state shows it. */
  field: string
  seenAt: number
  expected: Leaf | undefined
  actual: Leaf | undefined
}

const every = 120
// Compared at every step, in the order an error spreads: forces reach the rates and velocity first.
const core = [
  'elevator', 'aileron', 'pedal', 'throttle', 'trim', 'flap', 'rpm', 'thrust', 'rollRate', 'pitchRate', 'yawRate',
  'vx', 'vy', 'vz', 'heading', 'pitch', 'bank', 'x', 'y', 'z', 'speed', 'alpha', 'slip', 'ground', 'crash',
]

function flatten(value: unknown, path = '', out: State = {}): State {
  if (value && typeof value === 'object') {
    for (const k of Object.keys(value).sort()) flatten((value as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out)
  } else if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') out[path] = value
  return out
}
const state = (p: Plane) => flatten(p.snapshot())
const hashed = (s: State) => fingerprint(JSON.stringify(Object.entries(s)))
const plain = <V>(v: V): V => JSON.parse(JSON.stringify(v))

function apply(p: Plane, set: State) {
  // A new load object is how the airplane knows to weigh itself again.
  if (Object.keys(set).some((k) => k.startsWith('load.'))) p.load = structuredClone(p.load)
  for (const [path, value] of Object.entries(set)) {
    const keys = path.split('.'), last = keys.pop()!
    let at = p as unknown as Record<string, any>
    for (const k of keys) at = at[k] ??= {}
    if (value === null) delete at[last]
    else at[last] = value
  }
  // Deleting a station's leaves alone leaves an empty vector when the airplane
  // goes under cover or switches back to a single wind measurement.
  if (set['weather.surfaceIce.root'] === null) delete p.weather.surfaceIce
  if (set['weather.wind.x'] === null) delete p.weather.wind
  else if (set['weather.wind.offsets.root.0'] === null && typeof p.weather.wind === 'object')
    delete p.weather.wind.offsets
}

export class TapeRecorder {
  readonly tape: Tape
  private last: State
  private pending?: Pick<Step, 'input' | 'set'>
  constructor(p: Plane) {
    p.impacts.reset() // contacts from before the tape are not on it
    this.tape = { season: plain(p.season), start: plain(p.snapshot()), steps: [], full: {} }
    this.last = state(p)
  }
  before(p: Plane, input: Controls) {
    const now = state(p), set: State = {}
    for (const k in now) if (now[k] !== this.last[k]) set[k] = now[k]
    for (const k in this.last) if (!(k in now)) set[k] = null
    this.pending = { input: plain(input), ...(Object.keys(set).length && { set }) }
  }
  after(p: Plane) {
    if (!this.pending) return
    const s = (this.last = state(p)), { steps, full } = this.tape
    if (steps.length % every === 0) full[steps.length] = s
    steps.push({ ...this.pending, core: core.map((k) => s[k]), hash: hashed(s) })
    this.pending = undefined
  }
}

/** Fly the tape again. Undefined if every step came out the same. */
export function replay(tape: Tape): Divergence | undefined {
  const p = new Plane(() => tape.season)
  p.restore(plain(tape.start))
  p.impacts.reset()
  let parted: number | undefined
  for (let i = 0; i < tape.steps.length; i++) {
    const { input, set, core: expected, hash } = tape.steps[i]
    if (set) apply(p, set)
    p.tick(input)
    const s = state(p)
    if (parted === undefined && hashed(s) === hash) continue
    parted ??= i
    const found = (field: string, was: Leaf | undefined): Divergence =>
      ({ step: parted!, seconds: parted! * step, field, seenAt: i, expected: was, actual: s[field] })
    const k = core.findIndex((f, n) => s[f] !== expected[n])
    if (k >= 0) return found(core[k], expected[k])
    const whole = tape.full[i]
    if (!whole) continue
    const field = [...new Set([...Object.keys(whole), ...Object.keys(s)])].find((f) => whole[f] !== s[f])
    if (field) return found(field, whole[field])
  }
  if (parted === undefined) return
  return { step: parted, seconds: parted * step, field: 'outside the core fields', seenAt: parted, expected: undefined, actual: undefined }
}
