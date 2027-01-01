import * as T from 'three'
import { expect, it } from 'vitest'
import { createPipeline, defaultQuality } from '../index'
import { weather } from '../../env/weather'
import { crownsMaterial } from '../../env/forest'
import { PlantWind } from '../../env/flora/wind'
import { velocity } from './velocity'
import { deckRecovery, shadeLift } from './index'
import { compile, hasCompiler } from '../shaderTest'

function setup(hdr = true, temporal = false, fsr = false, lines?: number) {
  const scene = new T.Scene(), aircraft = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(aircraft, sun, sun.target)
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, .045, 17000)
  camera.position.y = 500
  let bound: T.WebGLRenderTarget | null = null
  const draws: { target: T.WebGLRenderTarget | null; shader?: T.ShaderMaterial }[] = []
  const projections: T.Matrix4[] = []
  const renderer = {
    autoClearColor: true,
    extensions: { get: () => hdr },
    getContext: () => ({ getInternalformatParameter: () => new Int32Array([4, 2]) }),
    getDrawingBufferSize: (size: T.Vector2) => size.set(1729, 1081),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    render(object: T.Object3D) {
      camera.updateMatrixWorld()
      projections.push(camera.projectionMatrix.clone())
      draws.push({ target: bound, shader: object instanceof T.Mesh ? object.material : undefined })
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, aircraft, sun, { ...defaultQuality, temporal, fsr, lines })
  pipeline.resize(1)
  return { pipeline, draws, camera, renderer, projections, sun }
}

it('resolves world depth at half size before drawing native instruments, and frees targets on downgrade', () => {
  const { pipeline, draws, camera } = setup()
  pipeline.render(camera, true)
  const [world, contact, , , finish, cabin] = draws
  expect([world.target!.width, world.target!.height, world.target!.samples]).toEqual([1729, 1081, 2])
  expect([contact.target!.width, contact.target!.height]).toEqual([865, 541])
  expect(contact.shader!.uniforms.sceneDepth.value).toBe(world.target!.depthTexture)
  expect(finish.shader!.uniforms.clipPlanes.value.toArray()).toEqual([.45, 17000])
  expect(finish.shader!.uniforms.sunUV.value.toArray()).toEqual([.5, .5, 1])
  expect(finish.shader!.defines.MOTION).toBe(false)
  expect(finish.target).toBeNull()
  expect(cabin).toEqual({ target: null, shader: undefined })
  let freed = 0
  for (const d of draws) d.target?.addEventListener('dispose', () => freed++)
  pipeline.setPostQuality('low')
  expect(freed).toBe(4)
  draws.length = 0
  pipeline.render(camera, false)
  expect(draws).toEqual([{ target: null, shader: undefined }])
  pipeline.dispose()
})

it('resets shutter reprojection on cuts, resize and view changes, and disables glare outside', () => {
  const { pipeline, draws, camera } = setup()
  pipeline.setPostQuality('high', true)
  const identity = new T.Matrix4()
  function expose(cockpit: boolean) {
    draws.length = 0
    pipeline.render(camera, cockpit)
    const uniforms = draws[4].shader!.uniforms
    if (!cockpit) expect(uniforms.sunUV.value.z).toBe(0)
    return uniforms.previousClip.value.equals(identity)
  }
  expect(expose(false)).toBe(true)
  camera.position.x += .4
  expect(expose(false)).toBe(false)
  camera.position.x += 1000
  expect(expose(false)).toBe(true)
  expect(expose(true)).toBe(true)
  pipeline.resize(.75)
  expect(expose(true)).toBe(true)
  expect(draws[0].target!.samples).toBe(4)
  pipeline.dispose()
})

it('keeps the direct path on unsupported devices and restores the canvas after an interrupted HDR draw', () => {
  const direct = setup(false)
  direct.pipeline.render(direct.camera, true)
  expect(direct.draws.map(d => d.target)).toEqual([null, null])
  direct.pipeline.dispose()
  const { pipeline, camera, renderer } = setup()
  renderer.render = () => { throw new Error('draw failed') }
  expect(() => pipeline.render(camera, true)).toThrow('draw failed')
  expect(renderer.getRenderTarget()).toBeNull()
  expect(camera.near).toBe(.045)
  pipeline.dispose()
})

