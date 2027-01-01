// Quest 3 Touch Plus controller bridge, 6DOF laser pointer, physical cockpit
// stick/throttle grab, comfort snap-turning, and haptic actuator forwarding.
import * as T from 'three'
import { button } from '../gamepad'
import { clamp } from '../land'

export type Handedness = 'left' | 'right'

type XRButton = { readonly pressed: boolean; readonly touched?: boolean; readonly value: number }
type XRHaptic = { pulse?(value: number, duration: number): Promise<boolean> | void }
export type XRControllerGamepad = {
  readonly axes: readonly number[]
  readonly buttons: readonly XRButton[]
  readonly hapticActuators?: readonly XRHaptic[]
}
export type XRInputSnapshot = {
  readonly handedness: Handedness
  readonly gamepad: XRControllerGamepad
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
  readonly cockpitHover: boolean
  readonly aircraftRoot: T.Object3D
  readonly currentThrottle: number
  readonly dt: number
}

type SyntheticPad = Pick<Gamepad, 'index' | 'connected' | 'mapping' | 'axes' | 'buttons'> & {
  vibrationActuator?: Pick<GamepadHapticActuator, 'playEffect'>
}

function deadzone(v: number, dz = 0.14) {
  const a = Math.abs(v)
  if (a <= dz) return 0
  return Math.sign(v) * ((a - dz) / (1 - dz))
}

