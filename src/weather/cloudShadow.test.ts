import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { cabinLighting } from '../cockpit/lighting'
import { branchMaterial } from '../env/forest'
import { weather } from '../env/weather'
import { fragmentShader, vertexShader } from '../env/water/shader'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { shadowSampling } from './cloudShadow'
import { cloudField, cloudRank, showerShare } from './cloudField'
import { fallLag, rainSpeed, snowSpeed } from './fall'

function setup() {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  system.update(camera)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as
    T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  const draws: { target: T.WebGLRenderTarget; material: T.ShaderMaterial; geometry: T.BufferGeometry }[] = []
  let target: T.WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget: (next: T.WebGLRenderTarget | null) => { target = next },
    render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
      // The land's shadow on itself shares this pass and has its own tests.
      if (mesh.material.uniforms?.land) return
      draws.push({ target: target!, material: mesh.material, geometry: mesh.geometry })
    },
  } as unknown as T.WebGLRenderer
  const volume = clouds.volumetric
  const render = () => volume.renderShadow(renderer, camera)
  render()
  return { scene, sky, system, volume, camera, draws, render, renderer }
}

it('follows a low sun all the way to the cloud that shades the ground', () => {
  const rise = shaderFunction(shadowSampling, 'wxRise'), edge = shaderFunction(shadowSampling, 'wxEdge')
  expect(rise(-200, 0.5)).toBe(0)
  const eye = new T.Vector3(420, 350, 200), ray = new T.Vector3(-100, -50, 80)
  const sun = new T.Vector3(.8, .6, 0), world = eye.add(ray)
  expect(world.addScaledVector(sun, rise(1200 - world.y, sun.y)).toArray()).toEqual([1520, 1200, 280])
  // At 6 degrees the beam that reaches the runway came through a cloud 14 km away, not 8.
  const low = new T.Vector3(Math.cos(6 * Math.PI / 180), Math.sin(6 * Math.PI / 180), 0)
  expect(low.x * rise(1480, low.y)).toBeCloseTo(1480 / Math.tan(6 * Math.PI / 180), 3)
  expect([edge(.38), edge(.43), edge(.48), edge(.9)]).toEqual([1, .5, 0, 0])
  // The map is centred on that cloud, so the ground at the pilot's feet is never past its edge.
  const { sky, system, camera, render } = setup()
  system.clock.sun.copy(low)
  camera.position.set(0, 0, 0)
  render()
  const origin = sky.material.uniforms.wxShadowOrigin.value as T.Vector4
  expect(Math.abs(low.x * rise(system.conditions.base, low.y) - origin.x)).toBeLessThan(100)
  sky.material.dispose()
})

it('casts the shadow of the same field it draws', () => {
  const { draws, sky } = setup()
  expect(draws[0].material.fragmentShader).toContain(cloudField)
  expect(sky.material.fragmentShader).toContain(cloudField)
  expect(draws[0].material.uniforms.wxCells).toBe(sky.material.uniforms.wxCells)
  sky.material.dispose()
})

