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

export function controllers() {
  try {
    return navigator.getGamepads?.() ?? []
  } catch {
    // Browsers can deny Gamepad access to embedded pages.
    return []
  }
}

export class Xbox {
  private index?: number
  private held = 0
  private tapped = 0
  private menuDirection = 0
  private consumedA = false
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

  down(id: number) {
    return !!(this.held & (1 << id))
  }
  pressed(id: number) {
    return !!(this.tapped & (1 << id))
  }
  get brake() {
    return this.down(button.a) && !this.consumedA
  }
  consumeSelect() {
    this.consumedA = true
  }

  // Take one snapshot per rendered frame. Fixed-rate simulation ticks share
  // the same analog values, while menu and interaction taps fire just once.
  read(pads: readonly (Pick<Gamepad, 'index' | 'connected' | 'mapping' | 'axes' | 'buttons'> | null)[]) {
    // An idle controller (including a virtual pad) must not claim the pilot seat.
    const pad = pads.find((p) => {
      if (!p?.connected || p.mapping !== 'standard') return false
      if (this.index !== undefined) return p.index === this.index
      return (
        p.buttons.some((b) => b.pressed) ||
        p.axes.some((v) => axis(v) !== 0) ||
        axis(p.buttons[button.lt]?.value ?? 0, 0.04) !== 0 ||
        axis(p.buttons[button.rt]?.value ?? 0, 0.04) !== 0
      )
    })
    this.disconnected = this.index !== undefined && !pad
    this.index = pad?.index
    let held = 0
    pad?.buttons.forEach((b, i) => {
      if (b.pressed) held |= 1 << i
    })
    this.tapped = held & ~this.held
    this.held = held
    if (!this.down(button.a)) this.consumedA = false
    this.moveX = axis(pad?.axes[0] ?? 0)
    this.moveY = axis(pad?.axes[1] ?? 0)
    this.lookX = axis(pad?.axes[2] ?? 0)
    this.lookY = axis(pad?.axes[3] ?? 0)
    this.rawLookX = pad?.axes[2] ?? 0
    this.rawLookY = pad?.axes[3] ?? 0
    this.throttle =
      axis(pad?.buttons[button.rt]?.value ?? 0, 0.04) - axis(pad?.buttons[button.lt]?.value ?? 0, 0.04)
    const vertical = pad?.axes[1] ?? 0
    const stick =
      Math.abs(vertical) > 0.55 ? Math.sign(vertical) : Math.abs(vertical) < 0.3 ? 0 : this.menuDirection
    const direction = Number(this.down(button.down)) - Number(this.down(button.up)) || stick
    this.navigate = this.menuDirection === direction ? 0 : direction
    this.menuDirection = direction
    this.active = !!(held || this.throttle || this.moveX || this.moveY || this.lookX || this.lookY)
  }
}
