// Flight hardware exposed by the browser as raw (non-Xbox) Gamepads.
// Work from physical endpoints so reversed pots and offset centers need no switches.
import type { Store } from './store'
import type { Choice, ShowPage } from './settings'

const axes = {
  roll: ['Roll', 'full right', 'full left'],
  pitch: ['Pitch', 'fully back', 'fully forward'],
  rudder: ['Rudder', 'full right', 'full left'],
  throttle: ['Throttle', 'full power'],
  brakeLeft: ['Left brake', 'fully pressed'],
  brakeRight: ['Right brake', 'fully pressed'],
}
type Axis = keyof typeof axes
type Pad = Pick<Gamepad, 'id' | 'mapping' | 'connected' | 'axes'>
type Source = { id: string; index: number }
type Binding = Source & { zero: number; high: number; low?: number }
type Profile = Partial<Record<Axis, Binding>>
const names = Object.keys(axes) as Axis[]
const key = 'gg-flight-axes-1'
const valid = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1
function usable(axis: Axis, b: Binding) {
  return b && typeof b.id === 'string' && b.id.length > 0 && Number.isInteger(b.index) && b.index >= 0 &&
    valid(b.zero) && valid(b.high) && Math.abs(b.high - b.zero) >= 0.25 &&
    (axes[axis].length === 2 ? b.low === undefined :
      valid(b.low) && Math.abs(b.low - b.zero) >= 0.25 && (b.low - b.zero) * (b.high - b.zero) < 0)
}
function source(pads: readonly (Pad | null)[], id: string) {
  let match: Pad | undefined
  for (const pad of pads) {
    if (!pad?.connected || pad.mapping !== '' || pad.id !== id) continue
    if (match) return // two identical devices, no safe way to tell them apart after a reconnect
    match = pad
  }
  return match
}
function scale(b: Binding, value: number) {
  const v = value - b.zero
  const negative = v * (b.high - b.zero) < 0
  const end = negative ? b.low : b.high
  if (end === undefined) return 0
  const travel = Math.min(1, Math.max(0, (v / (end - b.zero) - 0.04) / 0.96))
  if (!travel || b.low === undefined) return travel
  return (negative ? -1 : 1) * travel * (0.65 + 0.35 * travel)
}

export class FlightAxes {
  private profile: Profile = {}
  private pads: readonly (Pad | null)[] = []
  private attached = new Set<Axis>()
  private pickedUp = false
  private previous?: number
  readonly input: Partial<Record<Axis, number>> = {}
  constructor(private store?: Store) {
    try {
      const raw = JSON.parse(store?.getItem(key) ?? '{}')
      for (const name of names) if (usable(name, raw?.[name])) this.profile[name] = raw[name]
    } catch { /* no usable profile */ }
  }
  private save() {
    this.releaseThrottle()
    try {
      this.store?.setItem(key, JSON.stringify(this.profile))
      if (this.store) return 'Saved on this computer.'
    } catch { /* storage can be blocked */ }
    return 'Changed for this session only.'
  }
  releaseThrottle() {
    this.pickedUp = false
    this.previous = undefined
  }
  // Returning to a saved or rewound airplane must never slam its throttle to a physical stop.
  throttle(current: number) {
    const v = this.input.throttle
    if (v === undefined) return
    if (Math.abs(v - current) < 0.04 || (this.previous !== undefined && (v - current) * (this.previous - current) <= 0))
      this.pickedUp = true
    this.previous = v
    if (this.pickedUp) return v
  }
  read(pads: readonly (Pad | null)[]) {
    this.pads = pads
    let lost = false
    for (const name of names) {
      const b = this.profile[name]
      if (!b && !this.attached.has(name)) continue
      const value = b && source(pads, b.id)?.axes[b.index]
      if (b && valid(value)) {
        this.attached.add(name)
        this.input[name] = scale(b, value)
      } else {
        if (this.attached.delete(name) && b) lost = true
        delete this.input[name]
        if (name === 'throttle') this.releaseThrottle()
      }
    }
    return lost
  }

  menu(show: ShowPage, close: () => void) {
    const list = (note = '', at = 0) => {
      const choices: Choice[] = names.map((name, i) => {
        const b = this.profile[name]
        const status = b ? (source(this.pads, b.id) ? 'Axis ' + (b.index + 1) : 'Disconnected') : 'Unassigned'
        return [axes[name][0] + ' · ' + status, () => assign(name, i)]
      })
      show('Flight hardware', note || 'Use a joystick, yoke, throttle or pedals. Press a button on the device first. After loading a flight, move the throttle through its cockpit position to take control.',
        [...choices, ['Back', close]], close, at)
    }
    const assign = (name: Axis, i: number) => {
      const [label, high, low] = axes[name]
      const back = () => list('', i)
      const retry = (reason: string) => list(reason + ' Try ' + label.toLowerCase() + ' again.', i)
      const choices: Choice[] = [['Set start position', () => {
        const rest = this.pads.flatMap(p => p && source(this.pads, p.id) === p ? [{ id: p.id, values: [...p.axes] }] : [])
        if (!rest.length) return retry('No distinct raw controller found. Check the connection and press a button.')
        const finish = (binding: Binding) => {
          if (!usable(name, binding)) return retry('The stops must be on opposite sides of center.')
          const taken = names.find(n => n !== name && this.profile[n]?.id === binding.id && this.profile[n]?.index === binding.index)
          if (taken) return retry('Already assigned to ' + axes[taken][0] + '.')
          this.profile[name] = binding
          list(this.save(), i)
        }
        show(label, 'Move only this control to ' + high + ' and hold it there.', [['Capture position', () => {
          const moved: Binding[] = []
          for (const { id, values } of rest) {
            const p = source(this.pads, id)
            values.forEach((zero, index) => {
              const high = p?.axes[index]
              if (valid(zero) && valid(high) && Math.abs(high - zero) >= 0.25) moved.push({ id, index, zero, high })
            })
          }
          if (moved.length !== 1) return retry('Move exactly one axis through its full travel.')
          const b = moved[0]
          if (!low) return finish(b)
          show(label, 'Now hold ' + low + '.', [['Capture opposite stop', () =>
            finish({ ...b, low: source(this.pads, b.id)?.axes[b.index] })], ['Cancel', back]], back)
        }], ['Cancel', back]], back)
      }]]
      if (this.profile[name]) choices.push(['Unassign', () => { delete this.profile[name]; list(this.save(), i) }])
      const start = low ? 'Center the control.' : name === 'throttle' ? 'Move to idle.' : 'Release both brakes.'
      show(label, start + ' Keep all other axes still until calibration ends.', [...choices, ['Cancel', back]], back)
    }
    list()
  }
}
