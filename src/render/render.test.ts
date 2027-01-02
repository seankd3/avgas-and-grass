import * as T from 'three'
import { expect, it } from 'vitest'
import { cabinLayer, createPipeline, defaultQuality, quality } from './index'
import { depthRow } from './reflection'
import { batchCasters, casterLayer, configureShadow, snapSun } from './shadows'
import { plotCache, treeIndex } from './plots'
import { packPart, unpackPart } from './geometry'
import { createQualityGovernor, SCALE_STEPS } from './qualityGovernor'

it('stabilizes the world grid and keeps the wing tips inside the airframe map', () => {
  const sun = new T.DirectionalLight()
  const direction = new T.Vector3(-1, 0.39, -0.58).normalize()
  const step = configureShadow(sun, defaultQuality.world, false)
  const axis = new T.Vector3().crossVectors(sun.shadow.camera.up, direction).normalize()
  for (const n of [-143100.4, -143100, -143099.6]) {
    sun.target.position.copy(axis).multiplyScalar(n * step)
    snapSun(sun, direction, step)
    expect(sun.target.position.dot(axis) / step).toBeCloseTo(-143100, 7)
    expect(sun.position.clone().sub(sun.target.position).normalize().distanceTo(direction)).toBeLessThan(1e-10)
  }
  expect(configureShadow(sun, defaultQuality.cockpit, true)).toBeLessThan(0.009)
  expect(sun.shadow.camera.right).toBeGreaterThan(Math.hypot(5.45, 1.3, 1))
})

it('retains overlapping ground plots, even around negative coordinates and teleports', () => {
  let built = 0
  const cache = plotCache(5, (x, z) => { built++; return [x, z] })
  for (const [x, total] of [[-1, 121], [0, 132], [0, 132], [900, 253]]) {
    const seen = new Set<string>()
    cache(x, 0, ([u, v]) => seen.add(u + '/' + v))
    expect(seen.size).toBe(121)
    expect(seen.has(x - 5 + '/-5')).toBe(true)
    expect(built).toBe(total)
  }
  const trees = [{ x: -32.1, z: 0 }, { x: 31.9, z: 0 }, { x: 960, z: 0 }]
  const found: typeof trees = []
  treeIndex([{ trees }])(0, 0, 48, (tree) => found.push(tree))
  expect(found).toEqual(trees.slice(0, 2))
})

it('transfers indexed coat geometry and bounds without reconstructing model vertices', () => {
  const source = new T.BoxGeometry()
  source.setAttribute('color', source.getAttribute('normal').clone())
  const transfer: Transferable[] = []
  const data = packPart(source, transfer)
  const copy = unpackPart(structuredClone(data, { transfer }))
  expect(source.index!.array.byteLength).toBe(0)
  expect(copy.index!.count).toBe(36)
  expect(copy.boundingSphere!.radius).toBeCloseTo(Math.sqrt(3) / 2)
})

