import type { WheelContact } from './flight'

type Pad = Pick<Gamepad, 'index' | 'connected' | 'mapping' | 'axes' | 'buttons'> & {
  readonly source?: unknown
  vibrationActuator?: Pick<GamepadHapticActuator, 'playEffect'>
}

const padKey = (pad: Pad): unknown => pad.source ?? pad.index

// Browser standard layout, named for the labels on an Xbox controller.
export const button = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  view: 8,
  menu: 9,
  leftStick: 10,
  rightStick: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const

function axis(value: number, deadZone = 0.14) {
  // Keep very small corrections possible without amplifying stick drift.
  const travel = (Math.abs(value) - deadZone) / (1 - deadZone)
  return travel > 0 ? Math.sign(value) * travel * (0.6 + 0.4 * travel) : 0
}

const noPads: readonly (Gamepad | null)[] = []
let connectedPads = 0
let sawPad = false
let lastPadProbe = -Infinity
let listeningPads = false

function watchPads() {
  if (listeningPads || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  listeningPads = true
  window.addEventListener('gamepadconnected', () => {
    connectedPads++
    sawPad = true
  })
  window.addEventListener('gamepaddisconnected', () => {
    connectedPads = Math.max(0, connectedPads - 1)
  })
}

export function controllers() {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return noPads
    watchPads()
    // Avoid Chromium's synchronous navigator.getGamepads() IPC every frame when no pad is attached.
    // Poll at 2 Hz as a fallback for virtual/mocked pads that do not dispatch gamepadconnected.
    if (connectedPads === 0 && !sawPad) {
      const now = typeof performance !== 'undefined' ? performance.now() : 0
      if (now - lastPadProbe < 500) return noPads
      lastPadProbe = now
    }
    const pads = navigator.getGamepads() ?? noPads
    let any = false
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]?.connected) {
        any = true
        break
      }
    }
    sawPad = any
    if (!any && connectedPads === 0 && typeof performance !== 'undefined') lastPadProbe = performance.now()
    return pads
  } catch {
    // Browsers can deny Gamepad access to embedded pages.
    return noPads
  }
}

export class Xbox {
  private index?: number
  private activeKey?: unknown
  private activeSource?: unknown
  private held = 0
  private tapped = 0
  private lifted = 0
  private menuDirection = 0
  private consumedA = false
  // The player's layout (src/ui/bindings.ts): the real button that works each of the ones above.
  private order: readonly number[] = Object.values(button)
  private physical = 0
  private present = new Set<unknown>() // pads (by source identity or index) there at the last read
  private nextPresent = new Set<unknown>()
  private dropped = false // a pad has gone away this session
  // Real buttons down since before the layout changed or their pad came back: not presses, until let go.
  private stale = 0
  moveX = 0
  moveY = 0
  lookX = 0
  lookY = 0
  // Raw right stick, for the radial look response in main.ts.
  rawLookX = 0
  rawLookY = 0
  throttle = 0
  navigate = 0
  disconnected = false
  active = false

  set layout(order: readonly number[]) {
    if (order === this.order || order.every((b, i) => b === this.order[i])) return
    this.order = order
    this.stale = this.physical
    this.held = 0
  }

  get deviceIndex() {
    return this.index
  }
  isOwnedBy(source: unknown) {
    return this.activeKey !== undefined && this.activeSource === source
  }
  physicalButton(id: number) {
    return this.order[id] ?? id
  }
  down(id: number) {
    return !!(this.held & (1 << id))
  }
  pressed(id: number) {
    return !!(this.tapped & (1 << id))
  }
  released(id: number) {
    return !!(this.lifted & (1 << id))
  }
  get brake() {
    return this.down(button.a) && !this.consumedA
  }
  consumeSelect() {
    this.consumedA = true
  }

  private actuator?: Pad['vibrationActuator']
  private impacts: number[] | null = null
  private nextPulse = 0

  /** One knock in the hands, 0 a tap to 1: a shot, a blow, something striking the airplane. */
  knock(strength: number, now: number) {
    if (strength < 0.05) return
    const s = Math.min(1, strength)
    // It has the motors to itself until it is over.
    this.nextPulse = now + 110
    this.play(60 + 50 * s, 0.12 + 0.33 * s, 0.1 + 0.2 * s)
  }
  private play(duration: number, strongMagnitude: number, weakMagnitude: number) {
    if (!this.actuator?.playEffect) return
    try {
      void this.actuator.playEffect('dual-rumble', { duration, strongMagnitude, weakMagnitude }).catch(() => {})
    } catch {
      // Unsupported effect or disconnected between polling and playback.
    }
  }