it('keeps dry clear air clean and traces each phase back to its moving cloud', () => {
  const { system, camera, sky, volume, renderer, draws } = setup()
  const fall = sky.material.uniforms.wxFall.value as T.Vector4
  expect(fall.z).toBe(0)
  system.set('rain', 0)
  system.update(camera)
  expect(fall.z).toBe(1)
  expect([fall.x, fall.y]).toEqual([6, 8])
  const depth = new T.DepthTexture(800, 600)
  volume.renderScene(renderer, camera, depth, 800, 600)
  expect(volume.slabRel.x).toBeLessThan(0)
  const scene = draws[1].material.fragmentShader
  const distance = shaderFunction(scene, 'wxLayerDistance')
  // A clear gap, rain without a deck, then 40% rain in front of an opaque cloud.
  expect(distance(-1, 1, 0, 0)).toBe(-1)
  expect(distance(-1, 1, .4 * 600, .4)).toBeCloseTo(600)
  expect(distance(1600, 0, .4 * 600, .4)).toBeCloseTo(1200)
  expect(distance(1600, 0, 300, 1)).toBeCloseTo(300)
  const lag = shaderFunction(scene, 'wxLag')
  const drift = sky.material.uniforms.wxDrift.value
  const source = shaderFunction(scene, 'wxSource', { wxDrift: drift })
  const c = system.conditions
  system.set({ rain: .5, snow: .5, base: 830, depth: 1150 }, 0)
  system.driftX = -260
  system.driftZ = 470
  system.update(camera)
  for (const y of [0, 120, 600, 830, 930]) {
    const behind = lag(c.base, c.depth, y)
    expect(behind).toBeCloseTo(fallLag(c, y), 6)
    const p = { x: 350, y, z: -130 }
    const air = system.sample(p)
    const drop = source(p, fall, behind, rainSpeed), flake = source(p, fall, behind, snowSpeed)
    expect(air.rain).toBeCloseTo(.5 * showerShare(cloudRank(drop.x, drop.y)), 7)
    expect(air.snow).toBeCloseTo(.5 * showerShare(cloudRank(flake.x, flake.y)), 7)
    if (y === 120) {
      const origin = p.x - drift.x
      expect(drop.x).toBeGreaterThan(origin)
      expect(flake.x - origin).toBeCloseTo((drop.x - origin) * 9 / 1.4, 5)
      console.log('120 m altitude, horizontal lag behind cloud in m (rain / snow)', behind * 10 / rainSpeed, behind * 10 / snowSpeed)
    }
    if (y >= c.base) expect(behind).toBe(0)
  }
  expect(scene).toContain('forwardLight=wxFall.w*smoothstep(.50,.97,mu)')
  expect(sky.material.fragmentShader).not.toContain('wxValley')
  depth.dispose()
  sky.material.dispose()
})

it('keeps basin mist below a clear sky, then skips the terrain pass in dry air', () => {
  const { system, sky, volume, camera, renderer, draws } = setup()
  const depth = new T.DepthTexture(800, 600)
  system.set({ cover: 0, mist: .18, wx: 0, wz: 0 }, 0)
  system.clock.setTime(8.3)
  system.update(camera)
  const u = sky.material.uniforms
  expect(u.wxPooling.value).toBeGreaterThan(.5)
  volume.renderSky(renderer, camera, 800, 600)
  const start = draws.length
  expect(volume.renderScene(renderer, camera, depth, 800, 600)).toBe(true)
  const scene = draws[start].material.uniforms
  expect(scene.wxMinBound.value).toBe(0)
  expect(scene.wxHeight.value).toBeInstanceOf(T.DataTexture)
  expect(scene.wxHeight).toBe(u.wxHeight)
  expect(scene.wxHeightMiddle).toBe(u.wxHeightMiddle)
  system.clock.setTime(14)
  system.update(camera)
  expect(u.wxPooling.value).toBe(0)
  expect(volume.renderScene(renderer, camera, depth, 800, 600)).toBe(false)
  depth.dispose()
  sky.material.dispose()
})

it('reuses snapped map texels and releases the target, material and shared quad with the dome', () => {
  const { render, camera, renderer, sky, draws, system } = setup()
  const { target, material, geometry } = draws[0]
  expect([target.width, target.height, target.depthBuffer]).toEqual([256, 256, false])
  expect(sky.material.uniforms.wxCloudShadow.value).toBe(target.texture)
  camera.position.x = 100
  render()
  expect(draws).toHaveLength(1)
  camera.position.x = 630
  render()
  // Whole 125 m texels, centred where the sunbeam to the camera meets the cloud base.
  const origin = material.uniforms.wxShadowOrigin.value as T.Vector4, { sun } = system.clock
  const centre = 630 + sun.x * system.conditions.base / Math.max(.05, sun.y)
  expect(Math.abs(origin.x % 125)).toBe(0)
  expect(Math.abs(origin.x - centre)).toBeLessThanOrEqual(62.5)
  system.set('overcast', 0)
  system.update(camera)
  render()
  expect(draws).toHaveLength(3)
  system.time += .17
  system.update(camera)
  render()
  expect(draws).toHaveLength(4)
  expect(renderer.getRenderTarget()).toBeNull()
  expect(renderer.autoClear).toBe(true)
  const disposed = [target, material, geometry].map(resource => vi.spyOn(resource, 'dispose'))
  sky.material.dispose()
  for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1)
})