it.each([false, true])('limits both contact passes in snow (temporal = %s)', temporal => {
  const { pipeline, draws, camera } = setup(true, temporal)
  const { system } = weather(new T.Scene(), new T.Texture())
  pipeline.render(camera, false)
  const range = draws[1].shader!.uniforms.contactRange
  expect(range.value).toBe(130)
  const shaded = draws[4].shader!
  expect(shaded.uniforms.contactRange).toBe(range)
  expect(shaded.uniforms.contact.value).toBe(draws[1].target!.texture)
  expect(shaded.fragmentShader).toContain('1. - obscurance(')
  if (temporal) expect(draws[5].shader!.fragmentShader).not.toContain('obscurance(')
  camera.position.y = 55
  system.set('snow', 0)
  system.update(camera)
  pipeline.render(camera, false)
  expect(range.value).toBeGreaterThan(0)
  expect(range.value).toBeLessThan(system.visibility / 2)
  system.set('clear', 0)
  system.update(camera)
  pipeline.render(camera, false)
  expect(range.value).toBe(130)
  pipeline.dispose()
})

it('jitters only the temporal world and swaps native histories across continuous frames', () => {
  const { pipeline, camera, draws, projections } = setup(true, true)
  pipeline.resize(.5)
  camera.setViewOffset(1729, 1081, 31, 9, 1729, 1081)
  const p = camera.projectionMatrix.clone(), inverse = camera.projectionMatrixInverse.clone()
  function draw(cockpit = true) {
    projections.length = draws.length = 0
    pipeline.render(camera, cockpit)
    const [world, , , , history, finish] = draws
    expect([world.target!.width, world.target!.height, world.target!.samples]).toEqual([865, 541, 0])
    expect(world.target!.textures[1]).toBe(history.shader!.uniforms.motionData.value)
    expect(world.target!.textures[1].type).toBe(T.HalfFloatType)
    expect([history.target!.width, history.target!.height]).toEqual([1729, 1081])
    expect(history.target!.texture).toBe(finish.shader!.uniforms.frame.value)
    expect(history.target!.texture).not.toBe(history.shader!.uniforms.history.value)
    expect(camera.projectionMatrix.equals(p)).toBe(true)
    expect(camera.projectionMatrixInverse.equals(inverse)).toBe(true)
    expect(projections[0].elements[9]).not.toBe(p.elements[9])
    if (cockpit) {
      expect(projections[6].elements[8]).toBeCloseTo(p.elements[8], 12)
      expect(projections[6].elements[9]).toBeCloseTo(p.elements[9], 12)
      expect(draws[6].target).toBeNull()
    }
    return history.shader!.uniforms.valid.value
  }
  expect(draw()).toBe(false)
  const first = draws[4].target!.texture, offset = projections[0].elements[8]
  camera.position.x += .1
  expect(draw()).toBe(true)
  expect(draws[4].shader!.uniforms.history.value).toBe(first)
  expect(projections[0].elements[8]).not.toBe(offset)
  const last = new T.Vector4(0, 0, 10, 1).applyMatrix4(draws[4].shader!.uniforms.toPrevious.value)
  expect(last.x / last.w).toBeCloseTo(.1*p.elements[0]/10, 6)
  expect(draw(false)).toBe(false)
  expect(draw(false)).toBe(true)
  camera.position.z += 120
  expect(draw(false)).toBe(false)
  pipeline.resize(.5)
  expect(draw(false)).toBe(false)
  pipeline.dispose()
})

it('restores the projection and draw hook even when the world draw throws', () => {
  const { pipeline, camera, renderer } = setup(true, true)
  const projection = camera.projectionMatrix.clone()
  const before = () => {}
  Object.assign(renderer, { renderBufferDirect: before })
  renderer.render = () => { throw new Error('interrupted') }
  expect(() => pipeline.render(camera, false)).toThrow('interrupted')
  expect(camera.projectionMatrix.equals(projection)).toBe(true)
  expect(renderer.getRenderTarget()).toBeNull()
  expect(Reflect.get(renderer,'renderBufferDirect')).toBe(before)
  pipeline.dispose()
})

