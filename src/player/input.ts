import { button, controllers, type Xbox } from '../gamepad'
import type { Slot } from './inventory'

// One frame of on-foot intent from the Xbox controller or the keyboard and mouse.
//   Xbox: A is the one action button for whatever the center dot is on (pick up, door, climb in,
//         pour, stow, the career's slips and loads). X reloads or uses the held thing (hold to
//         pour a jerry can), Y swaps (hold to holster), B crouches and cancels, LB jumps,
//         D-pad ↓ drops or throws, LT aims, RT fires, LS click sprints, RS looks.
//         (RS click binoculars, D-pad ↑ radio and D-pad ← mic stay in main.ts; D-pad → builds and
//         takes out the multimeter in src/build, whose tool owns the buttons while it is in hand.)
//         With the binoculars up, A locks
//         onto the animal under the dot and A again lets go; a hard flick of RS breaks the lock.
//         E or F does the same on the keyboard.
//   Keys: WASD, mouse (pointer lock), Shift sprint, Space jump, C crouch, E or F interact,
//         R reload, Q drop, 1–3 select, RMB aim, LMB fire.
export type Intent = {
  moveX: number // strafe, right positive
  moveY: number // forward positive
  stickX: number // raw right stick
  stickY: number
  mouseX: number // counts this frame
  mouseY: number
  sprint: boolean // toggled on by a press, held for the keyboard
  jump: boolean
  crouch: boolean // a press toggles crouch
  interact: boolean
  interactHeld: boolean
  useHeld: boolean // X held: use what is in the hands (pour a jerry can)
  cycle: boolean // a tap of Y swaps
  holster: boolean // holding Y puts the gun away
  select: Slot | null | undefined // undefined: no change; null: empty hands
  aim: boolean
  fire: boolean
  fireHeld: boolean
  reload: boolean
  drop: boolean
  pad: boolean
}

export class Controls {
  private held = new Set<string>()
  private edges = new Set<string>()
  private dx = 0
  private dy = 0
  private sprintLatch = false
  private off: (() => void)[] = []
  private releasing = false
  // A trigger pull shorter than a frame (easy at 15 fps) still fires: between frames the
  // controller is read again, and a pull that came and went is kept for the next frame.
  private pulled = false
  private pulling = false
  locked = false

