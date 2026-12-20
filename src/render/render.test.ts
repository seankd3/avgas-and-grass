import * as T from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createPipeline, defaultQuality, quality } from './index'
import { createFrameQueue, setNativeResolution } from './gpu'
import { createPlanarReflection, depthRow } from './reflection'
import { batchCasters, casterLayer, configureShadow, earlyZLayer, snapSun } from './shadows'
import { plotCache, treeIndex } from './plots'
import { packPart, unpackPart } from './geometry'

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

it('keeps unused corners out of the build budget and refills them on a turn', () => {
  const cache = plotCache(1, (x, z) => [x, z])
  const seen: number[][] = []
  const visit = (plot: number[]) => seen.push(plot)
  cache(0, 0, visit, 2, (x, z) => x === 1 && z !== 0)
  expect(seen).toEqual([[1, -1], [1, 1]])
  seen.length = 0
  cache(0, 0, visit, 1, (x, z) => x === 1 && z >= 0)
  expect(seen).toEqual([[1, 0], [1, 1]])
  seen.length = 0
  cache(0, 0, visit, 0)
  expect(seen).toEqual([[1, -1], [1, 0], [1, 1]])
})

it('fills a relocated plot cache in batches and never visits a stale slot', () => {
  let built = 0
  const cache = plotCache(1, (x, z) => ({ x, z, id: ++built }))
  cache(0, 0, () => {})
  const visit = (budget?: number) => {
    const ids: number[] = []
    cache(-30, 60, ({ x, z, id }) => {
      expect(Math.abs(x + 30)).toBeLessThanOrEqual(1)
      expect(Math.abs(z - 60)).toBeLessThanOrEqual(1)
      ids.push(id)
    }, budget)
    return ids
  }
  expect(visit(2)).toEqual([10, 11])
  expect(visit(2)).toEqual([10, 11, 12, 13])
  expect(visit()).toHaveLength(9)
  expect(visit(0)).toEqual(visit())
  expect(built).toBe(18)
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
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, root, sun)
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

it.each([false, true])('clips the river mirror on the first draw and banking with reversed=%s', reversedDepthBuffer => {
  const mirror = createPlanarReflection(448, 252, true)
  expect(mirror.target.samples).toBe(1)
  const camera = new T.PerspectiveCamera(80, 1.6, 0.45, 30000)
  const scene = new T.Scene()
  const waterline: number[] = []
  // Exercise Three's actual first-draw projection setup without a GPU.
  const renderer = new WebGPURenderer({ reversedDepthBuffer, canvas: { width: 1, height: 1 } as HTMLCanvasElement }) as
    WebGPURenderer & { _updateCamera(camera: T.Camera, useXR: boolean): T.Camera }
  Object.assign(renderer, {
    getRenderTarget: () => null,
    setRenderTarget() {},
    render(_: T.Scene, reflected: T.PerspectiveCamera) {
      const before = reflected.projectionMatrix.clone()
      renderer._updateCamera(reflected, false)
      expect(reflected.projectionMatrix).toEqual(before)
      const depth = (y: number) => {
        const z = new T.Vector3(112, y, -2000).project(reflected).z
        return reversedDepthBuffer ? 1 - z : z
      }
      waterline.push(depth(0))
      expect(depth(20)).toBeGreaterThan(0)
      expect(depth(-20)).toBeLessThan(0)
    },
  })
  for (let i = 0; i < 24; i++) {
    if (i === 1) renderer._updateCamera(camera, false)
    camera.position.set(108, 45, -1727)
    camera.rotation.set(-0.19, i % 2 ? 0.2 : -0.27, Math.sin(i) * 0.38, 'YXZ')
    camera.updateMatrixWorld()
    mirror.advance()
    mirror.prepare(renderer, scene, camera)
  }
  expect(waterline).toHaveLength(24)
  for (const z of waterline) expect(z).toBeCloseTo(0.003, 7)
  mirror.dispose()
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
      if (!camera.layers.isEnabled(1)) return
      const near = scene.children.find(o => o instanceof T.DirectionalLight && o !== sun) as T.DirectionalLight
      readings.push([panel.matrixWorld.elements[14], camera.position.z, near.target.matrixWorld.elements[14],
        Number(sun.shadow.autoUpdate), sun.shadow.intensity])
      expect(near.shadow.autoUpdate).toBe(true)
      expect(near.shadow.camera.layers.isEnabled(casterLayer)).toBe(true)
      if (fail) throw new Error('lost context')
    },
  }
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, plane, sun)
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
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, new T.Group(), sun)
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
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, new T.Group(), sun)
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
      if (cam.layers.isEnabled(1)) nearUpdates.push(near.shadow.autoUpdate)
      else worldUpdates.push(sun.shadow.autoUpdate)
    },
  }
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, plane, sun)
  sun.position.set(50, 80, 40)
  for (let i = 0; i < 47; i++) pipeline.render(camera, false)
  // Frame 0 updates, frames 1..45 reuse cache, frame 46 refreshes periodically.
  expect(worldUpdates[0]).toBe(true)
  expect(worldUpdates.slice(1, 46).every((u) => u === false)).toBe(true)
  expect(worldUpdates[46]).toBe(true)
  // Moving the aircraft invalidates the cached world shadow immediately.
  plane.position.x = 1
  pipeline.render(camera, false)
  expect(worldUpdates[47]).toBe(true)
  // Steady airborne cockpit caches nearSun for 45 frames, then refreshes; banking invalidates immediately.
  plane.position.set(0, 4000, 0)
  for (let i = 0; i < 47; i++) pipeline.render(camera, true)
  expect(nearUpdates[0]).toBe(true)
  expect(nearUpdates.slice(1, 46).every((u) => u === false)).toBe(true)
  expect(nearUpdates[46]).toBe(true)
  plane.rotation.z = 0.05
  pipeline.render(camera, true)
  expect(nearUpdates[47]).toBe(true)
  // At rest, cranking turns the solid blades. At idle only the
  // translucent disc remains and the last blade shadow must vanish.
  plane.position.set(0, 0, 0)
  for (const angle of [0, 0.25, undefined, undefined]) {
    plane.userData.bladeShadowAngle = angle
    pipeline.render(camera, true)
  }
  expect(worldUpdates.slice(-4)).toEqual([true, true, true, false])
  expect(nearUpdates.slice(-4)).toEqual([true, true, true, false])
  pipeline.dispose()
  worldMap.dispose()
  nearMap.dispose()
})