it('writes wind and card motion through the shared fog shader and restores reflection blending', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  weather(scene, new T.Texture()).system.update(camera)
  const wind = new PlantWind()
  const material = crownsMaterial({ color: new T.Texture(), relief: new T.Texture(), oblique: { color: new T.Texture(), relief: new T.Texture() } }, wind)
  const trees = new T.InstancedMesh(new T.PlaneGeometry(), material, 1)
  trees.matrixWorldAutoUpdate = false
  scene.add(trees)
  const fog = material.onBeforeCompile
  const source = { ...T.ShaderLib.basic, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  const renderer = {
    renderBufferDirect() {
      expect(material.blending).toBe(T.NoBlending)
      material.onBeforeCompile(source, renderer)
    },
  } as unknown as T.WebGLRenderer
  const eye = new T.Vector3(10, 40, 90)
  const motion = velocity(renderer, new T.Vector2(), new T.Vector2(), eye)
  motion.begin(camera, new T.Matrix4())
  renderer.renderBufferDirect(camera, scene, trees.geometry, material, trees, trees.geometry.groups[0])
  motion.end()
  expect(source.uniforms.plantAirBefore).toBe(wind.uniforms.plantAirBefore)
  expect(source.uniforms.taaEye.value).toBe(eye)
  expect(source.vertexShader).toMatch(/#define TEMPORAL_COVERAGE[^]*cardOffset\(normalize\(oldEye\)[^]*trunkSway\(plantAirBefore[^]*vec4\(priorCrown,/)
  expect(source.fragmentShader).toMatch(/diffuseColor.a <= rank[^]*wxIntegrate\(gl_FragColor.rgb[^]*taaLast.z\),-0.0150/)
  expect(material.blending).toBe(T.CustomBlending)
  expect(source.uniforms.taaPhase.value).toBe(-1)
  motion.dispose()
  expect(material.onBeforeCompile).toBe(fog)
})

it('recovers more shade under low sun and leaves moonlight alone', () => {
  const { pipeline, draws, camera, sun } = setup()
  function recovery(elevation: number, intensity: number) {
    sun.position.set(0, elevation, -115)
    sun.intensity = intensity
    draws.length = 0
    pipeline.render(camera, true)
    return draws[4].shader!.uniforms.shadeRecovery.value
  }
  const noon = recovery(115, 4)
  expect(noon).toBeGreaterThan(0)
  expect(recovery(8, 1)).toBeGreaterThan(noon)
  expect(recovery(8, .029 * 6)).toBe(0)
  pipeline.dispose()
  // The dark-adapted eye takes over as the sun goes, with no dip between the two.
  let last = shadeLift(1, .1, .05)
  for (let y = .05; y > -.3; y -= .01) {
    const lift = shadeLift(y > 0 ? 2 : 0, Math.max(0, y), y)
    expect(lift).toBeGreaterThan(1)
    expect(Math.abs(lift - last)).toBeLessThan(.5)
    last = lift
  }
})

it('recovers daytime shade below a rain deck without lifting night or clear air', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  const sky = clouds.volumetric
  system.clock.setTime(14)
  system.set('rain', 0)
  system.update(camera)
  const fill = deckRecovery(sky, 2)
  expect(system.sun.intensity).toBeLessThan(.18)
  expect(fill).toBeGreaterThan(1.65)
  expect(deckRecovery(sky, sky.deck.x + .5 * sky.deck.y)).toBeCloseTo(.5 * fill)
  expect(deckRecovery(sky, sky.deck.x + sky.deck.y)).toBe(0)
  system.clock.setTime(1)
  system.update(camera)
  expect(deckRecovery(sky, 2)).toBe(0)
  system.clock.setTime(14)
  system.set('clear', 0)
  system.update(camera)
  expect(deckRecovery(sky, 2)).toBe(0)
})

it('keeps the lines a full HD window has, and gives way only on larger ones', () => {
  const world = (lines?: number) => {
    const { pipeline } = setup(true, false, true, lines)
    pipeline.resize(0.5)
    const { height } = pipeline.worldInfo()
    pipeline.dispose()
    return height
  }
  expect(world()).toBe(541)
  expect(world(1080)).toBe(1080)
  expect(world(720)).toBe(720)
})

it('finishes once at world size, enlarges and sharpens, and skips the enlarging at full size', () => {
  const { pipeline, draws, camera } = setup(true, false, true)
  const passes = (scale: number) => {
    pipeline.resize(scale)
    draws.length = 0
    pipeline.render(camera, true)
    return draws.slice(4, -1).map((d) => (d.target ? [d.target.width, d.target.height] : null))
  }
  expect(passes(0.5)).toEqual([[865, 541], [1729, 1081], null])
  expect(passes(1)).toEqual([[1729, 1081], null])
  pipeline.dispose()
})

it.skipIf(!hasCompiler)('follows the nearest surface at an edge, but never through foliage', () => {
  const { pipeline, draws, camera } = setup(true, true)
  pipeline.render(camera, false)
  const resolve = draws[4].shader!.fragmentShader
  expect(compile(resolve, 'frag')).toBe('')
  expect(resolve).toMatch(/if \(!foliage\) \{[^]*distanceAt\(tap\)[^]*lead.w>=0./)
  // What is found there is still judged by this pixel's own depth, worked out before the search.
  expect(resolve.indexOf('float expected')).toBeLessThan(resolve.indexOf('nearUV'))
  pipeline.dispose()
})