it('isolates both passes, restores picking after a failed draw and releases the extra light', () => {
  const scene = new T.Scene(), root = new T.Group(), sun = new T.DirectionalLight()
  const ambient = new T.HemisphereLight(), camera = new T.PerspectiveCamera(84, 1.6, 0.045, 17000)
  const sky = new T.Color(0x445566)
  scene.background = sky
  scene.add(root, sun, sun.target, ambient)
  const frames: unknown[] = []
  const renderer = {
    autoClearColor: true,
    render() {
      frames.push([camera.near, camera.far, root.layers.test(camera.layers), this.autoClearColor])
      if (camera.near === 0.012) throw new Error('interrupted')
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, root, sun)
  const glass = new T.Mesh()
  root.add(glass)
  expect(() => pipeline.render(camera, true)).toThrow('interrupted')
  expect(scene.background).toBe(sky)
  expect(scene.matrixWorldAutoUpdate).toBe(true)
  expect(glass.layers.mask).toBe(1)
  pipeline.render(camera, false)
  expect(frames).toEqual([
    [0.45, 17000, false, true], [0.012, 8, true, false], [0.045, 17000, true, true],
  ])
  pipeline.dispose()
  expect(scene.children).toHaveLength(4)
  expect(ambient.layers.mask).toBe(1)
})

it('recovers perspective depth after the river clips the reflected camera obliquely', () => {
  const p = new T.PerspectiveCamera(84, 1.6, 0.45, 17000).projectionMatrix
  p.elements[2] = 0.2
  p.elements[6] = 0.7
  p.elements[10] = 0.35
  const row = depthRow(p, new T.Vector4())
  for (const distance of [1, 25, 5700]) {
    const clip = new T.Vector4(0.25, 0.3, -distance, 1).applyMatrix4(p)
    const ndc = clip.clone().divideScalar(clip.w)
    expect(row.dot(ndc) * clip.w).toBeCloseTo(1, 8)
  }
})

it('batches static depth by winding without duplicating colour draws or changing cutouts', () => {
  const body = new T.Group()
  for (const side of [T.FrontSide, T.DoubleSide] as const) {
    for (const x of [-2, 2]) {
      const mesh = new T.Mesh(new T.BoxGeometry().toNonIndexed().translate(x, 0, 0),
        new T.MeshStandardMaterial({ side }))
      mesh.castShadow = true
      body.add(mesh)
    }
  }
  const decal = new T.Mesh(new T.PlaneGeometry().toNonIndexed(), new T.MeshBasicMaterial({ alphaTest: 0.3 }))
  decal.castShadow = true
  body.add(decal)
  batchCasters(body)
  expect(decal.castShadow).toBe(true)
  expect(body.children.filter(o => o.layers.isEnabled(0))).toHaveLength(5)
  const proxies = body.children.filter(o => o.layers.isEnabled(casterLayer)) as T.Mesh[]
  expect(proxies).toHaveLength(2)
  for (const proxy of proxies) {
    expect(proxy.geometry.attributes.position.count).toBe(72)
    expect(proxy.geometry.boundingSphere!.radius).toBeGreaterThan(2.5)
    expect(proxy.castShadow).toBe(true)
  }
  expect(body.children.slice(0, 4).every(o => !o.castShadow)).toBe(true)
})

it('uses the current local cabin transform at altitude, restoring world space on failure and descent', () => {
  const scene = new T.Scene(), sun = new T.DirectionalLight(), camera = new T.PerspectiveCamera()
  const plane = new T.Group(), panel = new T.Mesh()
  plane.add(panel)
  panel.position.set(0, 0.5, -0.5)
  scene.add(sun, sun.target, plane)
  const map = new T.WebGLRenderTarget()
  sun.shadow.map = map
  const readings: number[][] = []
  let fail = true
  const renderer = {
    autoClearColor: true,
    render() {
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
      if (!camera.layers.isEnabled(cabinLayer)) return
      const near = scene.children.find(o => o instanceof T.DirectionalLight && o !== sun) as T.DirectionalLight
      readings.push([panel.matrixWorld.elements[14], camera.position.z, near.target.matrixWorld.elements[14],
        Number(sun.shadow.autoUpdate), sun.shadow.intensity])
      expect(near.shadow.autoUpdate).toBe(true)
      expect(near.shadow.camera.layers.isEnabled(casterLayer)).toBe(true)
      if (fail) throw new Error('lost context')
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, plane, sun)
  function move(z: number, y: number) {
    plane.position.set(0, y, z)
    camera.position.copy(plane.position)
    sun.target.position.copy(plane.position)
    sun.position.copy(plane.position).add(new T.Vector3(1, 2, 3))
    pipeline.render(camera, true)
  }
  expect(() => move(-19500, 4000)).toThrow('lost context')
  expect(camera.position.z).toBe(-19500)
  expect(panel.matrixWorld.elements[14]).toBe(-19500.5)
  fail = false
  move(-19700, 4000)
  move(22, 10)
  expect(readings).toEqual([[-0.5, 0, 0, 0, 0], [-0.5, 0, 0, 0, 0], [21.5, 22, 22, 1, 1]])
  pipeline.dispose()
  map.dispose()
})

it('clears world depth for the on-foot rig and reuses the sun shadow even after a failed frame', () => {
  const scene = new T.Scene(), rig = new T.Group(), hand = new T.Mesh(), sun = new T.DirectionalLight()
  const camera = new T.PerspectiveCamera(62, 16 / 9, 0.045, 17000)
  rig.add(hand)
  scene.add(rig, sun)
  const frames: unknown[] = []
  const renderer = {
    autoClearColor: true,
    render() {
      frames.push([camera.near, hand.layers.test(camera.layers), this.autoClearColor,
        sun.layers.test(camera.layers), sun.shadow.autoUpdate])
      if (!this.autoClearColor) throw new Error('interrupted')
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, new T.Group(), sun)
  pipeline.setViewModel(rig)
  expect(() => pipeline.render(camera, false)).toThrow('interrupted')
  expect(hand.layers.mask).toBe(1)
  expect(sun.layers.mask).toBe(1)
  rig.visible = false
  pipeline.render(camera, false)
  expect(frames).toEqual([
    [0.045, false, true, true, true], [0.012, true, false, true, false], [0.045, true, true, true, true],
  ])
  pipeline.dispose()
})

it('uses a separate foreground lens at world and binocular FOVs without touching the world projection', () => {
  const scene = new T.Scene(), sun = new T.DirectionalLight()
  const rig = Object.assign(new T.Group(), { viewFov: 52 })
  const world = new T.PerspectiveCamera(62, 16 / 9, 0.045, 17000)
  world.position.set(300, 400, 500)
  world.rotation.set(0.2, -0.7, 0)
  scene.add(sun, rig)
  const passes: number[] = []
  const renderer = {
    autoClearColor: true,
    render(_scene: T.Scene, lens: T.PerspectiveCamera) {
      passes.push(lens.fov)
      expect(lens === world).toBe(this.autoClearColor)
      expect(lens.position.equals(world.position)).toBe(true)
      expect(lens.quaternion.equals(world.quaternion)).toBe(true)
      expect(lens.aspect).toBe(world.aspect)
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, new T.Group(), sun)
  pipeline.setViewModel(rig)
  for (const fov of [62, 46, 8]) {
    world.fov = fov
    world.updateProjectionMatrix()
    const projection = world.projectionMatrix.clone()
    pipeline.render(world, false)
    expect(world.projectionMatrix.equals(projection)).toBe(true)
  }
  expect(passes).toEqual([62, 52, 46, 52, 8, 52])
  pipeline.dispose()
})

it('caches stationary world and cockpit shadow maps across frames and invalidates on motion', () => {
  const scene = new T.Scene(), sun = new T.DirectionalLight(), plane = new T.Group()
  const camera = new T.PerspectiveCamera(62, 16 / 9, 0.045, 17000)
  scene.add(sun, sun.target, plane)
  const worldMap = new T.WebGLRenderTarget(), nearMap = new T.WebGLRenderTarget()
  sun.shadow.map = worldMap
  const worldUpdates: boolean[] = [], nearUpdates: boolean[] = []
  const renderer = {
    autoClearColor: true,
    render(_s: T.Scene, cam: T.PerspectiveCamera) {
      const near = scene.children.find(o => o instanceof T.DirectionalLight && o !== sun) as T.DirectionalLight
      if (!near.shadow.map) near.shadow.map = nearMap
      if (cam.layers.isEnabled(cabinLayer)) nearUpdates.push(near.shadow.autoUpdate)
      else worldUpdates.push(sun.shadow.autoUpdate)
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, plane, sun)
  sun.position.set(50, 80, 40)
  for (let i = 0; i < 6; i++) pipeline.render(camera, false)
  // Frame 0 updates, frames 1..4 reuse cache, frame 5 refreshes periodically.
  expect(worldUpdates).toEqual([true, false, false, false, false, true])
  // Moving the aircraft invalidates the cached world shadow immediately.
  plane.position.x = 1
  pipeline.render(camera, false)
  expect(worldUpdates[6]).toBe(true)
  // Steady airborne cockpit caches nearSun for 3 frames, then refreshes; banking invalidates immediately.
  plane.position.set(0, 4000, 0)
  for (let i = 0; i < 5; i++) pipeline.render(camera, true)
  expect(nearUpdates).toEqual([true, false, false, false, true])
  plane.rotation.z = 0.05
  pipeline.render(camera, true)
  expect(nearUpdates[5]).toBe(true)
  pipeline.dispose()
  worldMap.dispose()
  nearMap.dispose()
})

it('renders the cockpit shadow before postFinish so postFinish and cabin share one default-FBO pass', () => {
  const scene = new T.Scene(), plane = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(plane, sun, sun.target)
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, 0.045, 17000)
  let bound: T.WebGLRenderTarget | null = null
  const events: string[] = []
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    extensions: { get: () => true },
    getContext: () => ({ getInternalformatParameter: () => new Int32Array([4, 2]) }),
    getDrawingBufferSize: (size: T.Vector2) => size.set(1920, 1080),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    shadowMap: {
      enabled: true,
      autoUpdate: true,
      needsUpdate: false,
    },
    render(obj: T.Object3D, cam?: T.Camera) {
      if (obj === scene) {
        const tag = cam?.layers.isEnabled(4) ? 'shadowOnly' : 'scene'
        events.push(`${tag}:${bound === null ? 'null' : 'offscreen'}:shadowAuto=${renderer.shadowMap.autoUpdate}:clear=${renderer.autoClear}`)
      } else {
        events.push(`post:${bound === null ? 'null' : 'offscreen'}`)
      }
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, plane, sun)
  pipeline.resize(1)
  pipeline.render(camera, true)
  expect(events).toEqual([
    'scene:offscreen:shadowAuto=true:clear=true',
    'shadowOnly:null:shadowAuto=true:clear=false',
    'post:offscreen',
    'post:offscreen',
    'post:offscreen',
    'post:null',
    'scene:null:shadowAuto=false:clear=true',
  ])
  expect(renderer.shadowMap.autoUpdate).toBe(true)
  expect(renderer.autoClear).toBe(true)
  pipeline.dispose()
})

it('precompile warms world, cabin, and hands shader passes and restores all state', async () => {
  const calls: string[] = []
  let target: unknown = null
  const renderer = {
    outputColorSpace: '',
    toneMapping: 0,
    toneMappingExposure: 1,
    autoClear: true,
    autoClearColor: true,
    shadowMap: { enabled: true, autoUpdate: true },
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v: T.Vector2) => v.set(640, 360),
    getViewport: (v: T.Vector4) => v.set(0, 0, 640, 360),
    setViewport: () => {},
    getRenderTarget: () => target,
    setRenderTarget: (rt: unknown) => {
      target = rt
    },
    extensions: { get: () => null },
    render: () => {},
    compileAsync: async (obj: T.Object3D, cam: T.Camera, tgt?: T.Scene) => {
      calls.push(`${obj.name || obj.type}:layer=${cam.layers.mask}:tgt=${tgt ? 'scene' : 'self'}:rt=${target ? 'rt' : 'null'}`)
    },
  } as unknown as T.WebGLRenderer
  const scene = new T.Scene()
  scene.name = 'scene'
  const aircraft = new T.Group()
  aircraft.name = 'aircraft'
  const rig = new T.Group()
  rig.name = 'rig'
  scene.add(aircraft, rig)
  const sun = new T.DirectionalLight()
  scene.add(sun, sun.target)
  const camera = new T.PerspectiveCamera()
  const pipeline = createPipeline(renderer, scene, aircraft, sun, quality.low)
  pipeline.setViewModel(rig)
  const origMask = camera.layers.mask
  const origSunMask = sun.layers.mask
  await pipeline.precompile(camera)
  const cabinMask = 1 << cabinLayer
  expect(calls).toEqual([
    'scene:layer=1:tgt=self:rt=null',
    `aircraft:layer=${cabinMask}:tgt=scene:rt=null`,
    `rig:layer=${cabinMask}:tgt=scene:rt=null`,
    `rig:layer=${cabinMask}:tgt=scene:rt=null`,
  ])
  expect(camera.layers.mask).toBe(origMask)
  expect(sun.layers.mask).toBe(origSunMask)
  expect(aircraft.layers.mask).toBe(1)
  expect(rig.layers.mask).toBe(1)
  pipeline.dispose()
})

it('ignores isolated GPU spikes, demotes under sustained load, and applies promotion hysteresis', () => {
  const changes: number[] = []
  const gov = createQualityGovernor((s) => changes.push(s), {
    windowFrames: 20,
    settleMs: 0,
  })
  // Isolated spikes (20% of window) must not change scale (p75 stays below targetHighMs).
  for (let i = 0; i < 40; i++) gov.observe(i % 5 === 0 ? 25 : 8, 16)
  expect(changes).toEqual([])
  expect(gov.status().scale).toBe(1)
  // Two sustained overloaded windows step down once and engage settle cooldown.
  for (let i = 0; i < 40; i++) gov.observe(15, 16)
  expect(changes).toEqual([SCALE_STEPS[SCALE_STEPS.length - 2]])
  // Immediately after demotion, settleMs blocks rapid oscillation; even after settle,
  // returning to the failed tier requires 12 clean headroom windows (3x normal).
  for (let i = 0; i < 50; i++) gov.observe(6, 100) // clears 4000 ms settle
  const beforePromo = changes.length
  for (let i = 0; i < 20 * 11; i++) gov.observe(6, 16)
  expect(changes.length).toBe(beforePromo)
  for (let i = 0; i < 20; i++) gov.observe(6, 16)
  expect(changes[changes.length - 1]).toBe(1)
  // Extreme sustained overload (>180 ms) still demotes cleanly rather than being dropped.
  for (let i = 0; i < 60; i++) gov.observe(220, 100)
  for (let i = 0; i < 20; i++) gov.observe(220, 16)
  expect(gov.status().scale).toBe(SCALE_STEPS[SCALE_STEPS.length - 2])
})

it('keeps a lower resolution only where it made the frame cheaper', () => {
  const run = (cost: (scale: number, frame: number) => number, frames = 2000) => {
    const gov = createQualityGovernor(() => {}, { windowFrames: 20, settleMs: 0 })
    let drops = 0, last = 1
    for (let i = 0; i < frames; i++) {
      gov.observe(cost(gov.status().scale, i), 100)
      if (gov.status().scale < last) drops++
      last = gov.status().scale
    }
    return { scale: gov.status().scale, drops }
  }
  // Pixels cost the time: stays reduced. Something else does: one try, then full resolution.
  expect(run((scale) => 4 + 16 * scale * scale).scale).toBeLessThan(1)
  expect(run(() => 16)).toEqual({ scale: 1, drops: 1 })
  // Tried again once the load is a different one, and kept if it helps this time.
  const later = run((scale, i) => (i < 1000 ? 16 : 6 + 20 * scale * scale))
  expect(later.scale).toBeLessThan(1)
})

it('shares shadowLayer and reflectLayer even on lights that already enable cabin, and preserves cabin on dispose', async () => {
  const scene = new T.Scene(), root = new T.Group(), sun = new T.DirectionalLight()
  const beam = new T.SpotLight()
  beam.layers.enable(cabinLayer) // cabin already enabled before createPipeline (as in systems/lights.ts)
  const porch = new T.PointLight()
  porch.layers.enable(cabinLayer)
  const hemi = new T.HemisphereLight()
  scene.add(root, sun, sun.target, beam, porch, hemi)
  const renderer = { autoClearColor: true, render() {} }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, root, sun)
  for (const l of [beam, porch, hemi]) {
    expect(l.layers.isEnabled(cabinLayer)).toBe(true) // cabin
    expect(l.layers.isEnabled(1)).toBe(false) // WebXR left eye reserved
    expect(l.layers.isEnabled(2)).toBe(false) // WebXR right eye reserved
    expect(l.layers.isEnabled(3)).toBe(true) // reflectLayer
    expect(l.layers.isEnabled(4)).toBe(true) // shadowLayer
  }
  const lateGroup = new T.Group()
  scene.add(lateGroup)
  const lateLight = new T.PointLight()
  lateGroup.add(lateLight)
  pipeline.dispose()
  await Promise.resolve()
  expect(lateLight.layers.mask).toBe(1)
  expect(beam.layers.isEnabled(cabinLayer)).toBe(true)
  expect(beam.layers.isEnabled(3)).toBe(false)
  expect(beam.layers.isEnabled(4)).toBe(false)
  expect(porch.layers.isEnabled(cabinLayer)).toBe(true)
  expect(porch.layers.isEnabled(3)).toBe(false)
  expect(porch.layers.isEnabled(4)).toBe(false)
  expect(hemi.layers.mask).toBe(1)
})

it('prunes unrelated world roots during cabin and airborne cockpit-shadow passes and restores scene.children on throw', () => {
  const scene = new T.Scene(), plane = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  const world = new T.Group(), office = new T.Group(), porch = new T.PointLight(), hemi = new T.HemisphereLight()
  porch.layers.enable(cabinLayer)
  office.add(porch)
  scene.add(world, office, plane, sun, sun.target, hemi)
  sun.position.set(0, 80, 40)
  const camera = new T.PerspectiveCamera(72, 1.6, 0.045, 17000)
  let fail = false
  const seen: Record<string, boolean>[] = []
  let bound: T.WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    extensions: { get: () => true },
    getContext: () => ({ getInternalformatParameter: () => new Int32Array([4, 2]) }),
    getDrawingBufferSize: (size: T.Vector2) => size.set(1920, 1080),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    render(obj: T.Object3D, cam?: T.Camera) {
      if (obj !== scene) return
      seen.push({
        isShadow: Boolean(cam?.layers.isEnabled(4)),
        isCabin: Boolean(cam?.layers.isEnabled(cabinLayer)),
        hasWorld: scene.children.includes(world),
        hasPlane: scene.children.includes(plane),
        hasOffice: scene.children.includes(office),
        hasHemi: scene.children.includes(hemi),
      })
      if (fail && cam?.layers.isEnabled(cabinLayer)) throw new Error('cabin boom')
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, plane, sun)
  pipeline.resize(1)
  // On ground: world pass sees world, ground shadowOnly pass keeps world, cabin pass prunes world.
  pipeline.render(camera, true)
  expect(seen).toEqual([
    { isShadow: false, isCabin: false, hasWorld: true, hasPlane: true, hasOffice: true, hasHemi: true },
    { isShadow: true, isCabin: false, hasWorld: true, hasPlane: true, hasOffice: true, hasHemi: true },
    { isShadow: false, isCabin: true, hasWorld: false, hasPlane: true, hasOffice: true, hasHemi: true },
  ])
  // Airborne (>80m): both shadowOnly and cabin passes prune world.
  seen.length = 0
  plane.position.set(0, 4000, 0)
  pipeline.render(camera, true)
  expect(seen).toEqual([
    { isShadow: false, isCabin: false, hasWorld: true, hasPlane: true, hasOffice: true, hasHemi: true },
    { isShadow: true, isCabin: false, hasWorld: false, hasPlane: true, hasOffice: true, hasHemi: true },
    { isShadow: false, isCabin: true, hasWorld: false, hasPlane: true, hasOffice: true, hasHemi: true },
  ])
  // Throw inside cabin pass still restores full scene.children.
  fail = true
  expect(() => pipeline.render(camera, true)).toThrow('cabin boom')
  expect(scene.children.includes(world)).toBe(true)
  pipeline.dispose()
})

it('renders stereo XR directly to the XR target, disables xr for prep, keeps near/far fixed, and rebases xrRig airborne', () => {
  const scene = new T.Scene(), plane = new T.Group(), panel = new T.Mesh(), sun = new T.DirectionalLight(0xffffff, 4)
  plane.add(panel)
  panel.position.set(0, 0.5, -0.5)
  plane.position.set(0, 4000, -19500)
  const xrRig = new T.Group()
  xrRig.position.copy(plane.position)
  const xrCamera = new T.PerspectiveCamera(90, 1, 0.045, 26000)
  xrRig.add(xrCamera)
  scene.add(plane, sun, sun.target, xrRig)
  const worldCamera = new T.PerspectiveCamera(72, 1.6, 0.045, 26000)
  worldCamera.position.copy(plane.position)
  const xrTarget = Object.assign(new T.WebGLRenderTarget(1, 1), { isXRRenderTarget: true })
  let bound: T.WebGLRenderTarget | null = xrTarget
  const events: string[] = []
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    xr: { enabled: false, isPresenting: true },
    extensions: { get: () => true },
    getContext: () => ({ getInternalformatParameter: () => new Int32Array([4, 2]) }),
    getDrawingBufferSize: (size: T.Vector2) => size.set(1920, 1080),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    render(obj: T.Object3D, cam: T.PerspectiveCamera) {
      if (obj !== scene) {
        events.push('post')
        return
      }
      events.push(
        `scene:xr=${renderer.xr.enabled}:rt=${bound === xrTarget ? 'xr' : 'other'}:near=${cam.near}:far=${cam.far}:cabin=${cam.layers.isEnabled(cabinLayer)}:rigZ=${Math.round(xrRig.position.z)}:panelZ=${panel.matrixWorld.elements[14]}`,
      )
    },
  }
  let reflectionXrEnabled: boolean | undefined
  const prepareReflection = (r: T.WebGLRenderer) => {
    reflectionXrEnabled = r.xr.enabled
    r.setRenderTarget(null) // Simulate an offscreen pass unbinding the XR target
  }
  const pipeline = createPipeline(
    renderer as unknown as T.WebGLRenderer,
    scene,
    plane,
    sun,
    defaultQuality,
    prepareReflection,
  )
  pipeline.resize(1)
  pipeline.render(worldCamera, true, undefined, { rig: xrRig, camera: xrCamera })
  expect(reflectionXrEnabled).toBe(false)
  expect(events).toEqual([
    'scene:xr=true:rt=xr:near=0.045:far=26000:cabin=false:rigZ=-19500:panelZ=-19500.5',
    'scene:xr=true:rt=xr:near=0.045:far=26000:cabin=true:rigZ=0:panelZ=-0.5',
  ])
  expect(xrRig.position.z).toBe(-19500)
  expect(panel.matrixWorld.elements[14]).toBe(-19500.5)
  expect(bound).toBe(xrTarget)
  expect(renderer.xr.enabled).toBe(false)
  pipeline.dispose()
  xrTarget.dispose()
})

it('refreshes water reflections on a bounded cadence in continuous low-altitude XR flight without clumping shadows', () => {
  const scene = new T.Scene(), plane = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  const xrRig = new T.Group()
  const xrCamera = new T.PerspectiveCamera(90, 1, 0.045, 24000)
  xrRig.add(xrCamera)
  scene.add(plane, sun, sun.target, xrRig)
  const worldCamera = new T.PerspectiveCamera(72, 1.6, 0.045, 24000)
  const xrTarget = Object.assign(new T.WebGLRenderTarget(1, 1), { isXRRenderTarget: true })
  const worldMap = new T.WebGLRenderTarget(1, 1)
  const nearMap = new T.WebGLRenderTarget(1, 1)
  let bound: T.WebGLRenderTarget | null = null
  let frameIndex = -1
  const worldFrames: number[] = []
  const nearFrames: number[] = []
  const reflectionFrames: number[] = []
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    xr: { enabled: false, isPresenting: false },
    shadowMap: { enabled: true, autoUpdate: true },
    getDrawingBufferSize: (size: T.Vector2) => size.set(1280, 720),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    render(_obj: T.Object3D, cam: T.PerspectiveCamera) {
      const near = scene.children.find((o) => o instanceof T.DirectionalLight && o !== sun) as T.DirectionalLight
      if (cam.layers.isEnabled(cabinLayer)) {
        if (near.shadow.autoUpdate) {
          nearFrames.push(frameIndex)
          near.shadow.map = nearMap
        }
      } else if (sun.shadow.autoUpdate) {
        worldFrames.push(frameIndex)
        sun.shadow.map = worldMap
      }
    },
  }
  const pipeline = createPipeline(
    renderer as unknown as T.WebGLRenderer,
    scene,
    plane,
    sun,
    quality.low,
    (r) => {
      expect(r.xr.enabled).toBe(false)
      reflectionFrames.push(frameIndex)
    },
  )

  // Warm flat pass creates shadow maps and runs initial reflection.
  plane.position.set(0, 20, 0)
  sun.target.position.copy(plane.position)
  sun.position.copy(plane.position).add(new T.Vector3(20, 90, 30))
  pipeline.render(worldCamera, true)
  expect(reflectionFrames).toEqual([-1])
  worldFrames.length = nearFrames.length = reflectionFrames.length = 0

  // Continuous low-altitude XR motion (12-20 m AGL) with shadowStride = 2, reflectionCadence = 18.
  renderer.xr.isPresenting = true
  bound = xrTarget
  for (frameIndex = 0; frameIndex < 120; frameIndex++) {
    plane.position.set(frameIndex * 0.25, 20, 0)
    sun.target.position.copy(plane.position)
    sun.position.copy(plane.position).add(new T.Vector3(20, 90, 30))
    pipeline.render(worldCamera, true, undefined, {
      rig: xrRig,
      camera: xrCamera,
      shadowStride: 2,
      reflectionCadence: 18,
    })
  }

  // Water refreshes on a bounded cadence (never starved) and never clumps with either shadow pass.
  expect(reflectionFrames.length).toBeGreaterThanOrEqual(6)
  const worldSet = new Set(worldFrames)
  const nearSet = new Set(nearFrames)
  expect(worldFrames.filter((f) => nearSet.has(f))).toEqual([])
  expect(reflectionFrames.filter((f) => worldSet.has(f) || nearSet.has(f))).toEqual([])

  pipeline.dispose()
  xrTarget.dispose()
  worldMap.dispose()
  nearMap.dispose()
})
