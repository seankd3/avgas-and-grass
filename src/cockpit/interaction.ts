import * as T from 'three'
import { button, type Xbox } from '../gamepad'
import { clamp, smooth, strips } from '../land'
import type { createNavigation } from '../nav'
import { bake } from '../shapes'
import type { Point } from '../airframe/skin'
import { Hanging } from './hanging'

const tanks = ['L', 'BOTH', 'R', 'OFF'] as const
// Tapping the key steps it clockwise. Holding it turns it on to START, and it springs
// back to BOTH on release.
const ignition = ['OFF', 'R', 'L', 'BOTH'] as const
export type Ignition = (typeof ignition)[number] | 'START'
const startAfter = 0.35 // seconds held before the key reaches START
export function cockpitState() {
  return {
    flaps: 0,
    mixture: 1,
    carbHeat: false,
    throttleFriction: 0.5,
    // Primer plunger pulled out. Each push back in squirts one stroke.
    primer: false,
    mags: 'BOTH' as Ignition,
    master: true,
    alternator: true,
    fuelSelector: 'BOTH' as (typeof tanks)[number],
    cabinHeat: false,
    landingLight: true,
    navLights: true,
    strobe: true,
    pitotHeat: false,
    doorLatched: true,
    headset: false,
  }
}
export type CockpitState = ReturnType<typeof cockpitState>

type State = CockpitState
type Key = keyof State
type Navigation = ReturnType<typeof createNavigation>
type NavigationKey = 'PAGE' | 'WPT' | 'ENT' | 'QUIT' | '▲' | '▼' | 'kneeboard' | 'stow'
type Source = 'key' | 'mouse' | 'stick' | 'a' | 'vr'
const actions: Record<Key, (s: State) => void> = {
  flaps: (s) => (s.flaps = Math.min(3, Math.round(s.flaps * 3) + 1) / 3),
  mixture: (s) => (s.mixture = s.mixture <= 0 ? 1 : Math.max(0, s.mixture - 0.25)),
  carbHeat: (s) => (s.carbHeat = !s.carbHeat),
  throttleFriction: (s) =>
    (s.throttleFriction = s.throttleFriction >= 1 ? 0 : Math.min(1, s.throttleFriction + 0.25)),
  primer: (s) => (s.primer = !s.primer),
  mags: (s) => {
    const at = ignition.indexOf(s.mags as (typeof ignition)[number])
    s.mags = ignition[(Math.max(0, at) + 1) % ignition.length]
  },
  master: (s) => (s.master = !s.master),
  alternator: (s) => (s.alternator = !s.alternator),
  navLights: (s) => (s.navLights = !s.navLights),
  strobe: (s) => (s.strobe = !s.strobe),
  pitotHeat: (s) => (s.pitotHeat = !s.pitotHeat),
  fuelSelector: (s) => (s.fuelSelector = tanks[(tanks.indexOf(s.fuelSelector) + 1) % tanks.length]),
  cabinHeat: (s) => (s.cabinHeat = !s.cabinHeat),
  landingLight: (s) => (s.landingLight = !s.landingLight),
  doorLatched: (s) => (s.doorLatched = !s.doorLatched),
  headset: (s) => (s.headset = !s.headset),
}

const controlNames: Partial<Record<string, string>> = {
  flaps: 'Flap lever', mixture: 'Mixture', carbHeat: 'Carburettor heat', throttleFriction: 'Throttle friction',
  primer: 'Primer', mags: 'Ignition key', master: 'Battery master', alternator: 'Alternator',
  fuelSelector: 'Fuel selector', cabinHeat: 'Cabin heat', landingLight: 'Landing light',
  navLights: 'Navigation lights', strobe: 'Strobe', pitotHeat: 'Pitot heat', doorLatched: 'Door latch',
  headset: 'Headset', trim: 'Trim crank', kneeboard: 'Chart', stow: 'Chart stow tab',
  PAGE: 'GPS page', WPT: 'GPS waypoint', ENT: 'GPS enter', QUIT: 'GPS stow', '▲': 'GPS up', '▼': 'GPS down',
}

type Target = {
  key: Key | NavigationKey | 'trim' | `tape ${string}`
  part: T.Object3D
  center: T.Vector3
  radius: number
  outline: T.Object3D
  aim: T.Vector2
  tap: () => void
  hold?: () => void
  pose?: (state: State) => void
}

