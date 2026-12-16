import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import * as E from '../engineering'
import { bolt, mesh, part } from './parts'
import type { Trial } from './trial'

export function viewport(
  host: HTMLElement,
  pick: (id: string, more: boolean) => void,
  move: (id: string, pose: E.Pose) => void,
) {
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
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(34, 1, 0.001, 2000)
  const pm = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment()
  scene.environment = pm.fromScene(room).texture
  scene.environmentIntensity = 0.72
  room.dispose()
  pm.dispose()
  scene.add(new T.HemisphereLight(0xe4f5fa, 0x685b48, 1.3))
  const sun = new T.DirectionalLight(0xffebd3, 2.7)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.bias = -0.00025
  scene.add(sun, sun.target)
  const orbit = new OrbitControls(camera, canvas)
  const gizmo = new TransformControls(camera, canvas)
  gizmo.setSize(0.75)
  scene.add(gizmo.getHelper())
  gizmo.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value
  })
  gizmo.addEventListener('mouseUp', () => {
    const o = gizmo.object
    if (o) queueMicrotask(() => move(o.name, E.pose(o.position.toArray(), o.quaternion.toArray())))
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
  const flex: (() => void)[] = []
  let heading = 0
  const nodes = new Map<string, T.Group>(),
    parts = new Map<string, T.Group>()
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
    invalidate()
    camera.aspect = host.clientWidth / host.clientHeight
    camera.updateProjectionMatrix()
    renderer.setSize(host.clientWidth, host.clientHeight)
  }
  new ResizeObserver(resize).observe(host)
  resize()
  const start = new T.Vector2()
  canvas.addEventListener('pointerdown', (e) => start.set(e.clientX, e.clientY))
  canvas.addEventListener('pointerup', (e) => {
    if (e.button || gizmo.axis || start.distanceTo(new T.Vector2(e.clientX, e.clientY)) > 4) return
    const r = canvas.getBoundingClientRect(),
      caster = new T.Raycaster()
    caster.setFromCamera(
      new T.Vector2(((e.clientX - r.left) * 2) / r.width - 1, 1 - ((e.clientY - r.top) * 2) / r.height),
      camera,
    )
    const hit = caster.intersectObjects([...parts.values()])[0]
    let obj: T.Object3D | null = hit?.object
    while (obj && !obj.userData.node) obj = obj.parent
    if (obj) pick(obj.userData.node, e.shiftKey)
  })
  function clear(root: T.Group) {
    root.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line) {
        o.geometry.dispose()
        o.material.dispose()
      }
    })
    root.clear()
  }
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
        if (o instanceof T.Mesh) o.material.emissive?.set(!trial && ids.includes(id) ? 0x49300c : 0)
      })
    }
    const target = nodes.get(ids[0])
    if (target && mode !== 'select' && !trial && ids.length === 1) {
      gizmo.setMode(mode)
      gizmo.attach(target)
    }
  }
  function build(a: E.Assembly, c: E.CompiledAssembly, reframe: boolean, run?: Trial) {
    gizmo.detach()
    trial = run
    const field = trial?.field
    renderer.toneMapping = field ? T.ACESFilmicToneMapping : T.NoToneMapping
    renderer.toneMappingExposure = field ? 0.93 : 1
    camera.fov = field ? 55 : 34
    camera.far = field ? 30000 : 2000
    orbit.maxPolarAngle = field ? Math.PI * 0.505 : Math.PI
    ;(field ? outdoors!.scene : scene).add(model)
    branches.clear()
    flex.length = 0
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
    clear(model)
    clear(floor)
    nodes.clear()
    parts.clear()
    camera.position.sub(travel)
    orbit.target.sub(travel)
    travel.set(0, 0, 0)
    model.position.setScalar(0)
    model.quaternion.identity()
    for (const n of a.nodes) {
      const obj = new T.Group()
      obj.name = n.id
      obj.position.fromArray(n.pose.position)
      obj.quaternion.fromArray(n.pose.quaternion)
      nodes.set(n.id, obj)
      model.add(obj)
    }
    for (const p of c.parts) {
      const id = p.path.split('/')[0],
        g = part(p.spec)
      const pose = run ? p.pose : E.composePose(E.invertPose(a.nodes.find((n) => n.id === id)!.pose), p.pose)
      g.position.fromArray(pose.position)
      g.quaternion.fromArray(pose.quaternion)
      g.userData.node = id
      ;(run ? branch(p.path) : nodes.get(id)!).add(g)
      parts.set(p.path, g)
    }
    for (const link of c.connections) {
      const port = (e: E.FlatEnd) => E.worldPort(c.byPath.get(e.part)!, e.port)
      const u = port(link.a),
        v = port(link.b)
      const hardware = link.source.fastener?.bolt.fastener
      if (hardware) {
        const side = E.dot(E.sub(u.position, v.position), u.normal) >= 0 ? 1 : -1
        const grip =
          ((u.port.gripMm ?? u.port.thicknessMm ?? 0) + (v.port.gripMm ?? v.port.thicknessMm ?? 0)) / 1000
        bolt(
          branch(link.a.part),
          u.position,
          E.scale(u.normal, side),
          hardware,
          u.port.seatM ?? (u.port.thicknessMm ?? 0) / 2000,
          grip,
        )
      } else if (['wire', 'signal', 'cable', 'belt', 'hose'].includes(link.behavior)) {
        const aa = new T.Vector3(...u.position),
          bb = new T.Vector3(...v.position)
        const first = branch(link.a.part),
          second = branch(link.b.part)
        const mid = aa.clone().lerp(bb, 0.5)
        mid.y += Math.min(0.11, aa.distanceTo(bb) * 0.12)
        const color =
          link.behavior === 'signal'
            ? 0x62dcbb
            : link.behavior !== 'wire'
              ? 0x596064
              : u.port.kind === 'wire-neg'
                ? 0x141617
                : 0xcb3521
        const line = mesh(
          first,
          new T.TubeGeometry(
            new T.CatmullRomCurve3([aa, mid, bb]),
            18,
            link.behavior === 'hose' ? 0.009 : 0.005,
            6,
          ),
          new T.MeshStandardMaterial({ color }),
        )
        if (first !== second) {
          // Deform the cable smoothly between the two moving terminals.
          const attr = line.geometry.attributes.position
          const rest = attr.clone()
          line.frustumCulled = false
          flex.push(() => {
            const delta = first.worldToLocal(second.localToWorld(bb.clone())).sub(bb)
            for (let i = 0; i < attr.count; i++) {
              const t = Math.floor(i / 7) / 18
              attr.setXYZ(
                i,
                rest.getX(i) + t * delta.x,
                rest.getY(i) + t * delta.y,
                rest.getZ(i) + t * delta.z,
              )
            }
            attr.needsUpdate = true
          })
        }
      }
    }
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
        : new T.ShadowMaterial({ opacity: 0.56 }),
    )
    tile.rotation.x = -Math.PI / 2
    tile.position.y = -radius * 0.003
    floor.position.y = trial || bounds.isEmpty() ? 0 : bounds.min.y - 0.008 * radius
    if (trial) {
      grid.scale.setScalar(20 / step)
      scene.background = new T.Color(0xacc6c9)
      scene.fog = new T.FogExp2(0xacc6c9, 0.006)
      const paint = new T.MeshStandardMaterial({ color: 0xfce0a3 })
      for (let x = -10; x < 500; x += 10)
        for (const z of [-4, 4]) mesh(floor, new T.BoxGeometry(0.15, 0.04, 0.8), paint, x, 0, z)
    } else {
      scene.background = null
      scene.fog = null
    }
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
  }
  function draw(dt: number, m?: E.MachineRuntime) {
    if (!dirty && !dt) return
    dirty = false
    if (m) {
      for (const group of m.model.groups)
        for (const member of group.members) {
          const el = parts.get(member.part)!
          const type = m.compiled.byPath.get(member.part)!.spec.type
          if (!type.startsWith('dc-')) el.rotateX(dt * m.state.omega[group.id] * member.sign)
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
      for (const update of flex) update()
      // Follow the framed centre even if a kit was built away from the origin.
      const offset = eye.clone().applyQuaternion(model.quaternion).add(model.position).sub(eye)
      camera.position.sub(travel).add(offset)
      orbit.target.sub(travel).add(offset)
      travel.copy(offset)
    }
    sun.target.position.copy(eye).add(travel)
    sun.position.set(2, 4, 1).multiplyScalar(radius).add(sun.target.position)
    orbit.update()
    if (trial?.field) outdoors!.render(camera)
    else renderer.render(scene, camera)
  }
  return { launch, build, select, frame, draw }
}