it.skipIf(!canCompile)
  ('compiles map, reduced passes, water, clearcoat, spotlights and cabin acrylic in GLSL ES 3.00', () => {
    const { scene, draws, renderer, camera, sky, volume } = setup()
    const depth = new T.DepthTexture(800, 600)
    volume.renderSky(renderer, camera, 800, 600)
    volume.renderScene(renderer, camera, depth, 800, 600)
    expect(draws).toHaveLength(5)
    const zeroLights = '#define NUM_DIR_LIGHTS 0\n#define NUM_SPOT_LIGHTS 0\n#define NUM_HEMI_LIGHTS 0\n#define NUM_DIR_LIGHT_SHADOWS 0\n'
    const fullLights = `
      #define NUM_DIR_LIGHTS 1
      #define NUM_SPOT_LIGHTS 1
      #define NUM_HEMI_LIGHTS 1
      #define NUM_DIR_LIGHT_SHADOWS 1
      #define USE_SHADOWMAP
      #define SHADOWMAP_TYPE_PCF
    `
    for (const { material } of draws) validate(material.fragmentShader, zeroLights)
    const water = new T.ShaderMaterial({ vertexShader, fragmentShader })
    const geometry = new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, water))
    const river = { vertexShader, fragmentShader, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    water.onBeforeCompile(river, renderer)
    expect(river.fragmentShader).toContain('mix(body,sky/wxLight,fresnel)')
    expect(river.fragmentShader).toContain('glint*beam*direct')
    validate(river.fragmentShader, zeroLights)
    const plane = new T.Group()
    plane.userData.aircraft = true
    const glass = new T.MeshStandardMaterial({ transparent: true, fog: false })
    const clearcoat = new T.MeshPhysicalMaterial({ clearcoat: 1, fog: true })
    plane.add(new T.Mesh(undefined, glass), new T.Mesh(undefined, clearcoat))
    cabinLighting(plane, glass)
    scene.add(plane)
    // Clearcoat paint attenuates only directional sunlight before RE_Direct (leaving spotlights untouched).
    const coatShader = { ...T.ShaderLib.physical, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    clearcoat.onBeforeCompile(coatShader, renderer)
    expect(coatShader.uniforms.wxAircraft.value).toBe(plane.position)
    expect(coatShader.fragmentShader).toContain('directLight.color *= wxDirect(wxAircraft);')
    expect(coatShader.fragmentShader).not.toContain('reflectedLight.directDiffuse *= wxBeam')
    const spotStart = coatShader.fragmentShader.indexOf('#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )')
    const spotEnd = coatShader.fragmentShader.indexOf('#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )', spotStart)
    const spotBlock = coatShader.fragmentShader.slice(spotStart, spotEnd)
    expect(spotStart).toBeGreaterThan(-1)
    expect(spotEnd).toBeGreaterThan(spotStart)
    expect(spotBlock).toContain('getSpotLightInfo')
    expect(spotBlock).toContain('RE_Direct(')
    expect(spotBlock).not.toContain('wxDirect')
    validate(coatShader.fragmentShader, fullLights + '#define STANDARD\n#define PHYSICAL\n#define USE_CLEARCOAT\n')
    // Cabin acrylic sunlit haze scales with wxDirect(wxAircraft) as well.
    const glassShader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    glass.onBeforeCompile(glassShader, renderer)
    expect(glassShader.uniforms.wxAircraft.value).toBe(plane.position)
    expect(glassShader.fragmentShader).toContain('(directionalLights[0].color.g*wxDirect(wxAircraft))')
    validate(glassShader.fragmentShader, fullLights + '#define STANDARD\n')
    // The attenuated beam supplies both reflected and transmitted foliage light.
    const foliage = branchMaterial({ map: new T.Texture() } as Parameters<typeof branchMaterial>[0])
    scene.add(new T.Mesh(undefined, foliage))
    const foliageShader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    foliage.onBeforeCompile(foliageShader, renderer)
    expect(foliageShader.fragmentShader).toContain('directLight.color *= wxDirect(cameraPosition+wxRay);')
    expect(foliageShader.fragmentShader).toContain('reflectance * directLight.color')
    expect(foliageShader.fragmentShader).toContain('through*leaf')
    expect(foliageShader.fragmentShader).not.toContain('through *= wxDirect')
    expect(foliageShader.fragmentShader).not.toContain('wxBeam')
    validate(foliageShader.fragmentShader, fullLights + '#define USE_MAP\n#define USE_UV\n')
    foliage.dispose()
    clearcoat.dispose()
    glass.dispose()
    water.dispose()
    geometry.dispose()
    depth.dispose()
    sky.material.dispose()
  })