// A thin back-facing shell catches just the edges of the selected hardware.
// The depth buffer hides the far side and anything behind another panel.
const edge = () =>
  new T.ShaderMaterial({
    side: T.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: { glow: { value: 0 } },
    vertexShader: `void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * 0.0018, 1.);
  }`,
    fragmentShader: `uniform float glow;
    void main() { gl_FragColor = vec4(1., 0.8, 0.38, glow); }`,
  })

export type Contact = Pick<Target, 'part' | 'center' | 'key'>

export class CockpitControls {
  onReach?: (target: Contact) => void
  readonly state = cockpitState()
  readonly hanging = new Hanging()
  private targets: Target[] = []
  private selected?: Target
  private held?: { source: Source; target: Target; seconds: number; acted: boolean }
  private rim = edge()
  private navigationRim?: T.MeshBasicMaterial
  private speed = 1
  private settle = 0
  private assist = { rateScale: 1, nudgeYaw: 0, nudgePitch: 0 }
  private trim?: (change: number) => void
  private ray = new T.Vector3()
  private chartRay = new T.Ray()
  private inverse = new T.Matrix4()
  private chart?: Target
  private chartBox = new T.Box3(new T.Vector3(-0.125, -0.16, 0), new T.Vector3(0.125, 0.16, 0.017))
  private stow?: Target
  private stowBox = new T.Box3()
  private offset = new T.Vector3()
  private eye = new T.Vector3()
  private rayLocal = new T.Vector3()
  readonly hitPoint = new T.Vector3()
  hitDistance = Infinity

  get heldContact(): Contact | undefined {
    return this.held?.target
  }

  connectTrim(adjust: (change: number) => void) {
    this.trim = adjust
  }

  bind(key: Key | 'trim', part: T.Group, center: Point, radius: number, pose?: Target['pose']) {
    part.name = key
    bake(part, true)
    const outline = this.outlined(part)
    const hold =
      key === 'trim'
        ? () => this.trim?.(-0.05)
        : key === 'flaps'
          ? () => {
              this.state.flaps = Math.max(0, Math.round(this.state.flaps * 3) - 1) / 3
            }
          : undefined
    this.targets.push({
      key,
      part,
      aim: new T.Vector2(),
      center: new T.Vector3(...center),
      radius,
      outline,
      pose,
      tap: () => (key === 'trim' ? this.trim?.(0.05) : actions[key](this.state)),
      hold,
    })
  }

  private outlined(part: T.Group) {
    const outline = new T.Group()
    for (const child of part.children) if (child instanceof T.Mesh) outline.add(new T.Mesh(child.geometry, this.rim))
    outline.visible = false
    part.add(outline)
    return outline
  }

  // Something carried aboard with keys of its own (the tape player). Returns what takes it off again.
  attach(items: { key: `tape ${string}`; part: T.Group; center: Point; radius: number; tap: () => void }[]) {
    const added: Target[] = items.map(({ center, ...item }) => ({
      ...item, center: new T.Vector3(...center), aim: new T.Vector2(), outline: this.outlined(item.part),
    }))
    this.targets.push(...added)
    return () => {
      if (this.selected && added.includes(this.selected)) this.select()
      if (this.held && added.includes(this.held.target)) this.held = undefined
      this.targets = this.targets.filter((t) => !added.includes(t))
    }
  }

