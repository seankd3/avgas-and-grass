// The player's own buttons. The game is written against the Xbox labels and the default keys; this
// module says which real button or key stands in for each of them, so nothing else has to know.
// Flying and walking have their own layouts. Menus always use the printed labels, and Menu and
// Escape always pause, so there is a way back from any layout.
//
// The controller's layout is always a permutation: choosing a taken button swaps the two, so no
// action is ever left without one. Saved in localStorage by stable name.
import { button } from '../gamepad'

export type Place = 'flight' | 'foot'
export type Device = 'pad' | 'keys'
type PadButton = keyof typeof button
type Row = readonly [slot: string, action: string]

const padRows: Record<Place, readonly (readonly [PadButton, string])[]> = {
  flight: [
    ['a', 'Brakes, use what the dot is on'],
    ['b', 'Raise / lower chart'],
    ['x', 'Climb out'],
    ['y', 'GPS, hold for flaps'],
    ['lb', 'Left rudder'],
    ['rb', 'Right rudder'],
    ['lt', 'Throttle down'],
    ['rt', 'Throttle up'],
    ['up', 'Trim nose down, flaps up'],
    ['down', 'Trim nose up, flaps down'],
    ['left', 'Crew radio microphone'],
    ['right', 'Look straight ahead'],
    ['leftStick', 'Grip a lever'],
    ['rightStick', 'Binoculars'],
    ['view', 'Controls page'],
  ],
  foot: [
    ['a', 'Use, or put a build down'],
    ['b', 'Crouch, or finish building'],
    ['x', 'Reload, pour, tie down, stake a strip'],
    ['y', 'Switch hands, or next thing to build'],
    ['lb', 'Jump, or turn a build left'],
    ['rb', 'Reload, or turn a build right'],
    ['lt', 'Aim, or previous thing to build'],
    ['rt', 'Fire, or put a build down'],
    ['up', 'Crew radio'],
    ['down', 'Drop, or take a build down'],
    ['left', 'Crew radio microphone'],
    ['right', 'Build, hold for the multimeter'],
    ['leftStick', 'Sprint'],
    ['rightStick', 'Binoculars'],
    ['view', 'Controls page'],
  ],
}
const keyRows: Record<Place, readonly Row[]> = {
  flight: [
    ['KeyW', 'Throttle up'],
    ['KeyS', 'Throttle down'],
    ['ArrowDown', 'Nose up'],
    ['ArrowUp', 'Nose down'],
    ['KeyA', 'Bank left'],
    ['KeyD', 'Bank right'],
    ['ArrowLeft', 'Bank left (second key)'],
    ['ArrowRight', 'Bank right (second key)'],
    ['KeyQ', 'Left rudder'],
    ['KeyE', 'Right rudder'],
    ['Space', 'Brakes'],
    ['Period', 'Flaps down a notch'],
    ['Comma', 'Flaps up a notch'],
    ['BracketLeft', 'Trim nose down'],
    ['BracketRight', 'Trim nose up'],
    ['Enter', 'Use what the dot is on'],
    ['KeyF', 'Climb out'],
    ['KeyK', 'Raise / lower chart'],
    ['KeyG', 'GPS page'],
    ['KeyN', 'Next waypoint'],
    ['KeyP', 'Plot / erase job'],
    ['KeyJ', 'Flight Service'],
    ['KeyU', 'Return freight (with Shift)'],
    ['KeyZ', 'Binoculars'],
    ['KeyC', 'Cockpit / chase view'],
    ['KeyV', 'Crew radio microphone'],
    ['KeyM', 'Sound on / off'],
    ['KeyR', 'Restart'],
    ['KeyH', 'Controls page'],
  ],
  foot: [
    ['KeyW', 'Forward'],
    ['KeyS', 'Back'],
    ['KeyA', 'Left'],
    ['KeyD', 'Right'],
    ['ShiftLeft', 'Sprint'],
    ['Space', 'Jump'],
    ['KeyC', 'Crouch'],
    ['KeyE', 'Use, or turn a build right'],
    ['KeyF', 'Use (second key)'],
    ['KeyR', 'Reload, tie down'],
    ['KeyQ', 'Drop, or turn a build left'],
    ['Digit1', 'Long gun'],
    ['Digit2', 'Sidearm'],
    ['Digit3', 'Empty hands'],
    ['KeyZ', 'Binoculars'],
    ['KeyB', 'Whistle for the dog'],
    ['KeyO', 'Field workshop'],
    ['KeyV', 'Build'],
    ['KeyM', 'Multimeter'],
    ['BracketLeft', 'Previous thing to build'],
    ['BracketRight', 'Next thing to build'],
    ['Enter', 'Put a build down'],
    ['Backspace', 'Take a build down'],
    ['KeyX', 'Stake a strip'],
    ['KeyK', 'Save a build to the Workshop'],
    ['KeyJ', 'Crew radio'],
    ['KeyH', 'Controls page'],
  ],
}
/** Everything that can be given another button, in the order the settings list it. */
export const rows: Record<Device, Record<Place, readonly Row[]>> = { pad: padRows, keys: keyRows }

