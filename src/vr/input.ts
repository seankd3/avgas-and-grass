// Quest 3 Touch Plus controller bridge, per-hand 6DOF laser pointers, physical
// cockpit stick/throttle grab, neutral rearm on connect/reconnect, comfort
// snap-turning, and haptic actuator forwarding.
import * as T from 'three'
import { button } from '../gamepad'
import { clamp } from '../land'

export const VR_PAD_INDEX = 3
export const VR_PAD_SOURCE: unique symbol = Symbol('vr-pad')

export type Handedness = 'left' | 'right'

/** Which VR controller hand physically drives each synthesized standard-gamepad button. */
export function vrHandForPhysicalButton(btn: number): Handedness | null {
  switch (btn) {
    case button.x:
    case button.y:
    case button.lb:
    case button.lt:
    case button.leftStick:
      return 'left'
    case button.a:
    case button.b:
    case button.rb:
    case button.rt:
    case button.up:
    case button.down:
      return 'right'
    default:
      return null
  }
}

type XRButton = { readonly pressed: boolean; readonly touched?: boolean; readonly value: number }
type XRHaptic = { pulse?(value: number, duration: number): Promise<boolean> | void }
export type XRControllerGamepad = {
  readonly axes: readonly number[]
  readonly buttons: readonly XRButton[]
  readonly hapticActuators?: readonly XRHaptic[]
}

export type VRTriggerState = {
  readonly down: boolean
  readonly pressed: boolean
  readonly released: boolean
  readonly value: number
}

export type VRGrabState = {
  readonly stickActive: boolean
  readonly pitch: number
  readonly roll: number
  readonly throttleActive: boolean
  readonly throttleTarget: number
}

export type VRPointerRay = {
  readonly hand: Handedness
  readonly origin: T.Vector3
  readonly direction: T.Vector3
  readonly active: boolean
}

export type VRInputConfig = {
  readonly mode: 'home' | 'flight' | 'walk'
  readonly modal: boolean
  readonly cockpit: boolean
  readonly turnMode: 'Snap' | 'Smooth'
  readonly uiHover: boolean
  readonly cockpitHover?: boolean
  readonly suppressLeftTrigger?: boolean
  readonly suppressRightTrigger?: boolean
  readonly aircraftRoot: T.Object3D
  readonly currentThrottle: number
  readonly dt: number
}

type MutableButton = { pressed: boolean; touched: boolean; value: number }
type SyntheticPad = Pick<Gamepad, 'index' | 'connected' | 'mapping' | 'axes' | 'buttons'> & {
  readonly source: typeof VR_PAD_SOURCE
  vibrationActuator?: Pick<GamepadHapticActuator, 'playEffect'>
}

function deadzone(v: number, dz = 0.14) {
  const a = Math.abs(v)
  if (a <= dz) return 0
  return Math.sign(v) * ((a - dz) / (1 - dz))
}

function setButton(target: MutableButton, pressed = false, value = 0) {
  target.pressed = pressed
  target.touched = pressed || value > 0.05
  target.value = value > 0 ? value : pressed ? 1 : 0
}

function rawButtonMask(gp: XRControllerGamepad | undefined): number {
  if (!gp) return 0
  let mask = 0
  const n = Math.min(gp.buttons.length, 16)
  for (let i = 0; i < n; i++) {
    const b = gp.buttons[i]
    const threshold = i === 0 ? 0.04 : 0.15
    if (b?.pressed || (b?.value ?? 0) > threshold) mask |= 1 << i
  }
  return mask
}