  /** The ground through the wheels, and `buffet`, 0 to 1: the wing's stalled air shaking the stick. */
  feedback(wheels: readonly WheelContact[], now: number, buffet = 0) {
    if (!this.impacts) this.impacts = wheels.map((w) => w.impacts)
    let hit = 0, buzz = 0
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i]
      if (w.impacts > (this.impacts[i] ?? 0)) hit = Math.max(hit, w.touchdown * (i === 2 ? 0.45 : 1))
      this.impacts[i] = w.impacts
      if (w.load > 0 && w.surface)
        buzz = Math.max(buzz, w.surface.roughness * Math.min(1, w.speed / 12) * (0.5 + Math.abs(w.compressionVel)))
    }
    if (hit < 0.35 && (now < this.nextPulse || (buzz < 0.15 && buffet < 0.05))) return
    this.nextPulse = now + 120
    // The buffet is a slow, uneven shudder: every other pulse is the heavier.
    this.beat = !this.beat
    this.play(
      hit >= 0.35 ? 90 : 65,
      Math.min(0.36, Math.max(hit * 0.1, buffet * (this.beat ? 0.17 : 0.08))),
      Math.max(Math.min(0.14, buzz * 0.18), buffet * 0.1),
    )
  }
  private beat = false

  private value(pad: Pad | null | undefined, id: number) {
    const real = this.order[id]
    return (this.stale >> real) & 1 ? 0 : (pad?.buttons[real]?.value ?? 0)
  }

  // Take one snapshot per rendered frame. Fixed-rate simulation ticks share
  // the same analog values, while menu and interaction taps fire just once.
  read(pads: readonly (Pad | null)[]) {
    // An idle controller (including a virtual pad) must not claim the pilot seat.
    const pad = pads.find((p) => {
      if (!p?.connected || p.mapping !== 'standard') return false
      if (this.activeKey !== undefined) return padKey(p) === this.activeKey
      return (
        p.buttons.some((b) => b.pressed) ||
        p.axes.some((v) => axis(v) !== 0) ||
        axis(p.buttons[button.lt]?.value ?? 0, 0.04) !== 0 ||
        axis(p.buttons[button.rt]?.value ?? 0, 0.04) !== 0
      )
    })
    this.disconnected = this.activeKey !== undefined && !pad
    if (this.disconnected) this.dropped = true
    const key = pad ? padKey(pad) : undefined
    const back = key !== undefined && this.dropped && !this.present.has(key)
    this.nextPresent.clear()
    for (const p of pads) if (p?.connected) this.nextPresent.add(padKey(p))
    const prevPresent = this.present
    this.present = this.nextPresent
    this.nextPresent = prevPresent
    this.activeKey = key
    this.activeSource = pad?.source
    this.index = pad?.index
    this.actuator = pad?.vibrationActuator
    let physical = 0
    pad?.buttons.forEach((b, i) => {
      if (b.pressed) physical |= 1 << i
    })
    this.physical = physical
    this.stale = back ? physical : this.stale & physical
    let held = 0
    for (let i = 0; i < this.order.length; i++) if ((physical & ~this.stale) >> this.order[i] & 1) held |= 1 << i
    this.tapped = held & ~this.held
    this.lifted = this.held & ~held
    this.held = held
    if (!this.down(button.a)) this.consumedA = false
    this.moveX = axis(pad?.axes[0] ?? 0)
    this.moveY = axis(pad?.axes[1] ?? 0)
    this.lookX = axis(pad?.axes[2] ?? 0)
    this.lookY = axis(pad?.axes[3] ?? 0)
    this.rawLookX = pad?.axes[2] ?? 0
    this.rawLookY = pad?.axes[3] ?? 0
    this.throttle =
      axis(this.value(pad, button.rt), 0.04) - axis(this.value(pad, button.lt), 0.04)
    const vertical = pad?.axes[1] ?? 0
    const stick =
      Math.abs(vertical) > 0.55 ? Math.sign(vertical) : Math.abs(vertical) < 0.3 ? 0 : this.menuDirection
    const direction = Number(this.down(button.down)) - Number(this.down(button.up)) || stick
    this.navigate = back || this.menuDirection === direction ? 0 : direction
    this.menuDirection = direction
    this.active = !!(held || this.throttle || this.moveX || this.moveY || this.lookX || this.lookY)
  }
}

// The bumpers (and Q/E) are on or off, but a pilot's foot eases a pedal in. Held, the rudder
// builds slowly at first and faster as it goes, reaching full in about 0.7 s; let go, it
// recentres in a quarter second. So a tap is a nudge of a few degrees and a hold is full rudder.
// `held` is the digital input (-1, 0 or 1), `current` the eased rudder; returns the next one.
export function easeRudder(current: number, held: number, dt: number) {
  if (held === 0 || held * current < 0) return Math.sign(current) * Math.max(0, Math.abs(current) - 4 * dt)
  const next = Math.abs(current) + (0.8 + 1.6 * Math.abs(current)) * dt
  return Math.sign(held) * Math.min(Math.abs(held), next)
}