const padNames: Record<PadButton, string> = {
  a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', view: 'View', menu: 'Menu',
  leftStick: 'Click LS', rightStick: 'Click RS',
  up: 'D-pad ↑', down: 'D-pad ↓', left: 'D-pad ←', right: 'D-pad →',
}
const keyNames: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', BracketLeft: '[', BracketRight: ']',
  Period: '.', Comma: ',', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`',
  Minus: '-', Equal: '=', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', CapsLock: 'Caps Lock',
}
/** What is printed on a real button or key. */
export const printed = (device: Device, code: string) =>
  device === 'pad'
    ? (padNames[code as PadButton] ?? code)
    : (keyNames[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Numpad '))

/** Keys the browser or the pause menu needs. They are never given away. */
const kept = /^(Escape|Tab|F\d+|ContextMenu|PrintScreen|(Control|Alt|Meta)(Left|Right))$/
/** Menu always pauses, whatever else moves. */
export const bindable = (device: Device, code: string) =>
  device === 'pad' ? code !== 'menu' && Object.hasOwn(button, code) : !!code && !kept.test(code)

const padOrder = Object.keys(button) as PadButton[]
export const asPrinted: readonly number[] = Object.values(button)
type Chosen = Record<Device, Record<Place, Map<string, string>>>
const none = (): Chosen => ({
  pad: { flight: new Map(), foot: new Map() },
  keys: { flight: new Map(), foot: new Map() },
})
const devices = ['pad', 'keys'] as const,
  places = ['flight', 'foot'] as const
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const KEY = 'gg-buttons'

export class Bindings {
  private chosen = none()
  private layouts = { flight: asPrinted, foot: asPrinted }
  private codes = { flight: new Map<string, string>(), foot: new Map<string, string>() }

  constructor(private store?: Store) {
    try {
      this.read(JSON.parse(store?.getItem(KEY) ?? '{}'))
    } catch {
      // A damaged or blocked store leaves the defaults.
    }
    this.build()
  }

  // Only known actions and usable buttons count, and a set where two share one is dropped whole.
  private read(saved: unknown) {
    const file = saved as Partial<Record<Device, Partial<Record<Place, Record<string, unknown>>>>> | null
    for (const device of devices)
      for (const place of places) {
        const entries = Object.entries(file?.[device]?.[place] ?? {}).filter(
          (e): e is [string, string] =>
            typeof e[1] === 'string' && bindable(device, e[1]) && rows[device][place].some(([slot]) => slot === e[0]),
        )
        this.chosen[device][place] = new Map(entries)
        const used = rows[device][place].map(([slot]) => this.at(device, place, slot))
        if (new Set(used).size < used.length) this.chosen[device][place].clear()
      }
  }

  private build() {
    for (const place of places) {
      const pad = this.chosen.pad[place]
      this.layouts[place] = pad.size ? padOrder.map((slot) => button[(pad.get(slot) ?? slot) as PadButton]) : asPrinted
      const codes = (this.codes[place] = new Map<string, string>())
      // A key that was moved off and not taken by anything else does nothing.
      for (const slot of this.chosen.keys[place].keys()) codes.set(slot, '')
      for (const [slot, code] of this.chosen.keys[place]) codes.set(code, slot)
    }
  }

  /** The real button or key an action is on. */
  at(device: Device, place: Place, slot: string) {
    return this.chosen[device][place].get(slot) ?? slot
  }
  /** Its printed name, for hints. */
  name(device: Device, place: Place, slot: string) {
    return printed(device, this.at(device, place, slot))
  }
  /** Which real button works each of the game's buttons (src/gamepad.ts). */
  layout(place: Place | 'menu') {
    return place === 'menu' ? asPrinted : this.layouts[place]
  }
  /** The default key a real key stands for. */
  key(place: Place, code: string) {
    return this.codes[place].get(code) ?? code
  }

  /**
   * Puts an action on a real button or key. If another action was there, the two change places.
   * Says what happened, or undefined when that button cannot be used.
   */
  choose(device: Device, place: Place, slot: string, code: string): string | undefined {
    const list = rows[device][place]
    const action = list.find(([s]) => s === slot)?.[1]
    if (!action || !bindable(device, code)) return undefined
    const set = this.chosen[device][place]
    const before = this.at(device, place, slot)
    const other = list.find(([s]) => s !== slot && this.at(device, place, s) === code)
    const put = (s: string, c: string) => (c === s ? set.delete(s) : set.set(s, c))
    put(slot, code)
    if (other) put(other[0], before)
    this.build()
    this.save()
    const done = `${action} is now ${printed(device, code)}.`
    return other ? `${done}\n${other[1]} had it, so that moved to ${printed(device, before)}.` : done
  }

  get changed() {
    return devices.some((d) => places.some((p) => this.chosen[d][p].size))
  }
  restore() {
    this.chosen = none()
    this.build()
    this.save()
  }
  private save() {
    try {
      if (!this.changed) return this.store?.removeItem(KEY)
      const file = Object.fromEntries(
        devices.map((d) => [d, Object.fromEntries(places.map((p) => [p, Object.fromEntries(this.chosen[d][p])]))]),
      )
      this.store?.setItem(KEY, JSON.stringify(file))
    } catch {
      // Storage may be full or blocked. The choice still holds for this visit.
    }
  }
}

export function browserStore(): Store | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}
export const bindings = new Bindings(browserStore())

/** The button or key to name in a hint: the player's own, for the device in their hands. */
export const prompt = (place: Place, pad: boolean, slot: PadButton, key: string) =>
  pad ? bindings.name('pad', place, slot) : bindings.name('keys', place, key)