function writeStandardPad(
  outButtons: MutableButton[],
  outAxes: number[],
  left: XRControllerGamepad | undefined,
  right: XRControllerGamepad | undefined,
  leftStaleMask: number,
  rightStaleMask: number,
  opts: {
    mode: 'home' | 'flight' | 'walk'
    modal: boolean
    cockpit: boolean
    suppressLeftTrigger: boolean
    suppressRightTrigger: boolean
    suppressLeftGrip: boolean
    suppressRightGrip: boolean
    suppressRightStickY: boolean
    smoothTurn: boolean
  },
) {
  const lb = left?.buttons
  const rb = right?.buttons
  const la = left?.axes
  const ra = right?.axes

  const lx = la ? (la.length >= 4 ? (la[2] ?? 0) : (la[0] ?? 0)) : 0
  const ly = la ? (la.length >= 4 ? (la[3] ?? 0) : (la[1] ?? 0)) : 0
  const rx = ra ? (ra.length >= 4 ? (ra[2] ?? 0) : (ra[0] ?? 0)) : 0
  const ry = ra ? (ra.length >= 4 ? (ra[3] ?? 0) : (ra[1] ?? 0)) : 0

  const lBtn = (i: number) => (leftStaleMask & (1 << i) ? undefined : lb?.[i])
  const rBtn = (i: number) => (rightStaleMask & (1 << i) ? undefined : rb?.[i])

  const lTrigVal = lBtn(0)?.value ?? 0
  const rTrigVal = rBtn(0)?.value ?? 0
  const lTrig = Boolean(lBtn(0)?.pressed || lTrigVal > 0.55)
  const rTrig = Boolean(rBtn(0)?.pressed || rTrigVal > 0.55)
  const lGrip = Boolean(lBtn(1)?.pressed || (lBtn(1)?.value ?? 0) > 0.65)
  const rGrip = Boolean(rBtn(1)?.pressed || (rBtn(1)?.value ?? 0) > 0.65)
  const lStickClick = Boolean(lBtn(3)?.pressed)
  const xBtn = Boolean(lBtn(4)?.pressed)
  const yBtn = Boolean(lBtn(5)?.pressed)
  const aBtn = Boolean(rBtn(4)?.pressed)
  const bBtn = Boolean(rBtn(5)?.pressed)

  const inMenu = opts.modal || opts.mode === 'home'
  const walking = !inMenu && opts.mode === 'walk'
  const flying = !inMenu && opts.mode === 'flight'

  const trimUp = flying && !opts.suppressRightStickY && ry > 0.45
  const trimDown = flying && !opts.suppressRightStickY && ry < -0.45

  for (let i = 0; i < 16; i++) setButton(outButtons[i], false, 0)

  setButton(outButtons[button.a], aBtn)
  setButton(outButtons[button.b], bBtn)
  setButton(outButtons[button.x], xBtn)
  setButton(outButtons[button.y], yBtn)

  setButton(outButtons[button.lb], (flying && !opts.suppressLeftGrip && lGrip) || (walking && lGrip))
  setButton(outButtons[button.rb], flying && !opts.suppressRightGrip && rGrip)

  const useLeftTrig = !inMenu && !opts.suppressLeftTrigger
  const useRightTrig = !inMenu && !opts.suppressRightTrigger
  setButton(outButtons[button.lt], useLeftTrig && lTrig, useLeftTrig ? lTrigVal : 0)
  setButton(outButtons[button.rt], useRightTrig && rTrig, useRightTrig ? rTrigVal : 0)

  setButton(outButtons[button.leftStick], lStickClick)
  setButton(outButtons[button.rightStick], false)

  setButton(outButtons[button.up], trimDown)
  setButton(outButtons[button.down], trimUp || (walking && rGrip))

  outAxes[0] = lx
  outAxes[1] = ly
  outAxes[2] = walking && opts.smoothTurn ? rx : 0
  outAxes[3] = 0
}

/**
 * Pure mapping from Quest 3 Touch Plus left/right XR gamepads into a standard
 * Xbox-layout Gamepad snapshot so menus, flight, on-foot, field-build and
 * settings all work seamlessly without duplicating binding logic.
 */
export function synthesizeStandardPad(
  left: XRControllerGamepad | undefined,
  right: XRControllerGamepad | undefined,
  opts: {
    mode: 'home' | 'flight' | 'walk'
    modal: boolean
    cockpit: boolean
    suppressTriggers?: boolean
    suppressLeftTrigger?: boolean
    suppressRightTrigger?: boolean
    suppressLeftGrip: boolean
    suppressRightGrip: boolean
    suppressRightStickY: boolean
    smoothTurn: boolean
  },
  haptic?: (strong: number, weak: number, duration: number) => void,
): SyntheticPad | null {
  if (!left && !right) return null
  const buttons: MutableButton[] = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }))
  const axes = [0, 0, 0, 0]
  writeStandardPad(buttons, axes, left, right, 0, 0, {
    ...opts,
    suppressLeftTrigger: Boolean(opts.suppressLeftTrigger ?? opts.suppressTriggers),
    suppressRightTrigger: Boolean(opts.suppressRightTrigger ?? opts.suppressTriggers),
  })
  return {
    index: VR_PAD_INDEX,
    source: VR_PAD_SOURCE,
    connected: true,
    mapping: 'standard',
    axes,
    buttons,
    vibrationActuator: haptic
      ? {
          playEffect: async (_type, params) => {
            haptic(params?.strongMagnitude ?? 0, params?.weakMagnitude ?? 0, params?.duration ?? 60)
            return 'complete' as GamepadHapticsResult
          },
        }
      : undefined,
  }
}