  constructor(
    private canvas: HTMLCanvasElement,
    private active: () => boolean,
    onUnlock: () => void,
  ) {
    const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement | Document, type: K | string, fn: (e: never) => void) => {
      target.addEventListener(type, fn as EventListener)
      this.off.push(() => target.removeEventListener(type, fn as EventListener))
    }
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || !this.active()) return
      if (!e.repeat) this.edges.add(e.code)
      this.held.add(e.code)
    })
    on(window, 'keyup', (e: KeyboardEvent) => this.held.delete(e.code))
    on(window, 'blur', () => this.held.clear())
    on(canvas, 'pointerdown', (e: PointerEvent) => {
      if (!this.active() || e.pointerType !== 'mouse') return
      if (!this.locked) {
        // The first click captures the mouse; it does not fire.
        canvas.requestPointerLock?.()?.catch?.(() => {})
        return
      }
      this.edges.add('Mouse' + e.button)
      this.held.add('Mouse' + e.button)
    })
    on(window, 'pointerup', (e: PointerEvent) => this.held.delete('Mouse' + e.button))
    on(canvas, 'contextmenu', (e: Event) => {
      if (this.active()) e.preventDefault()
    })
    on(window, 'pointermove', (e: PointerEvent) => {
      if (!this.active()) return
      // Without pointer lock, dragging still turns the view.
      if (this.locked || e.buttons) {
        this.dx += e.movementX
        this.dy += e.movementY
      }
    })
    const poll = setInterval(() => {
      if (!this.active()) return
      const down = this.triggerDown()
      if (down && !this.pulling) this.pulled = true
      this.pulling = down
    }, 8)
    this.off.push(() => clearInterval(poll))
    on(document, 'pointerlockchange', () => {
      const was = this.locked
      this.locked = document.pointerLockElement === canvas
      if (was && !this.locked && !this.releasing && this.active()) onUnlock()
      this.releasing = false
      if (!this.locked) for (const k of [...this.held]) if (k.startsWith('Mouse')) this.held.delete(k)
    })
  }

  // RT on any controller, the same way between frames and at each frame.
  private triggerDown() {
    return controllers().some((p) => p?.connected && p.mapping === 'standard' && !!p.buttons[button.rt]?.pressed)
  }

  // Lets go of the mouse when leaving the walk, without pausing.
  release() {
    if (!this.locked) return
    this.releasing = true
    document.exitPointerLock?.()
  }

  // Y acts on release when tapped, so holding it can mean something else.
  private yHeld = 0
  private yUsed = false
  private lastFrame = performance.now()
  private cycleTap(pad: Xbox) {
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000)
    this.lastFrame = now
    if (pad.down(button.y)) {
      this.yHeld += dt
      return false
    }
    const tap = this.yHeld > 0 && !this.yUsed
    this.yHeld = 0
    this.yUsed = false
    return tap
  }

  /** `tool`: the field-build tool has the controller's buttons (src/build), so they jump, crouch and swap nothing. */
  frame(pad: Xbox, tool = false): Intent {
    const k = this.held,
      e = this.edges
    const cycle = this.cycleTap(pad)
    // A Y that was the tool's is not a swap or a holster when it comes up after the tool is put away.
    if (tool && pad.down(button.y)) this.yUsed = true
    const key = (c: string) => Number(k.has(c))
    const usePad = pad.active
    let moveX = key('KeyD') - key('KeyA') + pad.moveX,
      moveY = key('KeyW') - key('KeyS') - pad.moveY
    const m = Math.hypot(moveX, moveY)
    if (m > 1) {
      moveX /= m
      moveY /= m
    }
    // CoD sprint: a stick click starts it and it lasts until the stick comes back or turns away.
    if (pad.pressed(button.leftStick)) this.sprintLatch = !this.sprintLatch
    if (moveY < 0.35) this.sprintLatch = false
    const sprint = this.sprintLatch || (k.has('ShiftLeft') && moveY > 0.35) || (k.has('ShiftRight') && moveY > 0.35)
    const select = e.has('Digit1') ? 'long' : e.has('Digit2') ? 'side' : e.has('Digit3') ? 'hands' : undefined
    const intent: Intent = {
      moveX,
      moveY,
      stickX: pad.rawLookX,
      stickY: pad.rawLookY,
      mouseX: this.dx,
      mouseY: this.dy,
      sprint,
      jump: (!tool && pad.pressed(button.lb)) || e.has('Space'),
      crouch: (!tool && pad.pressed(button.b)) || e.has('KeyC') || e.has('ControlLeft'),
      interact: pad.pressed(button.a) || e.has('KeyE') || e.has('KeyF'),
      interactHeld: pad.down(button.a) || k.has('KeyE') || k.has('KeyF'),
      useHeld: pad.down(button.x),
      cycle: cycle && !tool,
      holster: this.yHeld > 0.45 && !this.yUsed ? (this.yUsed = true) : false,
      select: select as Slot | undefined,
      aim: pad.down(button.lt) || k.has('Mouse2'),
      fire: pad.pressed(button.rt) || this.pulled || e.has('Mouse0'),
      fireHeld: pad.down(button.rt) || k.has('Mouse0'),
      reload: pad.pressed(button.x) || pad.pressed(button.rb) || e.has('KeyR'),
      drop: pad.pressed(button.down) || e.has('KeyQ'),
      pad: usePad,
    }
    this.dx = this.dy = 0
    this.pulled = false
    this.pulling = this.triggerDown()
    e.clear()
    return intent
  }

  // Edges seen while not walking are stale by the time the walk resumes.
  clear() {
    this.edges.clear()
    this.pulled = false
    this.dx = this.dy = 0
    this.sprintLatch = false
  }

  dispose() {
    this.release()
    for (const f of this.off) f()
  }
}