  // Navigation owns its meshes and is recreated independently on a hot swap.
  // Its keypad is baked into the bracket. Place thin rims over the key edges
  // in the same unit coordinates as gps.ts, without rebaking the LCD.
  navigation(nav: Navigation, toggleChart: () => void) {
    this.select()
    this.held = undefined
    this.targets = this.targets.filter((t) => t.key in actions || t.key === 'trim' || t.key.startsWith('tape '))
    const unit = new T.Group()
    // Attach to the baked bracket so stowing the GPS also hides its keys.
    const bracket = nav.root.children.find((part) =>
      part.children.some((child) => child instanceof T.Mesh),
    )
    bracket?.add(unit)
    unit.position.set(-0.289, 0.586, -0.365)
    unit.rotation.set(-0.47, 0.79, 0, 'YXZ')
    const gold = new T.MeshBasicMaterial({
      color: 0xffcc67,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    })
    this.navigationRim = gold
    function rim(parent: T.Object3D, center: T.Vector3, w: number, h: number, width: number) {
      function rectangle(d: number) {
        const x = w / 2 - d,
          y = h / 2 - d
        return [
          new T.Vector2(-x, -y),
          new T.Vector2(x, -y),
          new T.Vector2(x, y),
          new T.Vector2(-x, y),
        ]
      }
      const shape = new T.Shape(rectangle(0))
      shape.holes.push(new T.Path(rectangle(width).reverse()))
      const outline = new T.Mesh(new T.ShapeGeometry(shape), gold)
      outline.position.copy(center)
      outline.visible = false
      parent.add(outline)
      return outline
    }
    // The API exposes forward stepping only. Cycle backwards without
    // keeping a second waypoint index that can drift from keyboard input.
    const previous = () => {
      for (let i = 1; i < strips.length; i++) nav.nextWaypoint()
    }
    const keys = [
      ['PAGE', nav.page],
      ['WPT', nav.nextWaypoint],
      ['ENT', nav.plotCourse],
      ['QUIT', nav.toggleGps],
      ['▲', nav.nextWaypoint],
      ['▼', previous],
    ] as const
    for (const [i, [key, tap]] of keys.entries()) {
      const center = new T.Vector3(((i % 3) - 1) * 0.039, i < 3 ? -0.055 : -0.078, 0.031)
      const outline = rim(unit, center, 0.035, 0.021, 0.0014)
      if (bracket)
        this.targets.push({
          key,
          part: unit,
          center,
          aim: new T.Vector2(),
          radius: 0.012,
          outline,
          tap,
        })
    }
    // Follow the moving chart itself, including the transition onto the lap.
    const board = nav.root.getObjectByName('Kneeboard') ?? undefined
    this.chart = undefined
    if (board) {
      const chart = board
      const center = new T.Vector3(0, 0, 0.011)
      const outline = rim(board, center, 0.233, 0.303, 0.003)
      this.chart = {
        key: 'kneeboard',
        aim: new T.Vector2(),
        part: board,
        center,
        radius: 0.11,
        outline,
        tap: () => (chart.position.y > 0.5 ? nav.plotCourse() : toggleChart()),
        hold: toggleChart,
      }
    }
    // The canvas pull tab on the board's outboard edge works the chart stow alone.
    const tab = nav.root.getObjectByName('Chart stow tab')
    this.stow = undefined
    if (tab instanceof T.Mesh) {
      tab.geometry.computeBoundingBox()
      const bounds = tab.geometry.boundingBox!
      const center = new T.Vector3(0, 0, bounds.max.z + 0.0002)
      this.stowBox.copy(bounds)
      this.stow = {
        key: 'stow',
        aim: new T.Vector2(),
        part: tab,
        center,
        radius: 0.02,
        outline: rim(tab, center, 0.043, 0.037, 0.0016),
        tap: toggleChart,
      }
    }
  }

  pose() {
    for (const t of this.targets) t.pose?.(this.state)
  }

  /** Every control in the cabin, for the test-only list (src/ui/tree.ts). The tape player lists its own. */
  list() {
    return this.targets
      .concat(this.chart ?? [], this.stow ?? [])
      .filter((t) => !t.key.startsWith('tape '))
      .map((t) => ({
        name: controlNames[t.key] ?? t.key,
        state: t.key in this.state ? String(this.state[t.key as Key]) : '',
        focused: t === this.selected,
      }))
  }

  get target() {
    return this.selected?.key
  }

  private select(next?: Target) {
    if (next === this.selected) return
    if (this.selected) this.selected.outline.visible = false
    this.selected = next
    if (next) {
      next.outline.visible = true
      this.rim.uniforms.glow.value = 0.35
      if (this.navigationRim) this.navigationRim.opacity = 0.35
    }
  }

