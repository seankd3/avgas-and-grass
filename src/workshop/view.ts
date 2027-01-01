import * as T from 'three'
import { sizeDrawingBuffer } from '../render/drawingBuffer'
import { contactLayer, contactShadow } from './contactShadow'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import * as E from '../engineering'
import { part } from './parts'
import { mesh } from './machining'
import { hardware } from './hardware'
import { clearMeshes, WorkshopMaterials, shaped } from './materials'
import type { Trial } from './trial'
import type { Dock } from './dock'

/** A port shown in the viewport. */
export type Mark = { readonly ref: E.PortRef; readonly at: E.Vec3; readonly free: boolean }

/** What the viewport's hands do to the drawing. The drawing itself belongs to main. */
export type Hands = {
  pick(id: string, more: boolean): void
  /** A precise move with the gizmo. */
  move(id: string, pose: E.Pose): void
  /** The nodes that come along when `id` is picked up: it, the selection, or its whole rigid unit. */
  carried(id: string, whole: boolean): string[]
  /** Where `lead` would seat if let go where it is now; `moving` nodes cannot take it. */
  dock(lead: E.ComponentNode, moving: ReadonlySet<string>): Dock | undefined
  /** Let go of carried nodes at these poses, onto a dock if one is showing. */
  drop(poses: ReadonlyMap<string, E.Pose>, dock: Dock | undefined): void
  /** Let go of a new part from the tray. */
  place(node: E.ComponentNode, dock: Dock | undefined): void
  /** Ports to show: one node's, or every node's. */
  ports(id?: string): Mark[]
  /** Ports `from` could be strung to where they stand. */
  targets(from: E.PortRef): E.PortRef[]
  link(from: E.PortRef, to: E.PortRef): void
  measure(from: E.PortRef, to: E.PortRef): void
}

/** Casings the X-ray sees through. */
const CASINGS = new Set<E.PartType>(['crankcase', 'cylinder-barrel', 'cylinder-head'])
const key = (r: E.PortRef) => r.node + '.' + r.port