export function createVRInput(
  controllers: readonly [T.Object3D, T.Object3D],
  grips: readonly [T.Object3D, T.Object3D],
  rig: T.Group,
  callbacks: {
    readonly onPointerCancel?: () => void
    readonly onHandLost?: (hand: Handedness) => void
  } = {},
) {
  // Bind each Three.js controller/grip slot (0 or 1) strictly to the XRInputSource
  // identity that Three.js WebXRManager connects to that slot. Never index slots
  // by session.inputSources position, which shifts when a controller disconnects.
  const slotSources: [XRInputSource | null, XRInputSource | null] = [null, null]
  let leftSlot: 0 | 1 | -1 = -1
  let rightSlot: 0 | 1 | -1 = -1
  let leftSource: XRInputSource | null = null
  let rightSource: XRInputSource | null = null
  const slotObj = (slot: 0 | 1 | -1) => (slot === 0 ? controllers[0] : slot === 1 ? controllers[1] : undefined)
  const slotGripObj = (slot: 0 | 1 | -1) => (slot === 0 ? grips[0] : slot === 1 ? grips[1] : undefined)

  // Subtle 3D laser beam + brass tip dot for pointing at cockpit switches & VR menus.
  const beamGeo = new T.BufferGeometry().setFromPoints([
    new T.Vector3(0, 0, 0),
    new T.Vector3(0, 0, -1),
  ])
  const beamMat = new T.LineBasicMaterial({
    color: 0xe6c88a,
    transparent: true,
    opacity: 0.72,
    depthTest: false,
  })
  const beam = new T.Line(beamGeo, beamMat)
  beam.name = 'vr-pointer-beam'
  beam.renderOrder = 995
  beam.frustumCulled = false
  beam.visible = false

  const tipGeo = new T.SphereGeometry(0.008, 10, 8)
  const tipMat = new T.MeshBasicMaterial({
    color: 0xffe09e,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
  })
  const tip = new T.Mesh(tipGeo, tipMat)
  tip.name = 'vr-pointer-tip'
  tip.renderOrder = 996
  tip.visible = false

  // Minimal hand markers when in VR menus or grabbing cockpit levers.
  const markerGeo = new T.SphereGeometry(0.018, 10, 8)
  const leftMarker = new T.Mesh(
    markerGeo,
    new T.MeshBasicMaterial({ color: 0xdfd4bc, transparent: true, opacity: 0.45, depthWrite: false }),
  )
  const rightMarker = new T.Mesh(
    markerGeo,
    new T.MeshBasicMaterial({ color: 0xdfd4bc, transparent: true, opacity: 0.45, depthWrite: false }),
  )
  leftMarker.visible = false
  rightMarker.visible = false

  const visuals = new T.Group()
  visuals.name = 'vr-visuals'
  visuals.add(beam, tip, leftMarker, rightMarker)
  rig.add(visuals)

  const leftRayOrigin = new T.Vector3()
  const leftRayDir = new T.Vector3(0, 0, -1)
  const rightRayOrigin = new T.Vector3()
  const rightRayDir = new T.Vector3(0, 0, -1)
  const leftRayObj: VRPointerRay = { hand: 'left', origin: leftRayOrigin, direction: leftRayDir, active: false }
  const rightRayObj: VRPointerRay = { hand: 'right', origin: rightRayOrigin, direction: rightRayDir, active: false }
  const rayQuat = new T.Quaternion()
  const tmpA = new T.Vector3()
  const tmpB = new T.Vector3()
  const handLocal = new T.Vector3()
  const stickAnchor = new T.Vector3()
  const throttleAnchor = new T.Vector3()
  const activeSources = new Set<XRInputSource>()

  // Reusable synthetic Gamepad (zero per-frame allocations on the VR hot path).
  const padButtons: MutableButton[] = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }))
  const padAxes = [0, 0, 0, 0]
  const reusablePad: SyntheticPad = {
    index: VR_PAD_INDEX,
    source: VR_PAD_SOURCE,
    connected: true,
    mapping: 'standard',
    axes: padAxes,
    buttons: padButtons,
    vibrationActuator: {
      playEffect: async (_type, params) => {
        const strong = params?.strongMagnitude ?? 0
        const weak = params?.weakMagnitude ?? 0
        pulse('both', Math.max(strong, weak * 0.7), params?.duration ?? 60)
        return 'complete' as GamepadHapticsResult
      },
    },
  }

  let activeHand: Handedness = 'right'
  let leftPad: XRControllerGamepad | undefined
  let rightPad: XRControllerGamepad | undefined

  // Neutral-rearm masks per hand: any button already pressed when a controller
  // connects/reconnects or loses tracking is ignored until released to neutral.
  let leftStaleButtons = 0
  let rightStaleButtons = 0
  let leftTrackedPrev = false
  let rightTrackedPrev = false
  let sessionVisible = true

  // Per-hand physical gesture ownership from press until physical release to neutral:
  // a trigger consumed by UI/cockpit/tracking-loss never leaks into throttle, and a
  // grip squeezed for pad/remapped input never gets hijacked by the virtual stick/throttle.
  type TriggerOwner = 'none' | 'pointer' | 'throttle' | 'muted'
  type GripOwner = 'none' | 'grab' | 'pad' | 'muted'
  type StickClickOwner = 'none' | 'active' | 'muted'
  let leftTriggerOwner: TriggerOwner = 'none'
  let rightTriggerOwner: TriggerOwner = 'none'
  let leftGripOwner: GripOwner = 'none'
  let rightGripOwner: GripOwner = 'none'
  let rightStickOwner: StickClickOwner = 'none'

  let prevRightTrig = false
  let prevLeftTrig = false
  let rightStickHeldSec = 0
  let rightStickRecentered = false
  let snapArmed = true

  const stickGrabOrigin = new T.Vector3()
  let throttleGrabOriginZ = 0
  let throttleGrabStart = 0

  let recenterRequested = false
  let pauseRequested = false
  let snapTurnDelta = 0
  let analogRudder = 0

  const leftTrigger = { down: false, pressed: false, released: false, value: 0 }
  const rightTrigger = { down: false, pressed: false, released: false, value: 0 }

  const grab = {
    stickActive: false,
    pitch: 0,
    roll: 0,
    throttleActive: false,
    throttleTarget: 0,
  }

  function pulse(hand: Handedness | 'both', strength: number, durationMs = 45) {
    const intensity = clamp(strength, 0, 1)
    if (intensity < 0.02) return
    const fire = (gp: XRControllerGamepad | undefined) => {
      const act = gp?.hapticActuators?.[0]
      if (!act?.pulse) return
      try {
        void act.pulse(intensity, durationMs)
      } catch {
        // Ignore unsupported haptic failures.
      }
    }
    if (hand === 'left' || hand === 'both') fire(leftPad)
    if (hand === 'right' || hand === 'both') fire(rightPad)
  }

  function armRearmForSource(hand: Handedness, src: XRInputSource) {
    const gp = src.gamepad as unknown as XRControllerGamepad | undefined
    const mask = rawButtonMask(gp)
    if (hand === 'left') {
      leftSource = src
      leftStaleButtons = mask
      leftTriggerOwner = (mask & 1) !== 0 ? 'muted' : 'none'
      leftGripOwner = (mask & (1 << 1)) !== 0 ? 'muted' : 'none'
      prevLeftTrig = false
      leftTrigger.down = leftTrigger.pressed = leftTrigger.released = false
      leftTrigger.value = 0
    } else {
      rightSource = src
      rightStaleButtons = mask
      rightTriggerOwner = (mask & 1) !== 0 ? 'muted' : 'none'
      rightGripOwner = (mask & (1 << 1)) !== 0 ? 'muted' : 'none'
      rightStickOwner = (mask & (1 << 3)) !== 0 ? 'muted' : 'none'
      prevRightTrig = false
      rightTrigger.down = rightTrigger.pressed = rightTrigger.released = false
      rightTrigger.value = 0
      rightStickHeldSec = 0
      rightStickRecentered = false
    }
  }

  function clearHandState(hand: Handedness) {
    if (hand === 'left') {
      leftPad = undefined
      leftSource = null
      leftStaleButtons = 0
      leftTriggerOwner = 'none'
      leftGripOwner = 'none'
      leftTrackedPrev = false
      prevLeftTrig = false
      leftTrigger.down = leftTrigger.pressed = leftTrigger.released = false
      leftTrigger.value = 0
      grab.throttleActive = false
      grab.throttleTarget = 0
    } else {
      rightPad = undefined
      rightSource = null
      rightStaleButtons = 0
      rightTriggerOwner = 'none'
      rightGripOwner = 'none'
      rightStickOwner = 'none'
      rightTrackedPrev = false
      prevRightTrig = false
      rightTrigger.down = rightTrigger.pressed = rightTrigger.released = false
      rightTrigger.value = 0
      rightStickHeldSec = 0
      rightStickRecentered = false
      snapArmed = true
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    }
    callbacks.onHandLost?.(hand)
    if (activeHand === hand) callbacks.onPointerCancel?.()
  }

  function handleSlotConnected(slot: 0 | 1, event: { data?: XRInputSource }) {
    const src = event.data ?? null
    const other: 0 | 1 = slot === 0 ? 1 : 0
    if (src && slotSources[other] === src) slotSources[other] = null
    slotSources[slot] = src
    if (src?.handedness === 'left' || src?.handedness === 'right') {
      armRearmForSource(src.handedness, src)
    }
  }

  function handleSlotDisconnected(slot: 0 | 1, event: { data?: XRInputSource }) {
    const prev = slotSources[slot] ?? event.data ?? null
    slotSources[slot] = null
    if (prev?.handedness === 'left' || prev?.handedness === 'right') {
      clearHandState(prev.handedness)
    } else {
      callbacks.onPointerCancel?.()
    }
  }

  const slotListeners: {
    readonly obj: T.Object3D
    readonly onConnect: (e: { data?: XRInputSource }) => void
    readonly onDisconnect: (e: { data?: XRInputSource }) => void
  }[] = ([0, 1] as const).map((slot) => {
    const obj = controllers[slot]
    const onConnect = (e: { data?: XRInputSource }) => handleSlotConnected(slot, e)
    const onDisconnect = (e: { data?: XRInputSource }) => handleSlotDisconnected(slot, e)
    obj.addEventListener('connected' as never, onConnect as never)
    obj.addEventListener('disconnected' as never, onDisconnect as never)
    return { obj, onConnect, onDisconnect }
  })

  function syncSources(session: XRSession | null) {
    sessionVisible = session?.visibilityState !== 'visible-blurred'
    const hadLeft = Boolean(leftPad)
    const hadRight = Boolean(rightPad)
    leftPad = undefined
    rightPad = undefined
    leftSlot = -1
    rightSlot = -1
    if (!session) {
      if (hadLeft) clearHandState('left')
      if (hadRight) clearHandState('right')
      return
    }
    activeSources.clear()
    const sources = session.inputSources
    for (let i = 0; i < sources.length; i++) activeSources.add(sources[i])

    // Drop any slot binding whose source is no longer in session.inputSources.
    for (const s of [0, 1] as const) {
      const bound = slotSources[s]
      if (bound && !activeSources.has(bound)) {
        slotSources[s] = null
        if (bound.handedness === 'left' || bound.handedness === 'right') {
          clearHandState(bound.handedness)
        }
      }
    }

    // Bind hands strictly from connected Three.js controller slots.
    for (const s of [0, 1] as const) {
      const bound = slotSources[s]
      if (!bound?.gamepad) continue
      if (bound.handedness === 'left') {
        if (leftSource !== bound) armRearmForSource('left', bound)
        leftSlot = s
        leftPad = bound.gamepad as unknown as XRControllerGamepad
      } else if (bound.handedness === 'right') {
        if (rightSource !== bound) armRearmForSource('right', bound)
        rightSlot = s
        rightPad = bound.gamepad as unknown as XRControllerGamepad
      }
    }

    // Fallback only if a test/runtime populated session.inputSources without firing
    // Three.js 'connected' events: assign each unbound source to a free slot.
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i]
      if (!src.gamepad) continue
      if (slotSources[0] === src || slotSources[1] === src) continue
      const freeSlot: 0 | 1 | -1 = slotSources[0] === null ? 0 : slotSources[1] === null ? 1 : -1
      if (freeSlot === -1) break
      slotSources[freeSlot] = src
      if (src.handedness === 'left' && leftSlot === -1) {
        armRearmForSource('left', src)
        leftSlot = freeSlot
        leftPad = src.gamepad as unknown as XRControllerGamepad
      } else if (src.handedness === 'right' && rightSlot === -1) {
        armRearmForSource('right', src)
        rightSlot = freeSlot
        rightPad = src.gamepad as unknown as XRControllerGamepad
      }
    }

    if (hadLeft && !leftPad) clearHandState('left')
    if (hadRight && !rightPad) clearHandState('right')
  }

  function readHandRay(hand: Handedness): VRPointerRay {
    const isRight = hand === 'right'
    const slot = isRight ? rightSlot : leftSlot
    const pad = isRight ? rightPad : leftPad
    const out = (isRight ? rightRayObj : leftRayObj) as {
      hand: Handedness
      origin: T.Vector3
      direction: T.Vector3
      active: boolean
    }
    const srcObj = slotObj(slot)
    out.active = Boolean(sessionVisible && srcObj && srcObj.visible && pad)
    if (srcObj && out.active) {
      srcObj.updateWorldMatrix(true, false)
      srcObj.getWorldPosition(out.origin)
      srcObj.getWorldQuaternion(rayQuat)
      out.direction.set(0, 0, -1).applyQuaternion(rayQuat).normalize()
    }
    return out
  }

  function readPointerRay(): VRPointerRay {
    return readHandRay(activeHand)
  }

  function setActiveHand(hand: Handedness) {
    activeHand = hand
  }

  function updateGripGestures(cfg: VRInputConfig, leftTracked: boolean, rightTracked: boolean) {
    const inMenu = cfg.modal || cfg.mode === 'home'
    const cockpitFlight = cfg.cockpit && cfg.mode === 'flight' && !cfg.modal

    // Right grip (buttons[1]): binds on squeeze to either physical stick grab ('grab')
    // or synthetic RB ('pad') until released to neutral. Never hijacks a 'pad' squeeze
    // into a stick grab or fakes a release when gripSpace alone loses pose.
    const rBtn = rightPad?.buttons[1]
    const rRawVal = rBtn?.value ?? 0
    const rRawActive = Boolean(rBtn?.pressed || rRawVal > 0.15)
    const rSqueezed = Boolean(rBtn?.pressed || rRawVal > 0.65)
    const stick = cockpitFlight ? cfg.aircraftRoot.getObjectByName('Stick') : null
    const rGripObj = slotGripObj(rightSlot)
    const rGripVisible = Boolean(rightTracked && rGripObj?.visible)
    if (!rightPad || !rRawActive) {
      rightGripOwner = 'none'
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    } else if ((rightStaleButtons & (1 << 1)) !== 0 || !rightTracked) {
      rightGripOwner = 'muted'
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    } else if (rightGripOwner === 'muted') {
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    } else if (rightGripOwner === 'none') {
      if (inMenu) {
        rightGripOwner = 'muted'
        grab.stickActive = false
        grab.pitch = 0
        grab.roll = 0
      } else if (rSqueezed) {
        let nearStick = false
        if (stick && rGripVisible && rGripObj) {
          rGripObj.updateWorldMatrix(true, false)
          rGripObj.getWorldPosition(tmpA)
          cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpA))
          stickAnchor.set(0, 0.58, 0).applyQuaternion(stick.quaternion).add(stick.position)
          nearStick = handLocal.distanceTo(stickAnchor) < 0.22
        }
        if (nearStick) {
          rightGripOwner = 'grab'
          stickGrabOrigin.copy(handLocal)
          pulse('right', 0.45, 30)
          grab.stickActive = true
          grab.pitch = 0
          grab.roll = 0
        } else {
          rightGripOwner = 'pad'
          grab.stickActive = false
          grab.pitch = 0
          grab.roll = 0
        }
      }
    } else if (rightGripOwner === 'grab') {
      if (stick && rGripVisible && rGripObj && rSqueezed) {
        rGripObj.updateWorldMatrix(true, false)
        rGripObj.getWorldPosition(tmpA)
        cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpA))
        const dx = handLocal.x - stickGrabOrigin.x
        const dz = handLocal.z - stickGrabOrigin.z
        grab.stickActive = true
        grab.roll = clamp(dx / 0.14, -1, 1)
        grab.pitch = clamp(dz / 0.14, -1, 1)
      } else {
        rightGripOwner = 'muted'
        grab.stickActive = false
        grab.pitch = 0
        grab.roll = 0
      }
    } else {
      // rightGripOwner === 'pad': keep RB stable until released (or menu opens).
      if (inMenu) rightGripOwner = 'muted'
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    }

    // Left grip (buttons[1]): binds on squeeze to either physical throttle grab ('grab')
    // or synthetic LB ('pad') until released to neutral.
    const lBtn = leftPad?.buttons[1]
    const lRawVal = lBtn?.value ?? 0
    const lRawActive = Boolean(lBtn?.pressed || lRawVal > 0.15)
    const lSqueezed = Boolean(lBtn?.pressed || lRawVal > 0.65)
    const throttle = cockpitFlight ? cfg.aircraftRoot.getObjectByName('Throttle') : null
    const lGripObj = slotGripObj(leftSlot)
    const lGripVisible = Boolean(leftTracked && lGripObj?.visible)
    if (!leftPad || !lRawActive) {
      leftGripOwner = 'none'
      grab.throttleActive = false
      grab.throttleTarget = 0
    } else if ((leftStaleButtons & (1 << 1)) !== 0 || !leftTracked) {
      leftGripOwner = 'muted'
      grab.throttleActive = false
      grab.throttleTarget = 0
    } else if (leftGripOwner === 'muted') {
      grab.throttleActive = false
      grab.throttleTarget = 0
    } else if (leftGripOwner === 'none') {
      if (inMenu) {
        leftGripOwner = 'muted'
        grab.throttleActive = false
        grab.throttleTarget = 0
      } else if (lSqueezed) {
        let nearThrottle = false
        if (throttle && lGripVisible && lGripObj) {
          lGripObj.updateWorldMatrix(true, false)
          lGripObj.getWorldPosition(tmpB)
          cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpB))
          throttleAnchor.set(0.06, 0.14, 0).add(throttle.position)
          nearThrottle = handLocal.distanceTo(throttleAnchor) < 0.22
        }
        if (nearThrottle) {
          leftGripOwner = 'grab'
          throttleGrabOriginZ = handLocal.z
          throttleGrabStart = cfg.currentThrottle
          pulse('left', 0.45, 30)
          grab.throttleActive = true
          grab.throttleTarget = cfg.currentThrottle
        } else {
          leftGripOwner = 'pad'
          grab.throttleActive = false
          grab.throttleTarget = 0
        }
      }
    } else if (leftGripOwner === 'grab') {
      if (throttle && lGripVisible && lGripObj && lSqueezed) {
        lGripObj.updateWorldMatrix(true, false)
        lGripObj.getWorldPosition(tmpB)
        cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpB))
        const delta = (throttleGrabOriginZ - handLocal.z) / 0.16
        grab.throttleActive = true
        grab.throttleTarget = clamp(throttleGrabStart + delta, 0, 1)
      } else {
        leftGripOwner = 'muted'
        grab.throttleActive = false
        grab.throttleTarget = 0
      }
    } else {
      if (inMenu) leftGripOwner = 'muted'
      grab.throttleActive = false
      grab.throttleTarget = 0
    }
  }

  function stepTriggerGesture(
    gp: XRControllerGamepad | undefined,
    tracked: boolean,
    staleBit: boolean,
    inMenu: boolean,
    suppressToPointer: boolean,
    owner: TriggerOwner,
    prevDown: boolean,
    out: { down: boolean; pressed: boolean; released: boolean; value: number },
  ): { owner: TriggerOwner; down: boolean } {
    if (!gp) {
      out.down = out.pressed = out.released = false
      out.value = 0
      return { owner: 'none', down: false }
    }
    const btn = gp.buttons[0]
    const rawVal = btn?.value ?? 0
    // Match Xbox's 0.04 trigger deadzone so no analog trigger pull can slip past ownership.
    const rawActive = Boolean(btn?.pressed || rawVal > 0.04)
    if (!rawActive) {
      out.down = false
      out.pressed = false
      out.released = owner === 'pointer' && prevDown
      out.value = 0
      return { owner: 'none', down: false }
    }
    if (staleBit || !tracked) {
      out.down = out.pressed = out.released = false
      out.value = 0
      return { owner: 'muted', down: false }
    }
    if (owner === 'muted') {
      out.down = out.pressed = out.released = false
      out.value = 0
      return { owner: 'muted', down: false }
    }
    let nextOwner: TriggerOwner = owner
    if (nextOwner === 'none') {
      nextOwner = inMenu || suppressToPointer ? 'pointer' : 'throttle'
    } else if (nextOwner === 'throttle' && inMenu) {
      // Entering a menu while squeezing throttle mutes that squeeze until neutral.
      nextOwner = 'muted'
    }
    if (nextOwner === 'pointer') {
      const down = Boolean(btn?.pressed || rawVal > 0.55)
      out.down = down
      out.pressed = down && !prevDown
      out.released = !down && prevDown
      out.value = rawVal
      return { owner: 'pointer', down }
    }
    out.down = out.pressed = out.released = false
    out.value = 0
    return { owner: nextOwner, down: false }
  }

  function update(session: XRSession | null, cfg: VRInputConfig): SyntheticPad | null {
    syncSources(session)
    recenterRequested = false
    pauseRequested = false
    snapTurnDelta = 0
    analogRudder = 0

    // Release any stale-on-connect button bit once the physical button returns to neutral.
    leftStaleButtons &= rawButtonMask(leftPad)
    rightStaleButtons &= rawButtonMask(rightPad)

    // Three.js WebXRController sets targetRay.visible = false whenever getPose() returns null
    // or visibilityState is 'visible-blurred'. Cancel active holds BEFORE masking so lost
    // tracking never triggers a synthetic release tap or leaks consumed triggers into throttle.
    const leftTracked = Boolean(sessionVisible && leftPad && slotObj(leftSlot)?.visible)
    const rightTracked = Boolean(sessionVisible && rightPad && slotObj(rightSlot)?.visible)
    if (leftTrackedPrev && !leftTracked) callbacks.onHandLost?.('left')
    if (rightTrackedPrev && !rightTracked) callbacks.onHandLost?.('right')
    if (leftPad && !leftTracked) leftStaleButtons |= rawButtonMask(leftPad)
    if (rightPad && !rightTracked) rightStaleButtons |= rawButtonMask(rightPad)
    leftTrackedPrev = leftTracked
    rightTrackedPrev = rightTracked

    const inMenu = cfg.modal || cfg.mode === 'home'
    const suppressLeftPointer = Boolean(
      cfg.uiHover || cfg.suppressLeftTrigger || (cfg.cockpitHover && activeHand === 'left'),
    )
    const suppressRightPointer = Boolean(
      cfg.uiHover || cfg.suppressRightTrigger || (cfg.cockpitHover && activeHand === 'right'),
    )

    // Independent per-hand triggers bound to one gesture owner until physical release.
    const lRes = stepTriggerGesture(
      leftPad,
      leftTracked,
      (leftStaleButtons & 1) !== 0,
      inMenu,
      suppressLeftPointer,
      leftTriggerOwner,
      prevLeftTrig,
      leftTrigger,
    )
    leftTriggerOwner = lRes.owner
    prevLeftTrig = lRes.down

    const rRes = stepTriggerGesture(
      rightPad,
      rightTracked,
      (rightStaleButtons & 1) !== 0,
      inMenu,
      suppressRightPointer,
      rightTriggerOwner,
      prevRightTrig,
      rightTrigger,
    )
    rightTriggerOwner = rRes.owner
    prevRightTrig = rRes.down

    // Keep activeHand pointed at whichever tracked hand is in use (or the only tracked hand).
    if (inMenu) {
      if (rightTrigger.pressed && rightTracked) activeHand = 'right'
      else if (leftTrigger.pressed && leftTracked) activeHand = 'left'
      else if (activeHand === 'right' && !rightTracked && leftTracked) activeHand = 'left'
      else if (activeHand === 'left' && !leftTracked && rightTracked) activeHand = 'right'
    } else if (activeHand === 'right' && !rightTracked && leftTracked) {
      activeHand = 'left'
    } else if (activeHand === 'left' && !leftTracked && rightTracked) {
      activeHand = 'right'
    }

    // Right thumbstick click: short tap pauses on physical release, hold >= 0.42s recenters.
    // Tracking loss, visibility blur, or source replacement cancels any pending gesture
    // without reinterpreting it as a tap or recenter, and stays muted until physical release.
    const rStickRaw = Boolean(rightPad?.buttons[3]?.pressed)
    const rStickStale = (rightStaleButtons & (1 << 3)) !== 0
    if (!rightPad || !rStickRaw) {
      if (
        rightPad &&
        rightTracked &&
        rightStickOwner === 'active' &&
        rightStickHeldSec > 0 &&
        !rightStickRecentered &&
        rightStickHeldSec < 0.38
      ) {
        pauseRequested = true
        pulse('right', 0.25, 25)
      }
      rightStickOwner = 'none'
      rightStickHeldSec = 0
      rightStickRecentered = false
    } else if (!rightTracked || rStickStale || rightStickOwner === 'muted') {
      rightStickOwner = 'muted'
      rightStickHeldSec = 0
      rightStickRecentered = false
    } else {
      rightStickOwner = 'active'
      rightStickHeldSec += cfg.dt
      if (rightStickHeldSec >= 0.42 && !rightStickRecentered) {
        rightStickRecentered = true
        recenterRequested = true
        pulse('both', 0.55, 45)
      }
    }

    // Comfort snap-turn on foot (30 deg per flick) or analog rudder in flight.
    const ra = rightPad?.axes
    const rx = ra ? (ra.length >= 4 ? (ra[2] ?? 0) : (ra[0] ?? 0)) : 0
    if (cfg.mode === 'walk' && !cfg.modal && cfg.turnMode === 'Snap') {
      if (Math.abs(rx) > 0.65) {
        if (snapArmed) {
          snapTurnDelta = Math.sign(rx) * (Math.PI / 6)
          snapArmed = false
          pulse('right', 0.16, 18)
        }
      } else if (Math.abs(rx) < 0.28) {
        snapArmed = true
      }
    } else {
      snapArmed = true
    }

    if (cfg.mode === 'flight' && !cfg.modal) {
      analogRudder = deadzone(rx, 0.18)
    }

    updateGripGestures(cfg, leftTracked, rightTracked)

    if (!leftPad && !rightPad) return null
    writeStandardPad(padButtons, padAxes, leftPad, rightPad, leftStaleButtons, rightStaleButtons, {
      mode: cfg.mode,
      modal: cfg.modal,
      cockpit: cfg.cockpit,
      suppressLeftTrigger: leftTriggerOwner !== 'throttle',
      suppressRightTrigger: rightTriggerOwner !== 'throttle',
      suppressLeftGrip: leftGripOwner !== 'pad',
      suppressRightGrip: rightGripOwner !== 'pad',
      suppressRightStickY: cfg.uiHover,
      smoothTurn: cfg.turnMode === 'Smooth',
    })
    return reusablePad
  }

  /** Position the subtle laser beam and hand markers in rig-local space. */
  function poseVisuals(opts: {
    showBeam: boolean
    beamLength: number
    showMarkers: boolean
    layer: number
    hand?: Handedness
  }) {
    beam.layers.set(opts.layer)
    tip.layers.set(opts.layer)
    leftMarker.layers.set(opts.layer)
    rightMarker.layers.set(opts.layer)

    const beamHand = opts.hand ?? activeHand
    const src = slotObj(beamHand === 'right' ? rightSlot : leftSlot)
    beam.visible = opts.showBeam && Boolean(src && src.visible && (beamHand === 'right' ? rightPad : leftPad))
    tip.visible = beam.visible
    if (beam.visible && src) {
      const len = clamp(opts.beamLength, 0.08, 4.0)
      beam.position.copy(src.position)
      beam.quaternion.copy(src.quaternion)
      beam.scale.set(1, 1, len)
      tip.position.set(0, 0, -len).applyQuaternion(src.quaternion).add(src.position)
    }

    const lGrip = slotGripObj(leftSlot)
    const rGrip = slotGripObj(rightSlot)
    leftMarker.visible = opts.showMarkers && Boolean(leftPad && lGrip && lGrip.visible)
    rightMarker.visible = opts.showMarkers && Boolean(rightPad && rGrip && rGrip.visible)
    if (leftMarker.visible && lGrip) leftMarker.position.copy(lGrip.position)
    if (rightMarker.visible && rGrip) rightMarker.position.copy(rGrip.position)
  }

  function hideVisuals() {
    beam.visible = tip.visible = leftMarker.visible = rightMarker.visible = false
  }

  /** Clear VR-owned controller, grab, trigger, and stick-hold state across session boundaries. */
  function reset(clearSlots = true) {
    if (clearSlots) {
      slotSources[0] = null
      slotSources[1] = null
      leftSlot = -1
      rightSlot = -1
      leftSource = null
      rightSource = null
      leftStaleButtons = 0
      rightStaleButtons = 0
      leftTriggerOwner = 'none'
      rightTriggerOwner = 'none'
      leftGripOwner = 'none'
      rightGripOwner = 'none'
      rightStickOwner = 'none'
    } else {
      // Preserve and re-sample neutral-rearm masks for controllers that connected
      // during renderer.xr.setSession() before sessionstart / onStart ran.
      let sawLeft = false
      let sawRight = false
      for (const s of [0, 1] as const) {
        const src = slotSources[s]
        if (src?.handedness === 'left') {
          sawLeft = true
          const mask = rawButtonMask(src.gamepad as unknown as XRControllerGamepad | undefined)
          leftStaleButtons |= mask
          leftTriggerOwner = (leftStaleButtons & 1) !== 0 ? 'muted' : 'none'
          leftGripOwner = (leftStaleButtons & (1 << 1)) !== 0 ? 'muted' : 'none'
        } else if (src?.handedness === 'right') {
          sawRight = true
          const mask = rawButtonMask(src.gamepad as unknown as XRControllerGamepad | undefined)
          rightStaleButtons |= mask
          rightTriggerOwner = (rightStaleButtons & 1) !== 0 ? 'muted' : 'none'
          rightGripOwner = (rightStaleButtons & (1 << 1)) !== 0 ? 'muted' : 'none'
          rightStickOwner = (rightStaleButtons & (1 << 3)) !== 0 ? 'muted' : 'none'
        }
      }
      if (!sawLeft) {
        leftStaleButtons = 0
        leftTriggerOwner = 'none'
        leftGripOwner = 'none'
      }
      if (!sawRight) {
        rightStaleButtons = 0
        rightTriggerOwner = 'none'
        rightGripOwner = 'none'
        rightStickOwner = 'none'
      }
    }
    leftPad = undefined
    rightPad = undefined
    leftTrackedPrev = false
    rightTrackedPrev = false
    sessionVisible = true
    activeHand = 'right'
    prevRightTrig = false
    prevLeftTrig = false
    leftTrigger.down = leftTrigger.pressed = leftTrigger.released = false
    leftTrigger.value = 0
    rightTrigger.down = rightTrigger.pressed = rightTrigger.released = false
    rightTrigger.value = 0
    rightStickHeldSec = 0
    rightStickRecentered = false
    snapArmed = true
    grab.stickActive = false
    grab.pitch = 0
    grab.roll = 0
    grab.throttleActive = false
    grab.throttleTarget = 0
    recenterRequested = false
    pauseRequested = false
    snapTurnDelta = 0
    analogRudder = 0
    hideVisuals()
  }

  function dispose() {
    reset(true)
    for (const { obj, onConnect, onDisconnect } of slotListeners) {
      obj.removeEventListener('connected' as never, onConnect as never)
      obj.removeEventListener('disconnected' as never, onDisconnect as never)
    }
    visuals.removeFromParent()
    beamGeo.dispose()
    beamMat.dispose()
    tipGeo.dispose()
    tipMat.dispose()
    markerGeo.dispose()
    ;(leftMarker.material as T.Material).dispose()
    ;(rightMarker.material as T.Material).dispose()
  }

  return {
    padSource: VR_PAD_SOURCE,
    handForButton: vrHandForPhysicalButton,
    syncSources,
    update,
    readHandRay,
    readPointerRay,
    setActiveHand,
    poseVisuals,
    hideVisuals,
    reset,
    pulse,
    dispose,
    get grab(): Readonly<VRGrabState> {
      return grab
    },
    get recenterRequested() {
      return recenterRequested
    },
    get pauseRequested() {
      return pauseRequested
    },
    get snapTurnDelta() {
      return snapTurnDelta
    },
    get analogRudder() {
      return analogRudder
    },
    get leftTrigger(): Readonly<VRTriggerState> {
      return leftTrigger
    },
    get rightTrigger(): Readonly<VRTriggerState> {
      return rightTrigger
    },
    get triggerDown() {
      return activeHand === 'right' ? rightTrigger.down : leftTrigger.down
    },
    get triggerPressed() {
      return activeHand === 'right' ? rightTrigger.pressed : leftTrigger.pressed
    },
    get triggerReleased() {
      return activeHand === 'right' ? rightTrigger.released : leftTrigger.released
    },
    get activeHand() {
      return activeHand
    },
  }
}