  // Cache angular errors in the camera frame once. Only targets in front
  // of the eye and within reach of the assist need a direction.
  look(camera: T.Camera) {
    if (this.held) return
    camera.getWorldPosition(this.eye)
    camera.getWorldDirection(this.ray)
    // The tab overlaps the board's edge, so it is tested first.
    if (this.aimed(this.stow, this.stowBox)) return this.select(this.stow)
    if (this.aimed(this.chart, this.chartBox)) return this.select(this.chart)
    let best = Infinity,
      next: Target | undefined
    for (const t of this.targets) {
      t.aim.set(Infinity, Infinity)
      if (t.part.parent?.visible === false) continue
      const v = t.part
        .localToWorld(this.offset.copy(t.center))
        .applyMatrix4(camera.matrixWorldInverse)
      if (v.z >= 0 || Math.hypot(v.x, v.y) > -v.z * 0.32) continue
      t.aim.set(Math.atan2(v.x, -v.z), Math.atan2(v.y, -v.z))
      const miss = t.aim.length()
      if (miss < 0.087 + t.radius / -v.z && miss < best) {
        best = miss
        next = t
      }
    }
    this.select(next)
  }

  private resolveRay(origin: T.Vector3, direction: T.Vector3, maxDistance = 1.4): {
    target: Target
    distance: number
    point: T.Vector3
  } | undefined {
    this.eye.copy(origin)
    this.ray.copy(direction).normalize()
    if (this.aimed(this.stow, this.stowBox)) {
      this.stow!.part.localToWorld(this.hitPoint.copy(this.stow!.center))
      return { target: this.stow!, distance: this.eye.distanceTo(this.hitPoint), point: this.hitPoint }
    }
    if (this.aimed(this.chart, this.chartBox)) {
      this.chart!.part.localToWorld(this.hitPoint.copy(this.chart!.center))
      return { target: this.chart!, distance: this.eye.distanceTo(this.hitPoint), point: this.hitPoint }
    }
    let best = Infinity
    let next: Target | undefined
    let bestDist = Infinity
    for (const t of this.targets) {
      if (t.part.parent?.visible === false) continue
      const worldCenter = t.part.localToWorld(this.offset.copy(t.center))
      const rel = this.rayLocal.subVectors(worldCenter, this.eye)
      const along = rel.dot(this.ray)
      if (along <= 0.02 || along > maxDistance) continue
      const perpSq = Math.max(0, rel.lengthSq() - along * along)
      const perp = Math.sqrt(perpSq)
      const reach = Math.max(0.032, t.radius * 1.45) + along * 0.045
      if (perp < reach) {
        const score = perp / reach
        if (score < best) {
          best = score
          next = t
          bestDist = along
          this.hitPoint.copy(worldCenter)
        }
      }
    }
    return next ? { target: next, distance: bestDist, point: this.hitPoint } : undefined
  }

  /** Side-effect-free query of which cockpit control a world-space ray hits, without changing selection. */
  pickRay(origin: T.Vector3, direction: T.Vector3, maxDistance = 1.4) {
    const hit = this.resolveRay(origin, direction, maxDistance)
    return hit ? { key: hit.target.key, distance: hit.distance } : undefined
  }

  /** Select a cockpit control along an arbitrary world-space 6DOF hand ray (VR). */
  lookRay(origin: T.Vector3, direction: T.Vector3, maxDistance = 1.4) {
    if (this.held) return
    for (const t of this.targets) t.aim.set(Infinity, Infinity)
    const hit = this.resolveRay(origin, direction, maxDistance)
    this.hitDistance = hit ? hit.distance : Infinity
    this.select(hit?.target)
  }

  private aimed(target: Target | undefined, box: T.Box3) {
    if (!target) return false
    target.part.updateWorldMatrix(true, false)
    this.chartRay
      .set(this.eye, this.ray)
      .applyMatrix4(this.inverse.copy(target.part.matrixWorld).invert())
    return this.chartRay.intersectsBox(box)
  }