function makeButton(pressed = false, value = 0): GamepadButton {
  return { pressed, touched: pressed || value > 0.05, value: value > 0 ? value : pressed ? 1 : 0 }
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
    suppressTriggers: boolean
    suppressLeftGrip: boolean
    suppressRightGrip: boolean
    suppressRightStickY: boolean
    smoothTurn: boolean
  },
  haptic?: (strong: number, weak: number, duration: number) => void,
): SyntheticPad | null {
  if (!left && !right) return null
  const lb = left?.buttons ?? []
  const rb = right?.buttons ?? []
  const la = left?.axes ?? []
  const ra = right?.axes ?? []

  // Quest Touch Plus uses axes[2], axes[3] for the thumbstick (0,1 are touchpad).
  const lx = la.length >= 4 ? (la[2] ?? 0) : (la[0] ?? 0)
  const ly = la.length >= 4 ? (la[3] ?? 0) : (la[1] ?? 0)
  const rx = ra.length >= 4 ? (ra[2] ?? 0) : (ra[0] ?? 0)
  const ry = ra.length >= 4 ? (ra[3] ?? 0) : (ra[1] ?? 0)

  const lTrigVal = lb[0]?.value ?? 0
  const rTrigVal = rb[0]?.value ?? 0
  const lTrig = Boolean(lb[0]?.pressed || lTrigVal > 0.55)
  const rTrig = Boolean(rb[0]?.pressed || rTrigVal > 0.55)
  const lGrip = Boolean(lb[1]?.pressed || (lb[1]?.value ?? 0) > 0.65)
  const rGrip = Boolean(rb[1]?.pressed || (rb[1]?.value ?? 0) > 0.65)
  const lStickClick = Boolean(lb[3]?.pressed)
  const xBtn = Boolean(lb[4]?.pressed)
  const yBtn = Boolean(lb[5]?.pressed)
  const aBtn = Boolean(rb[4]?.pressed)
  const bBtn = Boolean(rb[5]?.pressed)

  const inMenu = opts.modal || opts.mode === 'home'
  const walking = !inMenu && opts.mode === 'walk'
  const flying = !inMenu && opts.mode === 'flight'

  // Right stick Y acts as trim in flight (mapped to D-pad up/down) and menu scroll.
  const trimUp = flying && !opts.suppressRightStickY && ry > 0.45
  const trimDown = flying && !opts.suppressRightStickY && ry < -0.45

  const buttons: GamepadButton[] = new Array(16)
  for (let i = 0; i < 16; i++) buttons[i] = makeButton(false, 0)

  buttons[button.a] = makeButton(aBtn)
  buttons[button.b] = makeButton(bBtn)
  buttons[button.x] = makeButton(xBtn)
  buttons[button.y] = makeButton(yBtn)

  // Bumpers: Left/Right grip act as rudder in flight (when not grabbing stick/throttle),
  // and Left grip acts as Jump on foot.
  buttons[button.lb] = makeButton((flying && !opts.suppressLeftGrip && lGrip) || (walking && lGrip))
  buttons[button.rb] = makeButton(flying && !opts.suppressRightGrip && rGrip)

  // Triggers: LT/RT throttle in flight (unless pointing at a switch/menu) or aim/fire on foot.
  const useTriggers = !inMenu && !opts.suppressTriggers
  buttons[button.lt] = makeButton(useTriggers && lTrig, useTriggers ? lTrigVal : 0)
  buttons[button.rt] = makeButton(useTriggers && rTrig, useTriggers ? rTrigVal : 0)

  buttons[button.leftStick] = makeButton(lStickClick)
  // Right stick click is owned by VR pause (short tap) / recenter (hold), not binoculars.
  buttons[button.rightStick] = makeButton(false)

  // D-pad mapping:
  // - Flight: right stick Y trims nose up (down) / nose down (up).
  // - Walk: right grip drops held item (d-pad down).
  // - Menu: either thumbstick navigates; triggers do not hijack menu buttons.
  buttons[button.up] = makeButton(trimDown)
  buttons[button.down] = makeButton(trimUp || (walking && rGrip))

  const axes = [
    lx,
    ly,
    walking && opts.smoothTurn ? rx : 0,
    0,
  ]

  return {
    index: 3, // High slot unlikely to collide with a Bluetooth Xbox pad at index 0.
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
  callbacks: { readonly onPointerCancel?: () => void } = {},
) {
  // Bind each Three.js controller/grip slot (0 or 1) strictly to the XRInputSource
  // identity that Three.js WebXRManager connects to that slot. Never index slots
  // by session.inputSources position, which shifts when a controller disconnects.
  const slotSources: [XRInputSource | null, XRInputSource | null] = [null, null]
  let leftSlot: 0 | 1 | -1 = -1
  let rightSlot: 0 | 1 | -1 = -1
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

  const rayOrigin = new T.Vector3()
  const rayDir = new T.Vector3()
  const rayQuat = new T.Quaternion()
  const tmpA = new T.Vector3()
  const tmpB = new T.Vector3()
  const handLocal = new T.Vector3()
  const stickAnchor = new T.Vector3()
  const throttleAnchor = new T.Vector3()

  let activeHand: Handedness = 'right'
  let leftPad: XRControllerGamepad | undefined
  let rightPad: XRControllerGamepad | undefined

  let prevRightTrig = false
  let prevLeftTrig = false
  let rightStickHeldSec = 0
  let rightStickRecentered = false
  let snapArmed = true

  let grabbingStick = false
  let grabbingThrottle = false
  const stickGrabOrigin = new T.Vector3()
  let throttleGrabOriginZ = 0
  let throttleGrabStart = 0

  let recenterRequested = false
  let pauseRequested = false
  let snapTurnDelta = 0
  let analogRudder = 0
  let triggerDown = false
  let triggerPressed = false
  let triggerReleased = false

  const grab: {
    stickActive: boolean
    pitch: number
    roll: number
    throttleActive: boolean
    throttleTarget: number
  } = {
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

  function clearHandState(hand: Handedness) {
    if (hand === 'left') {
      leftPad = undefined
      prevLeftTrig = false
      grabbingThrottle = false
      grab.throttleActive = false
      grab.throttleTarget = 0
    } else {
      rightPad = undefined
      prevRightTrig = false
      rightStickHeldSec = 0
      rightStickRecentered = false
      snapArmed = true
      grabbingStick = false
      grab.stickActive = false
      grab.pitch = 0
      grab.roll = 0
    }
    if (activeHand === hand) {
      triggerDown = false
      triggerPressed = false
      triggerReleased = false
      callbacks.onPointerCancel?.()
    }
  }

  function handleSlotConnected(slot: 0 | 1, event: { data?: XRInputSource }) {
    const src = event.data ?? null
    // If this inputSource was somehow recorded on the other slot, clear the stale entry first.
    const other: 0 | 1 = slot === 0 ? 1 : 0
    if (src && slotSources[other] === src) slotSources[other] = null
    slotSources[slot] = src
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

  function readInputSources(session: XRSession | null) {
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
    const activeSources = new Set<XRInputSource>()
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
        leftSlot = s
        leftPad = bound.gamepad as unknown as XRControllerGamepad
      } else if (bound.handedness === 'right') {
        rightSlot = s
        rightPad = bound.gamepad as unknown as XRControllerGamepad
      }
    }

    // Fallback only if a test/runtime populated session.inputSources without firing
    // Three.js 'connected' events on any slot: assign each unbound source to a free slot.
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i]
      if (!src.gamepad) continue
      if (slotSources[0] === src || slotSources[1] === src) continue
      const freeSlot: 0 | 1 | -1 = slotSources[0] === null ? 0 : slotSources[1] === null ? 1 : -1
      if (freeSlot === -1) break
      slotSources[freeSlot] = src
      if (src.handedness === 'left' && leftSlot === -1) {
        leftSlot = freeSlot
        leftPad = src.gamepad as unknown as XRControllerGamepad
      } else if (src.handedness === 'right' && rightSlot === -1) {
        rightSlot = freeSlot
        rightPad = src.gamepad as unknown as XRControllerGamepad
      }
    }

    if (hadLeft && !leftPad) clearHandState('left')
    if (hadRight && !rightPad) clearHandState('right')
  }

  function readPointerRay(): VRPointerRay {
    const slot = activeHand === 'right' ? rightSlot : leftSlot
    const srcObj = slotObj(slot)
    const active = Boolean(srcObj && (activeHand === 'right' ? rightPad : leftPad))
    if (srcObj && active) {
      srcObj.updateWorldMatrix(true, false)
      srcObj.getWorldPosition(rayOrigin)
      srcObj.getWorldQuaternion(rayQuat)
      rayDir.set(0, 0, -1).applyQuaternion(rayQuat).normalize()
    }
    return {
      hand: activeHand,
      origin: rayOrigin,
      direction: rayDir,
      active,
    }
  }

  function updateVirtualGrabs(cfg: VRInputConfig) {
    if (!cfg.cockpit || cfg.mode !== 'flight' || cfg.modal) {
      grabbingStick = grabbingThrottle = false
      grab.stickActive = grab.throttleActive = false
      return
    }
    const rGrip = Boolean(rightPad?.buttons[1]?.pressed || (rightPad?.buttons[1]?.value ?? 0) > 0.65)
    const lGrip = Boolean(leftPad?.buttons[1]?.pressed || (leftPad?.buttons[1]?.value ?? 0) > 0.65)

    // Right hand -> PA-18 control stick grab (within 22 cm of the stick grip).
    const stick = cfg.aircraftRoot.getObjectByName('Stick')
    const rGripObj = slotGripObj(rightSlot)
    if (stick && rightPad && rGripObj) {
      rGripObj.updateWorldMatrix(true, false)
      rGripObj.getWorldPosition(tmpA)
      cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpA))
      // Stick grip top is ~0.62 m above the stick pivot along local +Y.
      stickAnchor.set(0, 0.58, 0).applyQuaternion(stick.quaternion).add(stick.position)
      if (!grabbingStick && rGrip && handLocal.distanceTo(stickAnchor) < 0.22) {
        grabbingStick = true
        stickGrabOrigin.copy(handLocal)
        pulse('right', 0.45, 30)
      } else if (grabbingStick && !rGrip) {
        grabbingStick = false
      }
      if (grabbingStick) {
        const dx = handLocal.x - stickGrabOrigin.x
        const dz = handLocal.z - stickGrabOrigin.z
        grab.stickActive = true
        grab.roll = clamp(dx / 0.14, -1, 1)
        // Pulling back (+z in aircraft local) pitches nose up (+1).
        grab.pitch = clamp(dz / 0.14, -1, 1)
      } else {
        grab.stickActive = false
        grab.pitch = 0
        grab.roll = 0
      }
    } else {
      grabbingStick = false
      grab.stickActive = false
    }

    // Left hand -> PA-18 throttle lever grab (within 22 cm of throttle knob).
    const throttle = cfg.aircraftRoot.getObjectByName('Throttle')
    const lGripObj = slotGripObj(leftSlot)
    if (throttle && leftPad && lGripObj) {
      lGripObj.updateWorldMatrix(true, false)
      lGripObj.getWorldPosition(tmpB)
      cfg.aircraftRoot.worldToLocal(handLocal.copy(tmpB))
      throttleAnchor.set(0.06, 0.14, 0).add(throttle.position)
      if (!grabbingThrottle && lGrip && handLocal.distanceTo(throttleAnchor) < 0.22) {
        grabbingThrottle = true
        throttleGrabOriginZ = handLocal.z
        throttleGrabStart = cfg.currentThrottle
        pulse('left', 0.45, 30)
      } else if (grabbingThrottle && !lGrip) {
        grabbingThrottle = false
      }
      if (grabbingThrottle) {
        // Forward (-z) increases throttle; 16 cm travel covers idle -> full power.
        const delta = (throttleGrabOriginZ - handLocal.z) / 0.16
        grab.throttleActive = true
        grab.throttleTarget = clamp(throttleGrabStart + delta, 0, 1)
      } else {
        grab.throttleActive = false
      }
    } else {
      grabbingThrottle = false
      grab.throttleActive = false
    }
  }

  function update(session: XRSession | null, cfg: VRInputConfig): SyntheticPad | null {
    readInputSources(session)
    recenterRequested = false
    pauseRequested = false
    snapTurnDelta = 0
    analogRudder = 0

    // Let either hand become the active pointer when its trigger is pulled in menus/cockpit.
    const rTrig = Boolean(rightPad?.buttons[0]?.pressed || (rightPad?.buttons[0]?.value ?? 0) > 0.55)
    const lTrig = Boolean(leftPad?.buttons[0]?.pressed || (leftPad?.buttons[0]?.value ?? 0) > 0.55)
    const prevHand = activeHand
    if (cfg.modal || cfg.mode === 'home') {
      if (rTrig && !prevRightTrig && rightPad) activeHand = 'right'
      else if (lTrig && !prevLeftTrig && leftPad) activeHand = 'left'
      else if (activeHand === 'right' && !rightPad && leftPad) activeHand = 'left'
      else if (activeHand === 'left' && !leftPad && rightPad) activeHand = 'right'
    } else {
      activeHand = rightPad ? 'right' : leftPad ? 'left' : activeHand
    }
    if (activeHand !== prevHand && (prevHand === 'right' ? prevRightTrig : prevLeftTrig)) {
      callbacks.onPointerCancel?.()
    }

    const activePad = activeHand === 'right' ? rightPad : leftPad
    const activeTrig = activeHand === 'right' ? rTrig : lTrig
    const prevActiveTrig = activeHand === 'right' ? prevRightTrig : prevLeftTrig
    triggerDown = Boolean(activePad && activeTrig)
    triggerPressed = Boolean(activePad && activeTrig && !prevActiveTrig)
    triggerReleased = Boolean(activePad && !activeTrig && prevActiveTrig)
    prevRightTrig = Boolean(rightPad && rTrig)
    prevLeftTrig = Boolean(leftPad && lTrig)

    // Right thumbstick click: short tap (<0.38s) toggles Pause/Menu; hold (>=0.42s) recenters VR view.
    const rStickClick = Boolean(rightPad?.buttons[3]?.pressed)
    if (rStickClick) {
      rightStickHeldSec += cfg.dt
      if (rightStickHeldSec >= 0.42 && !rightStickRecentered) {
        rightStickRecentered = true
        recenterRequested = true
        pulse('both', 0.55, 45)
      }
    } else {
      if (rightStickHeldSec > 0 && !rightStickRecentered && rightStickHeldSec < 0.38) {
        pauseRequested = true
        pulse('right', 0.25, 25)
      }
      rightStickHeldSec = 0
      rightStickRecentered = false
    }

    // Comfort snap-turn on foot (30 deg per flick) or analog rudder in flight.
    const ra = rightPad?.axes ?? []
    const rx = ra.length >= 4 ? (ra[2] ?? 0) : (ra[0] ?? 0)
    if (cfg.mode === 'walk' && !cfg.modal && cfg.turnMode === 'Snap') {
      if (Math.abs(rx) > 0.65) {
        if (snapArmed) {
          snapTurnDelta = Math.sign(rx) * (Math.PI / 6) // 30 degrees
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

    updateVirtualGrabs(cfg)

    return synthesizeStandardPad(
      leftPad,
      rightPad,
      {
        mode: cfg.mode,
        modal: cfg.modal,
        cockpit: cfg.cockpit,
        suppressTriggers: cfg.uiHover || cfg.cockpitHover,
        suppressLeftGrip: grab.throttleActive,
        suppressRightGrip: grab.stickActive,
        suppressRightStickY: cfg.uiHover,
        smoothTurn: cfg.turnMode === 'Smooth',
      },
      (strong, weak, duration) => pulse('both', Math.max(strong, weak * 0.7), duration),
    )
  }

  /** Position the subtle laser beam and hand markers in rig-local space. */
  function poseVisuals(opts: {
    showBeam: boolean
    beamLength: number
    showMarkers: boolean
    layer: number
  }) {
    beam.layers.set(opts.layer)
    tip.layers.set(opts.layer)
    leftMarker.layers.set(opts.layer)
    rightMarker.layers.set(opts.layer)

    const src = slotObj(activeHand === 'right' ? rightSlot : leftSlot)
    beam.visible = opts.showBeam && Boolean(src && (activeHand === 'right' ? rightPad : leftPad))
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
    leftMarker.visible = opts.showMarkers && Boolean(leftPad && lGrip)
    rightMarker.visible = opts.showMarkers && Boolean(rightPad && rGrip)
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
    }
    leftPad = undefined
    rightPad = undefined
    activeHand = 'right'
    prevRightTrig = false
    prevLeftTrig = false
    rightStickHeldSec = 0
    rightStickRecentered = false
    snapArmed = true
    grabbingStick = false
    grabbingThrottle = false
    grab.stickActive = false
    grab.pitch = 0
    grab.roll = 0
    grab.throttleActive = false
    grab.throttleTarget = 0
    recenterRequested = false
    pauseRequested = false
    snapTurnDelta = 0
    analogRudder = 0
    triggerDown = false
    triggerPressed = false
    triggerReleased = false
    hideVisuals()
  }

  function dispose() {
    reset()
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
    update,
    readPointerRay,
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
    get triggerDown() {
      return triggerDown
    },
    get triggerPressed() {
      return triggerPressed
    },
    get triggerReleased() {
      return triggerReleased
    },
    get activeHand() {
      return activeHand
    },
  }
}