it('preserves the mask and draws the cabin in native HDR before a single display transform', () => {
  const scene = new T.Scene(), plane = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(plane, sun, sun.target)
  const sky = new T.Color(0x668899)
  scene.background = sky
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, 0.045, 17000)
  let bound: T.RenderTarget | null = null
  const events: string[] = []
  const renderer = {
    autoClear: true,
    autoClearColor: true,
    autoClearDepth: true,
    toneMapping: T.ACESFilmicToneMapping,
    toneMappingExposure: 0.93,
    outputColorSpace: T.SRGBColorSpace,
    getDrawingBufferSize: (size: T.Vector2) => size.set(3456, 2160),
    getPixelRatio: () => 1.6,
    setRenderTarget: (target: T.RenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    clearDepth() {},
    shadowMap: {
      enabled: true,
      autoUpdate: true,
      needsUpdate: false,
    },
    render(obj: T.Object3D, cam: T.PerspectiveCamera) {
      if (obj instanceof T.Scene) {
        expect(obj.background).toBeNull()
        expect(obj.children).toBe(scene.children)
        expect(plane.parent).toBe(scene)
        expect(obj === scene).toBe(!cam.layers.isEnabled(1))
        expect(renderer.autoClear).toBe(Boolean(scene.overrideMaterial))
        if (cam.layers.isEnabled(1)) {
          const ndc = new T.Vector3(0, 0, -4).applyMatrix4(cam.projectionMatrix)
          expect(ndc.z).toBeGreaterThan(0)
          expect(ndc.z).toBeLessThan(0.0002)
        }
        const tag = scene.overrideMaterial ? 'earlyZ' : 'scene'
        events.push(`${tag}:${bound === null ? 'null' : 'offscreen'}:shadow=${renderer.shadowMap.enabled}`)
      } else {
        events.push(`post:${bound === null ? 'null' : 'offscreen'}`)
      }
    },
  }
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, plane, sun)
  pipeline.resize(1)
  pipeline.render(camera, true)
  expect(events).toEqual([
    'earlyZ:offscreen:shadow=false',
    'scene:offscreen:shadow=true',
    'scene:offscreen:shadow=true',
    'post:offscreen',
    'post:offscreen',
    'post:offscreen',
    'post:null',
  ])
  expect(scene.background).toBe(sky)
  expect(renderer.toneMapping).toBe(T.NoToneMapping)
  expect(renderer.outputColorSpace).toBe(T.LinearSRGBColorSpace)
  pipeline.setPostQuality('low')
  expect(renderer.toneMapping).toBe(T.ACESFilmicToneMapping)
  expect(renderer.outputColorSpace).toBe(T.SRGBColorSpace)
  expect(renderer.shadowMap.enabled).toBe(true)
  expect(renderer.autoClear).toBe(true)
  pipeline.dispose()
})