  // Angles and stick deltas are radians, positive right and up. Scale
  // controller motion only. Large deliberate sweeps can escape every magnet.
  lookAssist(yaw: number, pitch: number, dx: number, dy: number, dt: number) {
    const result = this.assist
    const panel = smooth(0.22, 0.61, -pitch) * (1 - smooth(1.65, 2.36, Math.abs(yaw)))
    const overhead = smooth(1.45, 2.05, -yaw) * smooth(0.18, 0.53, pitch)
    const zone = Math.max(panel, overhead, this.selected ? 1 : 0)
    this.speed = T.MathUtils.damp(this.speed, 1 - 0.6 * zone, 12, dt)
    result.rateScale = this.speed
    result.nudgeYaw = result.nudgePitch = 0
    const travel = Math.hypot(dx, dy)
    if (this.held || !dt || this.selected?.key === 'kneeboard' || this.selected?.key === 'stow') {
      this.settle = 0
      return result
    }
    const speed = travel / dt
    // Briefly finish centering after a fine stick movement. Never drag the
    // view back while using the mouse or just sitting in a moving airplane.
    if (travel) this.settle = speed < 2.8 ? 0.18 : 0
    else this.settle = Math.max(0, this.settle - dt)
    if (!this.settle) return result
    let best = Infinity,
      target: Target | undefined
    if (!travel) target = this.selected
    else
      for (const t of this.targets) {
        const d = t.aim.length()
        if (d < 0.006 || d > 0.18) continue
        const along = (dx * t.aim.x + dy * t.aim.y) / (travel * d)
        if (along < 0.58) continue
        const score = d * (2 - along)
        if (score < best) {
          best = score
          target = t
        }
      }
    if (target) {
      const gain = (1 - Math.exp(-(travel ? 5 : 13) * dt)) * (1 - smooth(1.1, 2.8, speed))
      result.nudgeYaw = (target.aim.x * gain) / Math.max(0.35, Math.cos(pitch))
      result.nudgePitch = target.aim.y * gain
    }
    return result
  }

  press(source: Source) {
    if (!this.selected || this.held) return false
    this.held = { source, target: this.selected, seconds: 0, acted: false }
    this.onReach?.(this.selected)
    return true
  }

  // The flap lever a notch down (1) or up (-1) without looking at it: the left hand still goes to
  // the lever and works it.
  stepFlaps(direction: 1 | -1) {
    const lever = this.targets.find((t) => t.key === 'flaps')
    if (lever) this.onReach?.(lever)
    this.state.flaps = clamp(Math.round(this.state.flaps * 3) + direction, 0, 3) / 3
  }

  release(source: Source, cancel = false) {
    if (this.held?.source !== source) return
    if (!cancel && !this.held.acted) this.held.target.tap()
    this.held = undefined
    this.springBack()
  }

  private springBack() {
    if (this.state.mags === 'START') this.state.mags = 'BOTH'
  }

  // Called once per frame, including the release frame when the pad is idle.
  // Return true only while the pilot is using stick Y to adjust a lever.
  update(enabled: boolean, pad: Xbox, dt: number) {
    if (!enabled) {
      this.held = undefined
      this.springBack()
      this.speed = 1
      this.settle = 0
      this.select()
      return false
    }
    if (this.selected) {
      const glow = this.rim.uniforms.glow
      glow.value = T.MathUtils.damp(glow.value, 0.9, 22, dt)
      if (this.navigationRim) this.navigationRim.opacity = glow.value
    }
    // Scope gamepad disconnect strictly to gamepad-owned holds so an unrelated
    // Xbox drop never cancels an active VR trigger, mouse, or keyboard hold.
    if (pad.disconnected) {
      this.release('a', true)
      this.release('stick', true)
    } else {
      if (pad.pressed(button.leftStick)) this.press('stick')
      if (!pad.down(button.leftStick)) this.release('stick')
      // A works the highlighted control too, the natural "select" button; it then isn't a brake.
      if (pad.pressed(button.a) && this.press('a')) pad.consumeSelect()
      if (!pad.down(button.a)) this.release('a')
    }
    const grip = this.held
    if (!grip) return false
    grip.seconds += dt
    const key = grip.target.key
    if (key === 'mags' && grip.seconds >= startAfter) {
      this.state.mags = 'START'
      grip.acted = true
    }
    if (grip.target.hold && !grip.acted && grip.seconds >= 0.45) {
      grip.target.hold()
      grip.acted = true
    }
    if (grip.source !== 'stick' || (key !== 'mixture' && key !== 'throttleFriction')) return false
    if (pad.moveY) {
      this.state[key] = clamp(this.state[key] - pad.moveY * dt * 0.75)
      grip.acted = true
    }
    return true
  }
}
