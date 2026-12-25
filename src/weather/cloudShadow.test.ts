// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { cabinLighting } from '../cockpit/lighting'
import { branchMaterial } from '../env/forest'
import { weather } from '../env/weather'
import { fragmentShader, vertexShader } from '../env/water/shader'
import { smooth } from '../land'
import { shadowSampling } from './cloudShadow'
import { cloudCoverage } from './clouds'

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
      // The hills' own shadow map is drawn alongside and has its own tests.
      if (mesh.material.uniforms.land) return
      draws.push({ target: target!, material: mesh.material, geometry: mesh.geometry })
    },
  } as unknown as T.WebGLRenderer
  const volume = clouds.volumetric
  const render = () => volume.renderShadow(renderer, camera)
  render()
  return { scene, sky, system, volume, camera, draws, render, renderer }
}

// Execute the scalar GLSL from the actual programs, including the fade curves.
function scalar(source: string, name: string) {
  const [, args, body] = source.match(new RegExp('float ' + name + '\\(([^)]*)\\)\\{([^}]*)\\}'))!
  const run = new Function('smoothstep', 'wxCloudBase', ...args.replace(/(float|vec2) /g, '').split(','),
    'const {max,min,abs,sin,exp}=Math, clamp=(x,a,b)=>min(b,max(a,x)), mix=(a,b,t)=>a+(b-a)*t;' + body.replaceAll('float ', 'let '))
  const cloudBase = (coverage: number, cover: number) => 0.5 + 1.53 * (coverage - 0.5) + 0.71 * cover - 0.782
  return (...values: (number | T.Vector2)[]) => run(smooth, cloudBase, ...values)
}

it('projects from world altitude, clamps a grazing beam and fades out at the window edge', () => {
  const rise = scalar(shadowSampling, 'wxRise'), edge = scalar(shadowSampling, 'wxEdge')
  expect(rise(900, 0)).toBe(5000)
  expect(rise(8000, -.2)).toBe(14000)
  expect(rise(-200, 0)).toBe(0)
  const eye = new T.Vector3(420, 350, 200), ray = new T.Vector3(-100, -50, 80)
  const sun = new T.Vector3(.8, .6, 0), world = eye.add(ray)
  expect(world.addScaledVector(sun, rise(1200 - world.y, sun.y)).toArray()).toEqual([1520, 1200, 280])
  expect([edge(.38), edge(.43), edge(.48), edge(.9)]).toEqual([1, .5, 0, 0])
})

it('shares geographic coverage, separates broken sunlight and retains dense cores in overcast', () => {
  const { draws, sky } = setup()
  const source = draws[0].material.fragmentShader
  expect(source).toContain(cloudCoverage)
  expect(sky.material.fragmentShader).toContain(cloudCoverage)
  const trans = scalar(source, 'wxTransmission'), core = scalar(source, 'wxCore')
  const region = scalar(source, 'wxRegion')
  const lane = .55 + region(new T.Vector2(0, -2000), .55)
  const ridge = .55 + region(new T.Vector2(6250, -2000), .55)
  expect(trans(lane, .42)).toBe(1)
  expect(trans(ridge, .42)).toBeLessThan(.3)
  expect(trans(.95, 0)).toBe(1)
  expect(trans(.3, .5)).toBe(1)
  expect(trans(.78, .5)).toBeCloseTo(.22)
  expect(trans(.3, 1)).toBeCloseTo(.26)
  expect(trans(.78, 1)).toBeCloseTo(.26)
  expect(core(.4)).toBe(0)
  expect(core(.72)).toBe(1)
  sky.material.dispose()
})

it('keeps dry clear air clean and traces falling rain upwind to the dense column', () => {
  const { system, camera, sky, volume, renderer, draws } = setup()
  const fall = sky.material.uniforms.wxFall.value as T.Vector4
  expect(fall.z).toBe(0)
  system.set('rain', 0)
  system.update(camera)
  expect(fall.z).toBe(1)
  expect([fall.x * 120, fall.y * 120]).toEqual([60, 80])
  const depth = new T.DepthTexture(800, 600)
  volume.renderScene(renderer, camera, depth, 800, 600)
  expect(volume.slabRel.x).toBeLessThan(0)
  const scene = draws[1].material.fragmentShader
  expect(scene).toContain('source=p.xz-wxFall.xy*(wxDeck.x-p.y)')
  expect(scene).toContain('core=wxColumn(source).g')
  expect(scene).toContain('forwardLight=wxFall.w*smoothstep(.50,.97,mu)')
  expect(sky.material.fragmentShader).not.toContain('wxValley')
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
  expect(material.uniforms.wxShadowOrigin.value.x).toBe(625)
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

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[key]))
}

function validate(source: string, defines = '') {
  const expanded = expand(source)
    .replace(/#pragma unroll_loop_start\s*for\s*\(\s*int i = 0; i < (\w+); i \+\+\s*\)\s*\{([\s\S]*?)\}\s*#pragma unroll_loop_end/g,
      (_, _count, body: string) => `{ ${body.replaceAll('[ i ]', '[ 0 ]').replaceAll('UNROLLED_LOOP_INDEX', '0')} }`)
  const input = `#version 300 es
    precision highp float;
    precision highp int;
    precision highp sampler2DShadow;
    #define varying in
    #define texture2D texture
    #define average threeAverage
    #define gl_FragColor fragColor
    ${defines}
    out vec4 fragColor;
    uniform mat4 viewMatrix;
    uniform vec3 cameraPosition;
    uniform bool isOrthographic;
    vec4 linearToOutputTexel(vec4 value){ return value; }
    ${expanded.replace(/\bNUM_(?!DIR_LIGHTS\b|SPOT_LIGHTS\b|HEMI_LIGHTS\b|DIR_LIGHT_SHADOWS\b)\w+\b/g, '0')}
  `
  const result = spawnSync('glslangValidator', ['--stdin', '-S', 'frag'], { input, encoding: 'utf8' })
  expect(result.status, result.stdout + result.stderr).toBe(0)
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  ('compiles map, reduced passes, water, clearcoat, spotlights and cabin acrylic in GLSL ES 3.00', () => {
    const { scene, draws, renderer, camera, sky, volume } = setup()
    const depth = new T.DepthTexture(800, 600)
    volume.renderSky(renderer, camera, 800, 600)
    volume.renderScene(renderer, camera, depth, 800, 600)
    expect(draws).toHaveLength(3)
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
    const foliage = branchMaterial({ map: new T.Texture() } as Parameters<typeof branchMaterial>[0], { value: 0 })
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