it('precompile warms exterior, cockpit and post targets and restores scene layers', async () => {
  const calls: string[] = []
  const prop = new T.Object3D()
  const exhaust = new T.Object3D()
  const tree = new T.Mesh()
  tree.userData.precompile = 'exterior'
  tree.visible = false
  const glove = new T.Mesh(undefined, new T.MeshBasicMaterial())
  glove.material.userData.precompile = 'cabin'
  glove.visible = false
  const strap = new T.Mesh(undefined, new T.MeshBasicMaterial())
  strap.material.userData.precompile = 'cabin'
  strap.frustumCulled = false
  prop.visible = exhaust.visible = false
  prop.userData.precompile = 'both'
  exhaust.userData.precompile = 'exterior'
  let cancelAfter = -1
  let device = new AbortController()
  const draws: number[] = []
  let warmTarget: T.RenderTarget | undefined
  let failDraw = false
  let rejectMask = false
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
    getRenderTarget: () => target,
    setRenderTarget: (rt: unknown) => {
      target = rt
    },
    render: (obj: T.Object3D, lens: T.Camera) => {
      warmTarget = target as T.RenderTarget
      expect(warmTarget.scissorTest).toBe(true)
      expect(warmTarget.scissor.toArray()).toEqual([0, 0, 1, 1])
      expect(warmTarget.viewport.toArray()).toEqual([0, 0, 640, 360])
      expect(obj.children).toBe(scene.children)
      expect(glove.visible).toBe(!lens.layers.isEnabled(0))
      expect(tree.visible).toBe(lens.layers.isEnabled(0))
      expect(renderer.shadowMap.enabled).toBe(!lens.layers.isEnabled(earlyZLayer))
      draws.push(lens.layers.mask)
      if (failDraw) throw new Error('warm-up draw failed')
    },
    compileAsync: async (obj: T.Object3D, lens: T.Camera) => {
      if (obj instanceof T.Scene) {
        expect(obj.children).toBe(scene.children)
        expect(obj === scene).toBe(!lens.layers.isEnabled(1))
        expect(prop.visible).toBe(true)
        expect(exhaust.visible).toBe(lens.layers.isEnabled(0))
        expect(tree.visible).toBe(lens.layers.isEnabled(0))
        expect(glove.visible).toBe(!lens.layers.isEnabled(0))
        expect(strap.visible).toBe(true)
        expect(tree.frustumCulled || glove.frustumCulled || strap.frustumCulled).toBe(false)
        if (lens.layers.isEnabled(earlyZLayer)) {
          expect(scene.overrideMaterial?.colorWrite).toBe(false)
          expect(renderer.shadowMap.enabled).toBe(false)
          if (rejectMask) throw new Error('mask compilation failed')
        } else {
          expect(scene.overrideMaterial).toBeNull()
          expect(renderer.shadowMap.enabled).toBe(true)
        }
      }
      calls.push(target ? 'rt' : 'null')
      if (calls.length === cancelAfter) device.abort()
    },
  } as unknown as WebGPURenderer
  const scene = new T.Scene()
  const aircraft = new T.Group()
  const rig = new T.Group()
  aircraft.add(prop, exhaust, strap, glove)
  scene.add(aircraft, rig, tree)
  const sun = new T.DirectionalLight()
  scene.add(sun, sun.target)
  const camera = new T.PerspectiveCamera()
  const pipeline = createPipeline(renderer, scene, aircraft, sun, quality.medium)
  pipeline.resize(1)
  pipeline.setViewModel(rig)
  const origMask = camera.layers.mask
  const origSunMask = sun.layers.mask
  await pipeline.precompile(camera)
  const phases = [1, 1 << earlyZLayer, 1 << 1]
  expect(draws).toEqual(phases)
  expect(warmTarget?.scissorTest).toBe(false)
  expect(warmTarget?.scissor.toArray()).toEqual([0, 0, 640, 360])
  expect(calls).toEqual(['rt', 'rt', 'rt', 'rt', 'rt', 'rt', 'null'])
  expect(prop.visible).toBe(false)
  expect(exhaust.visible).toBe(false)
  // Fail before any GPU work, between world passes and during post.
  for (cancelAfter = 0; cancelAfter < 7; cancelAfter++) {
    device = new AbortController()
    calls.length = 0
    draws.length = 0
    await pipeline.precompile(camera, () => {
      if (!cancelAfter) queueMicrotask(() => device.abort())
    }, device.signal)
    expect(calls).toHaveLength(cancelAfter)
    expect(draws).toEqual(phases.slice(0, Math.max(0, cancelAfter - 1)))
    expect(target).toBeNull()
    expect(scene.overrideMaterial).toBeNull()
    expect(renderer.shadowMap.enabled).toBe(true)
    expect(aircraft.layers.mask).toBe(1)
    expect(tree.visible || glove.visible || prop.visible || exhaust.visible).toBe(false)
  }
  failDraw = true
  await expect(pipeline.precompile(camera)).rejects.toThrow('warm-up draw failed')
  expect(warmTarget?.scissorTest).toBe(false)
  expect(warmTarget?.scissor.toArray()).toEqual([0, 0, 640, 360])
  expect(target).toBeNull()
  failDraw = false
  rejectMask = true
  await expect(pipeline.precompile(camera)).rejects.toThrow('mask compilation failed')
  expect(tree.visible || glove.visible).toBe(false)
  expect(tree.frustumCulled && glove.frustumCulled).toBe(true)
  expect(strap.visible).toBe(true)
  expect(strap.frustumCulled).toBe(false)
  expect(prop.visible).toBe(false)
  expect(exhaust.visible).toBe(false)
  expect(scene.overrideMaterial).toBeNull()
  expect(renderer.shadowMap.enabled).toBe(true)
  expect(target).toBeNull()
  expect(camera.layers.mask).toBe(origMask)
  expect(sun.layers.mask).toBe(origSunMask)
  expect(aircraft.layers.mask).toBe(1)
  expect(rig.layers.mask).toBe(1)
  pipeline.dispose()
})