export function viewport(host: HTMLElement, hands: Hands, readout: HTMLElement) {
  const canvas = document.createElement('canvas')
  const context =
    canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance', alpha: true }) ??
    canvas.getContext('webgl2')
  if (!context) {
    host.textContent = 'The workshop needs WebGL 2. Enable hardware acceleration, then reload.'
    throw Error('WebGL 2 unavailable')
  }
  const renderer = new T.WebGLRenderer({
    canvas,
    context,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: true,
  })
  host.append(canvas)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(34, 1, 0.001, 2000)
  const pm = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment()
  const environment = pm.fromScene(room)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.5
  room.dispose()
  pm.dispose()
  scene.add(new T.HemisphereLight(0xdcecf5, 0x5d4a35, 0.55))
  const sun = new T.DirectionalLight(0xffdcb0, 3.3)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.00025
  // Cool light from the open hangar door separates the shaded side.
  const door = new T.DirectionalLight(0xa9ccec, 0.9)
  door.position.set(-3, 1.4, -2.2)
  scene.add(sun, sun.target, door)
  const contact = contactShadow(renderer)
  scene.add(contact.plane)
  const orbit = new OrbitControls(camera, canvas)
  const gizmo = new TransformControls(camera, canvas)
  gizmo.setSize(0.75)
  scene.add(gizmo.getHelper())
  gizmo.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value
  })
  gizmo.addEventListener('mouseUp', () => {
    const o = gizmo.object
    if (o) queueMicrotask(() => hands.move(o.name, E.pose(o.position.toArray(), o.quaternion.toArray())))
  })
  const model = new T.Group(),
    floor = new T.Group()
  scene.add(model, floor)
  let outdoors: Awaited<ReturnType<typeof import('./valley').valley>> | undefined
  let pending: Promise<NonNullable<typeof outdoors>> | undefined
  async function launch(lake: boolean) {
    pending ??= import('./valley')
      .then((m) => m.valley(renderer, model))
      .catch((error) => {
        pending = undefined
        throw error
      })
    outdoors = await pending
    return outdoors.launch(lake)
  }
  const branches = new Map<Trial['body'], T.Group>()
  const docNodes = new Map<string, E.ComponentNode>()
  const materials = new WorkshopMaterials()
  let updateHardware: (() => void) | undefined
  let heading = 0
  const nodes = new Map<string, T.Group>(),
    parts = new Map<string, T.Group>()
  // Each part's drawn pose and its assembly pose, so engine motion can be laid over either.
  const rest = new Map<string, { local: E.Pose; assembly: E.Pose }>()
  let eye = new T.Vector3(),
    radius = 1,
    travel = new T.Vector3(),
    trial: Trial | undefined
  let mode: 'select' | 'translate' | 'rotate' = 'select'
  const bounds = new T.Box3()
  let dirty = true
  const invalidate = () => {
    dirty = true
  }
  orbit.addEventListener('change', invalidate)
  gizmo.addEventListener('change', invalidate)
  canvas.addEventListener('webglcontextrestored', invalidate)
  const resize = () => {
    if (!host.clientWidth || !host.clientHeight) return
    invalidate()
    camera.aspect = host.clientWidth / host.clientHeight
    camera.updateProjectionMatrix()
    canvas.style.width = host.clientWidth + 'px'
    canvas.style.height = host.clientHeight + 'px'
    sizeDrawingBuffer(renderer, host.clientWidth, host.clientHeight, Math.min(devicePixelRatio, 2))
  }
  new ResizeObserver(resize).observe(host)
  resize()
  // ── hands: pick, carry, string ports together ──
  const marks = new T.Group()
  const halo = new T.Mesh(
    new T.TorusGeometry(1, 0.16, 10, 40),
    new T.MeshBasicMaterial({ color: 0xe1ba84, depthTest: false, transparent: true, opacity: 0.95 }),
  )
  halo.renderOrder = 10
  halo.visible = false
  scene.add(marks, halo)
  let editing = true
  let xrayOn = false
  type Session =
    | { kind: 'press'; id: string; at: T.Vector3; x: number; y: number; shift: boolean; alt: boolean }
    | {
        kind: 'carry'
        lead: string
        fresh?: E.ComponentNode
        origin: Map<string, E.Pose>
        start: Map<string, E.Pose>
        plane: T.Plane
        grab: T.Vector3
        last: { clientX: number; clientY: number }
        dock?: Dock
      }
    | { kind: 'link'; from: Mark; targets: Set<string>; to?: Mark; line: T.Line }
  let session: Session | undefined
  const pointer = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect(),
      caster = new T.Raycaster()
    caster.setFromCamera(
      new T.Vector2(((e.clientX - r.left) * 2) / r.width - 1, 1 - ((e.clientY - r.top) * 2) / r.height),
      camera,
    )
    return caster
  }
  const facing = (at: T.Vector3) =>
    new T.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()), at)
  const screen = (v: E.Vec3) => {
    const r = canvas.getBoundingClientRect()
    const p = new T.Vector3(...v).project(camera)
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height }
  }
  const markSize = () => Math.max(0.0025, radius * 0.011)
  const dotGeometry = new T.SphereGeometry(1, 12, 8)
  const dotMaterials = {
    free: new T.MeshBasicMaterial({ color: 0xe1ba84, depthTest: false }),
    used: new T.MeshBasicMaterial({ color: 0x8fa29d, depthTest: false, transparent: true, opacity: 0.55 }),
    target: new T.MeshBasicMaterial({ color: 0x9fe0c8, depthTest: false }),
  }
  /** Show ports as dots: the selected part's free ones, or everything while stringing a link. */
  function showMarks(list: readonly Mark[], targets = new Set<string>()) {
    marks.clear()
    const size = markSize()
    for (const m of list) {
      const dot = new T.Mesh(
        dotGeometry,
        targets.has(key(m.ref)) ? dotMaterials.target : m.free ? dotMaterials.free : dotMaterials.used,
      )
      dot.position.fromArray(m.at)
      dot.scale.setScalar(targets.has(key(m.ref)) ? size * 1.5 : size)
      dot.renderOrder = 9
      dot.userData.mark = m
      marks.add(dot)
    }
    invalidate()
  }
  function restMarks() {
    const show = editing && !trial && mode === 'select' && selected.length === 1 && !session
    showMarks(show ? hands.ports(selected[0]).filter((m) => m.free) : [])
  }
  const hitMark = (e: PointerEvent) => {
    let best: { mark: Mark; d: number } | undefined
    for (const dot of marks.children) {
      const s = screen(dot.userData.mark.at)
      const d = Math.hypot(s.x - e.clientX, s.y - e.clientY)
      if (d < 14 && (!best || d < best.d)) best = { mark: dot.userData.mark, d }
    }
    return best?.mark
  }
  const hitPart = (e: PointerEvent) => {
    const hit = pointer(e).intersectObjects([...parts.values()])[0]
    let obj: T.Object3D | null = hit?.object
    while (obj && !obj.userData.node) obj = obj.parent
    return obj && hit ? { id: obj.userData.node as string, at: hit.point } : undefined
  }
  function poseOf(id: string): E.Pose {
    const g = nodes.get(id)!
    return E.pose(g.position.toArray(), g.quaternion.toArray() as E.Quat)
  }
  function setPose(g: T.Object3D, p: E.Pose) {
    g.position.fromArray(p.position)
    g.quaternion.fromArray(p.quaternion)
  }
  function showReadout(e: { clientX: number; clientY: number }, text?: string) {
    readout.hidden = !text
    if (!text) return
    readout.textContent = text
    readout.style.left = e.clientX + 'px'
    readout.style.top = e.clientY + 'px'
  }
  function beginCarry(
    lead: string,
    ids: string[],
    at: T.Vector3,
    last: { clientX: number; clientY: number },
    fresh?: E.ComponentNode,
  ) {
    orbit.enabled = false
    gizmo.detach()
    const start = new Map(ids.map((id) => [id, fresh && id === lead ? fresh.pose : poseOf(id)]))
    session = { kind: 'carry', lead, fresh, origin: new Map(start), start, plane: facing(at), grab: at.clone(), last }
    marks.clear()
  }
  function carryTo(e: { clientX: number; clientY: number }) {
    if (session?.kind !== 'carry') return
    session.last = { clientX: e.clientX, clientY: e.clientY }
    const at = pointer(e).ray.intersectPlane(session.plane, new T.Vector3())
    if (!at) return
    const delta = at.sub(session.grab).toArray() as E.Vec3
    const moved = new Map([...session.start].map(([id, p]) => [id, E.pose(E.add(p.position, delta), p.quaternion)]))
    const lead = moved.get(session.lead)!
    const node: E.ComponentNode = session.fresh
      ? { ...session.fresh, pose: lead }
      : { ...docNodes.get(session.lead)!, pose: lead }
    session.dock = hands.dock(node, new Set(session.start.keys()))
    if (session.dock) {
      // The whole load swings with its lead onto the seat.
      const swing = E.composePose(session.dock.pose, E.invertPose(lead))
      for (const [id, p] of moved) moved.set(id, E.composePose(swing, p))
      const size = markSize() * 2.2
      halo.position.fromArray(session.dock.at)
      halo.scale.setScalar(size)
      halo.quaternion.copy(camera.quaternion)
    }
    halo.visible = !!session.dock
    for (const [id, p] of moved) {
      const g = id === session.lead && session.fresh ? ghost : nodes.get(id)
      if (g) setPose(g, p)
    }
    showReadout(e, session.dock && session.dock.target.node + ' · ' + session.dock.target.port)
    invalidate()
  }
  let ghost: T.Group | undefined
  /** Pull a new part out of the tray: it follows the pointer until let go over the bench. */
  function carryNew(node: E.ComponentNode, e: PointerEvent) {
    if (!editing || trial || session) return
    ghost = new T.Group()
    const c = E.compileAssembly({ name: '', nodes: [{ ...node, pose: E.identityPose() }], connections: [], ports: [] })
    for (const p of c.parts) {
      const g = shaped(part(p.spec, materials.palette()))
      setPose(g, p.pose)
      ghost.add(g)
    }
    model.add(ghost)
    const centre = bounds.isEmpty() ? new T.Vector3() : bounds.getCenter(new T.Vector3())
    const at = pointer(e).ray.intersectPlane(facing(centre), new T.Vector3()) ?? centre
    beginCarry(node.id, [node.id], at, { clientX: e.clientX, clientY: e.clientY }, { ...node, pose: E.pose(at.toArray()) })
    carryTo(e)
  }
  function endSession(e?: PointerEvent, cancel = false) {
    const s = session
    session = undefined
    orbit.enabled = true
    halo.visible = false
    showReadout({ clientX: 0, clientY: 0 })
    if (s?.kind === 'link') {
      s.line.removeFromParent()
      s.line.geometry.dispose()
      ;(s.line.material as T.Material).dispose()
    }
    if (s?.kind === 'carry') {
      const over = e && document.elementFromPoint(e.clientX, e.clientY) === canvas
      if (s.fresh && ghost) {
        const pose = E.pose(ghost.position.toArray(), ghost.quaternion.toArray() as E.Quat)
        ghost.removeFromParent()
        clearMeshes(ghost)
        ghost = undefined
        if (!cancel && over) hands.place({ ...s.fresh, pose }, s.dock)
      } else if (!cancel) {
        hands.drop(new Map([...s.start.keys()].map((id) => [id, poseOf(id)])), s.dock)
      } else for (const [id, p] of s.origin) setPose(nodes.get(id)!, p)
    }
    if (s?.kind === 'link' && s.to && !cancel)
      s.targets.has(key(s.to.ref)) ? hands.link(s.from.ref, s.to.ref) : hands.measure(s.from.ref, s.to.ref)
    restMarks()
    invalidate()
  }
  // Capture on the host so a press on a part or a port never starts an orbit.
  host.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button || session || gizmo.axis) return
      const carrying = editing && !trial && mode === 'select'
      const mark = carrying ? hitMark(e) : undefined
      if (mark) {
        orbit.enabled = false
        const targets = new Set(hands.targets(mark.ref).map(key))
        const line = new T.Line(
          new T.BufferGeometry().setFromPoints([new T.Vector3(...mark.at), new T.Vector3(...mark.at)]),
          new T.LineBasicMaterial({ color: 0xe1ba84, depthTest: false }),
        )
        line.renderOrder = 11
        scene.add(line)
        session = { kind: 'link', from: mark, targets, line }
        showMarks(hands.ports(), targets)
        return
      }
      const hit = hitPart(e)
      if (!hit) return
      // On the bench a press on a part picks it up; otherwise it only selects it.
      if (carrying) orbit.enabled = false
      session = { kind: 'press', id: hit.id, at: hit.at, x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey }
    },
    true,
  )
  window.addEventListener('pointermove', (e) => {
    if (!session) return
    if (session.kind === 'press') {
      if (Math.hypot(e.clientX - session.x, e.clientY - session.y) < 5) return
      if (trial || !editing || mode !== 'select') {
        // A drag that began on a part only turns the view.
        session = undefined
        return
      }
      const { id, at, alt } = session
      beginCarry(id, hands.carried(id, alt), at, { clientX: e.clientX, clientY: e.clientY })
    }
    if (session.kind === 'carry') carryTo(e)
    if (session.kind === 'link') {
      const to = hitMark(e)
      session.to = to && key(to.ref) !== key(session.from.ref) ? to : undefined
      const end = session.to
        ? new T.Vector3(...session.to.at)
        : pointer(e).ray.intersectPlane(facing(new T.Vector3(...session.from.at)), new T.Vector3())
      if (end) session.line.geometry.setFromPoints([new T.Vector3(...session.from.at), end])
      const span = end ? (end.distanceTo(new T.Vector3(...session.from.at)) * 1000).toFixed(1) + ' mm' : undefined
      const verb = session.to ? (session.targets.has(key(session.to.ref)) ? 'Join · ' : 'Span · ') : ''
      showReadout(e, span && verb + span)
      invalidate()
    }
  })
  window.addEventListener('pointerup', (e) => {
    const s = session
    if (!s) return
    if (s.kind === 'press') {
      session = undefined
      orbit.enabled = true
      hands.pick(s.id, s.shift)
      return
    }
    endSession(e)
  })
  window.addEventListener('keydown', (e) => {
    if (!session || session.kind === 'press') return
    if (e.key === 'Escape') {
      e.stopImmediatePropagation()
      endSession(undefined, true)
      return
    }
    // R turns what you carry a quarter turn about the vertical, pivoting around the lead part.
    if (session.kind === 'carry' && e.code === 'KeyR') {
      const turn = E.quatFromAxisAngle([0, 1, 0], Math.PI / 2)
      const pivot = session.start.get(session.lead)!.position
      for (const [id, p] of session.start)
        session.start.set(id, E.pose(E.add(pivot, E.rotate(turn, E.sub(p.position, pivot))), E.quatMul(turn, p.quaternion)))
      carryTo(session.last)
    }
  })
  function xray(on: boolean) {
    xrayOn = on
    for (const g of parts.values()) {
      if (!CASINGS.has(g.userData.type)) continue
      g.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        for (const m of [o.material].flat()) {
          m.transparent = on
          m.opacity = on ? 0.16 : 1
          m.depthWrite = !on
          m.needsUpdate = true
        }
      })
    }
    invalidate()
  }
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return
    clearMeshes(model)
    clearMeshes(floor)
    dotGeometry.dispose()
    for (const m of Object.values(dotMaterials)) m.dispose()
    halo.geometry.dispose()
    ;(halo.material as T.Material).dispose()
    orbit.dispose()
    gizmo.dispose()
    materials.dispose()
    environment.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  })
  function frame(id?: string) {
    const box = new T.Box3()
    model.updateWorldMatrix(true, true)
    if (id) {
      // Running meshes belong to their moving bodies, including kit children.
      for (const g of parts.values()) if (g.userData.node === id) box.expandByObject(g)
      if (box.isEmpty()) return
    } else box.setFromObject(model)
    const sphere = box.getBoundingSphere(new T.Sphere())
    const r = Math.max(0.03, sphere.radius)
    orbit.target.copy(sphere.center)
    camera.position
      .copy(orbit.target)
      .addScaledVector(new T.Vector3(1, 0.69, 1.35).normalize(), (r * 3.65) / Math.min(1, camera.aspect))
    if (trial?.field) {
      camera.position
        .copy(orbit.target)
        .add(new T.Vector3(0, 0.32, 1).multiplyScalar(Math.max(id ? 0.18 : 2, r * 2.55)))
      heading = 0
    }
    camera.near = trial?.field ? 0.045 : Math.max(0.0001, r / 600)
    camera.updateProjectionMatrix()
    orbit.update()
  }
  let selected: string[] = []
  function select(ids: string[], tool = mode) {
    invalidate()
    mode = tool
    selected = ids
    gizmo.detach()
    for (const [id, node] of nodes) {
      node.traverse((o) => {
        if (o instanceof T.Mesh)
          for (const material of [o.material].flat())
            material.emissive?.set(!trial && ids.includes(id) ? 0x49300c : 0)
      })
    }
    const target = nodes.get(ids[0])
    if (target && mode !== 'select' && !trial && ids.length === 1) {
      gizmo.setMode(mode)
      gizmo.attach(target)
    }
    restMarks()
  }
  function build(a: E.Assembly, c: E.CompiledAssembly, reframe: boolean, run?: Trial) {
    gizmo.detach()
    trial = run
    const field = trial?.field
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = field ? 0.93 : 0.95
    camera.fov = field ? 55 : 34
    camera.far = field ? 30000 : 2000
    orbit.maxPolarAngle = field ? Math.PI * 0.505 : Math.PI
    ;(field ? outdoors!.scene : scene).add(model)
    branches.clear()
    updateHardware = undefined
    const branch = (path: string) => {
      if (!run) return model
      const b = run.rig.of(path)
      if (b === run.body) return model
      if (!branches.has(b)) {
        const g = new T.Group()
        model.add(g)
        branches.set(b, g)
      }
      return branches.get(b)!
    }
    clearMeshes(model)
    clearMeshes(floor)
    nodes.clear()
    parts.clear()
    rest.clear()
    camera.position.sub(travel)
    orbit.target.sub(travel)
    travel.set(0, 0, 0)
    model.position.setScalar(0)
    model.quaternion.identity()
    docNodes.clear()
    for (const n of a.nodes) {
      docNodes.set(n.id, n)
      const obj = new T.Group()
      obj.name = n.id
      obj.position.fromArray(n.pose.position)
      obj.quaternion.fromArray(n.pose.quaternion)
      nodes.set(n.id, obj)
      model.add(obj)
    }
    const splitRims = new Set<string>()
    for (const { a, b } of c.connections) {
      if (a.port.startsWith('bead-') && b.port === 'bead') splitRims.add(a.part)
      if (b.port.startsWith('bead-') && a.port === 'bead') splitRims.add(b.part)
    }
    for (const p of c.parts) {
      const id = p.path.split('/')[0],
        g = shaped(part(p.spec, materials.palette(), splitRims.has(p.path)))
      const pose = run ? p.pose : E.composePose(E.invertPose(a.nodes.find((n) => n.id === id)!.pose), p.pose)
      g.position.fromArray(pose.position)
      g.quaternion.fromArray(pose.quaternion)
      g.userData.node = id
      g.userData.type = p.spec.type
      ;(run ? branch(p.path) : nodes.get(id)!).add(g)
      parts.set(p.path, g)
      rest.set(p.path, { local: pose, assembly: p.pose })
    }
    updateHardware = hardware(model, c, parts, materials.palette())
    bounds.setFromObject(model)
    eye = bounds.getCenter(new T.Vector3())
    radius = Math.max(0.08, bounds.getSize(new T.Vector3()).length() / 2)
    if (bounds.isEmpty()) radius = 1
    const step = Math.pow(10, Math.round(Math.log10(radius / 5)))
    const grid = new T.GridHelper(step * 100, 100, 0x98b3ae, 0x779090)
    grid.material.transparent = true
    grid.material.opacity = trial ? 0.18 : 0.105
    floor.add(grid)
    const tile = mesh(
      floor,
      new T.PlaneGeometry(4000, 4000),
      trial
        ? new T.MeshStandardMaterial({ color: trial.site === 'water' ? 0x215a68 : 0x434949 })
        : materials.workbench(radius),
    )
    tile.rotation.x = -Math.PI / 2
    tile.position.y = -radius * 0.003
    floor.position.y = trial || bounds.isEmpty() ? 0 : bounds.min.y - 0.008 * radius
    if (trial) {
      grid.scale.setScalar(20 / step)
      scene.background = new T.Color(0xacc6c9)
      scene.fog = new T.FogExp2(0xacc6c9, 0.006)
      const paint = new T.MeshStandardMaterial({ color: 0xfce0a3 })
      const stripeGeo = new T.BoxGeometry(0.15, 0.04, 0.8)
      const stripes = new T.InstancedMesh(stripeGeo, paint, 51 * 2)
      stripes.receiveShadow = true
      const m = new T.Matrix4()
      let idx = 0
      for (let x = -10; x < 500; x += 10)
        for (const z of [-4, 4]) {
          m.makeTranslation(x, 0, z)
          stripes.setMatrixAt(idx++, m)
        }
      stripes.instanceMatrix.needsUpdate = true
      floor.add(stripes)
    } else {
      scene.background = null
      scene.fog = null
    }
    contact.plane.visible = !trial && !bounds.isEmpty()
    contact.place(eye.x, floor.position.y, eye.z, radius)
    const sc = sun.shadow.camera
    const span = radius * 1.6
    Object.assign(sc, {
      left: -span,
      right: span,
      bottom: -span,
      top: span,
      near: radius * 0.1,
      far: radius * 12,
    })
    sc.updateProjectionMatrix()
    if (reframe) frame()
    select(selected)
    if (xrayOn) xray(true)
  }
  function draw(dt: number, m?: E.MachineRuntime) {
    if (!dirty && !dt) return
    dirty = false
    if (m) {
      // Engines: the crank, flywheel and cam turn and the rods and pistons follow the crank angle.
      const placed = new Set<string>()
      m.engines.forEach((engine, i) => {
        for (const { path, pose } of E.crankMotion(engine, m.state.engines[i].angle)) {
          const g = parts.get(path),
            r = rest.get(path)
          if (!g || !r) continue
          const local = E.composePose(r.local, E.composePose(E.invertPose(r.assembly), pose))
          g.position.fromArray(local.position)
          g.quaternion.fromArray(local.quaternion)
          placed.add(path)
        }
      })
      for (const group of m.model.groups)
        for (const member of group.members) {
          if (placed.has(member.part)) continue
          const el = parts.get(member.part)!
          const type = m.compiled.byPath.get(member.part)!.spec.type
          if (
            !type.startsWith('dc-') &&
            !['petrol-engine', 'induction-motor', 'inverter-alternator', 'welding-dynamo'].includes(type)
          )
            el.rotateX(dt * m.state.omega[group.id] * member.sign)
        }
    }
    if (trial) {
      model.position.copy(trial.body.translation())
      model.quaternion.copy(trial.body.rotation())
      for (const [b, g] of branches) {
        const inv = model.quaternion.clone().invert()
        g.position.copy(b.translation()).sub(model.position).applyQuaternion(inv)
        g.quaternion.copy(b.rotation()).premultiply(inv)
      }
      if (trial.field) {
        model.position.x += trial.field.x
        model.position.z += trial.field.z
        const front = new T.Vector3(1, 0, 0).applyQuaternion(model.quaternion)
        const angle = Math.atan2(-front.x, -front.z)
        camera.position
          .sub(orbit.target)
          .applyAxisAngle(new T.Vector3(0, 1, 0), angle - heading)
          .add(orbit.target)
        heading = angle
      }
      // Follow the framed centre even if a kit was built away from the origin.
      const offset = eye.clone().applyQuaternion(model.quaternion).add(model.position).sub(eye)
      camera.position.sub(travel).add(offset)
      orbit.target.sub(travel).add(offset)
      travel.copy(offset)
    }
    updateHardware?.()
    sun.target.position.copy(eye).add(travel)
    sun.position.set(2, 4, 1).multiplyScalar(radius).add(sun.target.position)
    orbit.update()
    if (trial?.field) outdoors!.render(camera)
    else {
      if (contact.plane.visible) {
        // Parts come and go while building. Tag whatever is on the bench now.
        model.traverse((o) => o.layers.enable(contactLayer))
        contact.update(scene)
      }
      renderer.render(scene, camera)
    }
  }
  /** Editing is off while a test runs: parts can be picked to probe but not carried. */
  function editable(on: boolean) {
    editing = on
    if (!on && session && session.kind !== 'press') endSession(undefined, true)
    restMarks()
  }
  return { launch, build, select, frame, draw, xray, carryNew, editable }
}