it('locks exact 1:1 native resolution across 1.6x and 3.0x DPR without ever capping DPR', () => {
  let dpr = 0
  let cssW = 0
  let cssH = 0
  const stub = {
    setPixelRatio(r: number) { dpr = r },
    setSize(w: number, h: number) { cssW = w; cssH = h },
  }
  expect(setNativeResolution(stub, 2160, 1350, 1.6)).toEqual({ width: 3456, height: 2160, dpr: 1.6 })
  expect([cssW, cssH, dpr]).toEqual([2160, 1350, 1.6])
  expect(setNativeResolution(stub, 1280, 720, 3.0)).toEqual({ width: 3840, height: 2160, dpr: 3.0 })
  expect([cssW, cssH, dpr]).toEqual([1280, 720, 3.0])
})

it('shares shadowLayer and reflectLayer even on lights that already enable cabin, and preserves cabin on dispose', async () => {
  const scene = new T.Scene(), root = new T.Group(), sun = new T.DirectionalLight()
  const beam = new T.SpotLight()
  beam.layers.enable(1) // cabin already enabled before createPipeline (as in systems/lights.ts)
  const porch = new T.PointLight()
  porch.layers.enable(1) // cabin already enabled (as in career/office.ts)
  const hemi = new T.HemisphereLight()
  scene.add(root, sun, sun.target, beam, porch, hemi)
  const renderer = { autoClearColor: true, render() {} }
  const pipeline = createPipeline(renderer as unknown as WebGPURenderer, scene, root, sun)
  for (const l of [beam, porch, hemi]) {
    expect(l.layers.isEnabled(1)).toBe(true) // cabin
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
  expect(beam.layers.isEnabled(1)).toBe(true)
  expect(beam.layers.isEnabled(3)).toBe(false)
  expect(beam.layers.isEnabled(4)).toBe(false)
  expect(porch.layers.isEnabled(1)).toBe(true)
  expect(porch.layers.isEnabled(3)).toBe(false)
  expect(porch.layers.isEnabled(4)).toBe(false)
  expect(hemi.layers.mask).toBe(1)
})

it('bounds submitted work and draws the latest pose when the GPU catches up', async () => {
  const fences: { complete: () => void; fail: () => void }[] = []
  const render = createFrameQueue({
    onSubmittedWorkDone: () => new Promise<void>((complete, fail) => {
      fences.push({ complete, fail })
    }),
  })
  const seen: number[] = []
  const tick = (pose: number) => render(() => seen.push(pose))
  expect(tick(1)).toBe(true)
  expect(tick(2)).toBe(true)
  for (let i = 3; i < 120; i++) expect(tick(i)).toBe(false)
  expect(fences).toHaveLength(2)
  fences[0].complete()
  await Promise.resolve()
  expect(tick(120)).toBe(true)
  expect(tick(121)).toBe(false)
  fences[1].fail()
  await Promise.resolve()
  expect(tick(122)).toBe(true)
  expect(seen).toEqual([1, 2, 120, 122])
})
