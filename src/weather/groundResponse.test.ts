// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
// @ts-ignore Node typings are omitted from the browser project.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
// @ts-ignore Node typings are omitted from the browser project.
import { tmpdir } from 'node:os'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { terrain } from '../env/terrain'
import { weather } from '../env/weather'
import { smooth, strips } from '../land'
import { groundDusting, groundRain } from './groundResponse'

// Stop at the streaming boundary. Keep both real onBeforeCompile hooks.
vi.mock('../env/tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../env/tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../env/alpine/joints', () => ({ jointMap: () => new T.Texture() }))

function terrainProgram(withWeather = true) {
  const scene = new T.Scene(), field = new T.Texture()
  const light = withWeather ? weather(scene, field) : undefined
  light?.system.update(new T.PerspectiveCamera())
  terrain(scene, field, field, field, {} as Parameters<typeof terrain>[4])
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  mesh.material.dispose()
  return { shader, light }
}

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it('patches Lambert terrain before normals and after lighting, preserving the pool hook', () => {
  const { vertexShader, fragmentShader: source } = terrainProgram().shader
  expect(source).toContain(groundDusting)
  expect(source).toContain(groundRain)
  expect(vertexShader).toContain('wxVertDirect=wxDirect(cameraPosition+wxRay);')
  expect(source).toContain('directLight.color *= wxVertDirect;')
  expect(source).not.toContain('reflectedLight.indirectDiffuse *= wxBeam')
  expect(source).toContain('pool*wxLight*vec3(')
  expect(source.indexOf(groundDusting)).toBeLessThan(source.indexOf('#include <normal_fragment_begin>'))
  expect(source.indexOf(groundRain)).toBeGreaterThan(source.indexOf('#include <opaque_fragment>'))
  expect(groundDusting + groundRain).not.toContain('texture')
})

// Exercise standalone and weather-patched terrain across all 6 distance/glacier shader variants,
// with and without the regional survey.
it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each([[false, false], [false, true], [true, false], [true, true]])(
    'compiles GLSL ES 3.00 terrain with fields=%s and weather=%s', (fields, withWeather) => {
      const { shader } = terrainProgram(withWeather)
      const variants = [
        ['horizon', ''],
        ['horizonShore', '#define TERRAIN_SHORE 1\n'],
        ['horizonGlacier', '#define TERRAIN_GLACIER 1\n'],
        ['farMacro', '#define TERRAIN_MACRO 1\n'],
        ['midPlain', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n'],
        ['midAirfieldShore', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_AIRFIELD 1\n#define TERRAIN_SHORE 1\n'],
        ['nearPlain', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_NEAR 1\n'],
        ['parallaxPlain', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_NEAR 1\n#define TERRAIN_PARALLAX 1\n'],
        ['parallaxAirfield', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_NEAR 1\n#define TERRAIN_PARALLAX 1\n#define TERRAIN_AIRFIELD 1\n'],
        ['parallaxShore', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_NEAR 1\n#define TERRAIN_PARALLAX 1\n#define TERRAIN_SHORE 1\n'],
        ['parallaxFull', '#define TERRAIN_MACRO 1\n#define TERRAIN_MID 1\n#define TERRAIN_NEAR 1\n#define TERRAIN_PARALLAX 1\n#define TERRAIN_GLACIER 1\n#define TERRAIN_AIRFIELD 1\n#define TERRAIN_SHORE 1\n'],
      ] as const
      const basePrefix = `#version 300 es
        precision highp float;
        precision highp int;
        precision highp sampler2DShadow;
        #define texture2D texture
        #define average threeAverage
        uniform mat4 viewMatrix;
        uniform vec3 cameraPosition;
        uniform bool isOrthographic;
        ${fields ? '#define TERRAIN_FIELDS 1' : ''}
      `
      const vertex = `
        #define attribute in
        #define varying out
        in vec3 position, normal;
        in vec2 uv;
        uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
        uniform mat3 normalMatrix;
        ${expand(shader.vertexShader)}`
      const fragment = `
        #define varying in
        #define gl_FragColor fragColor
        out vec4 fragColor;
        vec4 linearToOutputTexel(vec4 value){ return value; }
        ${expand(shader.fragmentShader)}`
      for (const [variantName, variantDefs] of variants) {
        const prefix = basePrefix + variantDefs
        for (const [stage, source] of [['vert', vertex], ['frag', fragment]]) {
          for (const lit of [false, true]) {
            const lights = lit ? '#define USE_SHADOWMAP\n#define SHADOWMAP_TYPE_PCF\n' : ''
            const input = prefix + lights + source
              .replace(/\bNUM_(?:DIR_LIGHTS|HEMI_LIGHTS|SPOT_LIGHTS|DIR_LIGHT_SHADOWS)\b/g, lit ? '1' : '0')
              .replace(/\bNUM_\w+\b/g, '0')
              // Match Three's unrolling. ES 3.00 requires constant sampler indices.
              .replace(/#pragma unroll_loop_start\s*for\s*\(\s*int i = 0; i < (\d+); i \+\+\s*\)\s*\{([^]*?)\}\s*#pragma unroll_loop_end/g,
                (_, count, body: string) => count === '0' ? '' : `{ ${body.replaceAll('[ i ]', '[ 0 ]').replaceAll('UNROLLED_LOOP_INDEX', '0')} }`)
            const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
            expect(result.status, `${variantName} ${stage} lit=${lit} ${result.stdout}${result.stderr}`).toBe(0)
          }
        }
      }
    },
  )

// Execute the actual groundDusting GLSL composite over a terrain pixel with moss, crown, barShore and rock.
function compositeShader({ moss = 0.1, tree = 0.8, stone = 0.4, canopy = 0, rock = 0, shore = 0,
  barMoss = 0, wxSnow = 0, curvature = 0.8, slope = 1, exposure = 1 } = {}) {
  const shadeScale = exposure
  const mixedMoss = moss + (tree - moss) * canopy
  const barOut = 0.25 * (1 - barMoss) + mixedMoss * barMoss
  const shored = mixedMoss + (barOut - mixedMoss) * shore
  const soil = shored + (stone - shored) * rock
  const crownWeight = canopy * (1 + (barMoss - 1) * shore) * (1 - rock)
  const body = groundDusting
    .replace(/\b(float|vec3)\s+/g, 'let ')
    .replace(/\bdiffuseColor\.rgb\b/g, 'diffuse')
  const run = new Function(
    's', 'smoothstep', 'mix', 'vec3', 'dot',
    `const { max } = Math;
     let { diffuse, wxSnow, wet, pool, ground, species, axis, rock, wxSun, rough, broad, grain, slope,
           snow, land, exposure, crownWeight, crown, shadeScale } = s;
     ${body}
     return { diffuse, wxDust };`,
  )
  return run(
    {
      diffuse: soil * shadeScale,
      wxSnow,
      wet: 0,
      pool: 0,
      ground: { y: 100 },
      species: { z: curvature },
      axis: { x: 0, y: slope, z: 0 },
      rock,
      wxSun: { x: 0, y: 1, z: 0 },
      rough: { b: 0.5 },
      broad: { b: 0.5 },
      grain: { b: 0.5 },
      slope,
      snow: 0,
      land: { w: 0 },
      exposure,
      crownWeight,
      crown: tree,
      shadeScale,
    },
    smooth,
    (a: number, b: number, t: number) => a + (b - a) * t,
    (r: number) => r,
    (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
      a.x * b.x + a.y * b.y + a.z * b.z,
  ) as { diffuse: number; wxDust: number }
}

// Scalar mirror at neutral grain and broad relief, with the sun overhead.
function response({ rain = 0, flurry = 0, gravel = 0, curvature = 0, rough = .5,
  rock = 0, slope = 1, east = 0, canopy = 0, pool = 0, wet = 0, height = 100,
  snow = 0, ice = 0, exposure = 1 } = {}) {
  const pocket = smooth(.025, .72, curvature), crest = smooth(.05, .82, -curvature)
  const lip = crest * smooth(-.14, .47, east) * rock
  const shelter = .68 * rough + .16 + .28 * pocket + .19 * lip - .22 * (crest - lip) - .14 * exposure * slope
  const bench = smooth(.56, .94, slope + .09 * pocket + .06 * lip)
  const catchment = smooth(.53, .78, shelter + .37 * flurry - .18 * rock * (1 - bench))
  const bare = 1 - Math.max(snow, ice)
  const dust = wet || pool || height <= .1 ? 0 : .62 * flurry * bench * catchment * bare
  const retention = T.MathUtils.clamp(.58 * rough + .21 + .42 * curvature + .24 * (1 - exposure), 0, 1)
  const drain = gravel * (1 - retention)
  const film = smooth(.42 * drain, 1, rain)
  const absorption = .14 + .16 * retention + .05 * rock - .05 * drain
  const crownWeight = canopy * (1 - rock)
  const visibleDust = dust * (1 - crownWeight)
  return {
    dust,
    visibleDust,
    tint: 1 + .065 * lip,
    gain: 1 - film * absorption * bare * (1 - visibleDust) * (1 - pool),
  }
}

it('leaves dry ground alone and dries high gravel before hollows without adding light', () => {
  expect(response()).toMatchObject({ dust: 0, gain: 1 })
  const high = { gravel: 1, curvature: -.9 }
  expect(response({ ...high, rain: .3 }).gain).toBe(1)
  expect(response({ ...high, rain: 1 }).gain).toBeLessThan(1)
  expect(response({ gravel: 1, curvature: .9, rain: .3 }).gain).toBeLessThan(1)
  expect(response({ rock: 1, rain: 1 }).gain).toBeCloseTo(.73)
})

it('keeps water, old snow, ice and autumn crowns clear while preserving dry rock weights', () => {
  const bench = { curvature: .8, flurry: 1 }
  expect(response(bench).dust).toBeCloseTo(.62)
  for (const mask of [{ wet: .001 }, { pool: .001 }, { height: .1 }, { snow: 1 }, { ice: 1 }])
    expect(response({ ...bench, ...mask }).dust).toBe(0)
  // Dry composite preserves exact 50% rock / 35% crown / 15% moss weights at canopy=0.70, rock=0.50.
  const dryRock = compositeShader({ moss: 0, tree: 0, stone: 1, canopy: 0.7, rock: 0.5, wxSnow: 0 })
  expect(dryRock.diffuse).toBeCloseTo(0.5)
  const dryTree = compositeShader({ moss: 0, tree: 1, stone: 0, canopy: 0.7, rock: 0.5, wxSnow: 0 })
  expect(dryTree.diffuse).toBeCloseTo(0.35)
  // Under full snow, changing tree color shifts output by exact crownWeight (zero powder leak onto crown),
  // including older bars and swales where barShore retains a fraction of crown-bearing moss.
  for (const [canopy, rock, shore, barMoss, expected] of [
    [0.7, 0, 0, 0, 0.7],
    [0.7, 0.5, 0, 0, 0.35],
    [0.99, 0, 0, 0, 0.99],
    [0.7, 0, 0.8, 0.3, 0.7 * (0.2 + 0.8 * 0.3)],
  ] as const) {
    const a = compositeShader({ moss: 0.1, tree: 0.2, stone: 0.4, canopy, rock, shore, barMoss, wxSnow: 1 })
    const b = compositeShader({ moss: 0.1, tree: 0.9, stone: 0.4, canopy, rock, shore, barMoss, wxSnow: 1 })
    expect(a.wxDust).toBeGreaterThan(0.5)
    expect((b.diffuse - a.diffuse) / 0.7).toBeCloseTo(expected, 5)
  }
})

it('loads sheltered benches gradually, scours ribs and lights the lee lip', () => {
  const rock = { rock: 1, slope: .86, east: .5, curvature: -.9, flurry: 1 }
  const lee = response(rock)
  expect(lee.tint).toBeCloseTo(1.065)
  expect(lee.dust).toBeGreaterThan(response({ ...rock, east: -.5 }).dust)
  expect(response({ ...rock, slope: .5 }).dust).toBe(0)
  let previous = 0
  for (let i = 0; i <= 100; i++) {
    const flurry = i / 100
    const dust = response({ curvature: .8, flurry }).dust
    expect(dust).toBeGreaterThanOrEqual(previous)
    expect(dust - previous).toBeLessThan(.02)
    expect(dust).toBeGreaterThanOrEqual(response({ flurry }).dust)
    previous = dust
  }
})

// Execute the material on Mesa's CPU renderer. One compute invocation per
// fragment, with fixed derivatives and neutral texels. This counts every call
// inside the hex/plane loops, including only branches taken by the fixture.
it('bounds terrain texture reads against b113962', ({ skip }) => {
  const mesa = '/usr/share/glvnd/egl_vendor.d/50_mesa.json'
  if (!existsSync(mesa) || !existsSync('/usr/include/GLES3/gl31.h') || !existsSync('/usr/include/EGL/egl.h')
      || spawnSync('cc', ['--version']).error) skip('Needs Mesa, EGL/GLES development headers and cc')
  const cases = [
    // height, normal, distance, apron boundary, baseline reads
    [8, '0,1,0', 12, -10, 4],      // graded ramp
    [80, '0,1,0', 12, 100, 9],     // open tundra
    [600, '1,0,0', 12, 100, 11],   // cliff
    [600, '1,1,1', 12, 100, 25],   // three projections
    [1600, '0,1,0', 12, 100, 13],  // snow
    [80, '0,1,0', 100, 100, 8],    // beyond bed
    [600, '1,0,0', 2000, 100, 6],  // beyond fine detail
  ] as const
  const source = terrainProgram(false).shader.fragmentShader
  const input = `#version 310 es
    layout(local_size_x=1) in;
    layout(std430,binding=0) buffer Counts { int taps[]; };
    int count = 0;
    vec4 sampleTap(){ ++count; return vec4(.5); }
    #define textureGrad(s,uv,dx,dy) sampleTap()
    #define textureLod(s,uv,lod) sampleTap()
    #define varying
    ${source.slice(source.indexOf('varying vec4 species'), source.indexOf('#define LAMBERT'))}
    void main(){
      uint i = gl_GlobalInvocationID.x;
      vec4 diffuseColor = vec4(1.);
      vec4 land = vec4(100.,100.,0.,0.), strip = vec4(0.), species = vec4(0.), braid = vec4(0.);
      vec3 ground, up, vViewPosition;
      ${cases.map(([height, normal, distance, boundary], i) =>
        `if(i==${i}u){ ground=vec3(0.,${height}.,0.); up=vec3(${normal}); vViewPosition=vec3(0.,0.,${distance}.); land.y=${boundary}.; }`
      ).join('\n')}
      #define dFdx(x) ((x)*0.)
      #define dFdy(x) ((x)*0.)
      #define fwidth(x) ((x)*0.)
      ${source.slice(source.indexOf('bool submerged'), source.indexOf('#include <alphamap_fragment>'))}
      taps[i] = count;
    }
  `
  const temp = mkdtempSync(`${tmpdir()}/terrain-`)
  try {
    const binary = `${temp}/compute`
    const build = spawnSync('cc', ['tests/terrain-compute.c', '-lEGL', '-lGLESv2', '-o', binary], { encoding: 'utf8' })
    expect(build.status, build.stderr).toBe(0)
    const result = spawnSync(binary, [String(cases.length)], { input, encoding: 'utf8',
      env: { LIBGL_ALWAYS_SOFTWARE: 'true', GALLIUM_DRIVER: 'llvmpipe', __EGL_VENDOR_LIBRARY_FILENAMES: mesa } })
    if (result.status === 77) skip('Mesa llvmpipe unavailable')
    expect(result.status, result.stderr).toBe(0)
    const counts = result.stdout.trim().split('\n').map(Number)
    expect(counts).toHaveLength(cases.length)
    cases.forEach((fixture, i) => {
      expect(counts[i]).toBeGreaterThan(0)
      expect(counts[i], String(fixture)).toBeLessThanOrEqual(fixture[4])
    })
  } finally {
    rmSync(temp, { recursive: true })
  }
})

it('blocks the Split Tail 20:12 sunset highlight behind the ridge while leaving a local light visible', () => {
  const { shader, light } = terrainProgram()
  const strip = strips.find(s => s.name === 'Split Tail')!
  light!.system.clock.setTime(20 + 12 / 60)
  light!(new T.Vector3(strip.x, strip.y, strip.z))
  const sunDir = shader.uniforms.sunDir.value as T.Vector3
  expect(sunDir.y).toBeCloseTo(.0591, 4)
  expect(sunDir).toEqual(light!.system.clock.sun)

  // A 13.1% intervening rise clears the old 0.16 elevation floor but
  // completely hides the true disc. Evaluate the shader's actual visibility
  // chain and one channel of the direct lobe with a nonzero unit BRDF.
  const ridge = shader.vertexShader.match(/species\.w = smoothstep[^;]+;/)![0]
  const sun = shader.fragmentShader.match(/float litFace = [^]*?TerrainMaterial material = [^;]+;/)![0]
  const direct = shader.fragmentShader.match(/vec3 flux = light.color[^]*?reflected.directSpecular \+= [^;]+;/)![0]
  const specular = new Function('sunDir', 'azimuthLength', 'rise', 'direction', 'smoothstep', `
    const species = {}, facing = sunDir.y, recess = 0, max = Math.max;
    const diffuseColor = {rgb: 1}, perceptual = .42, submerged = false, sheen = 1;
    const TerrainMaterial = (rgb,alpha,specular,sunVisibility) => ({alpha,specular,sunVisibility});
    ${ridge}
    ${sun.replaceAll('float ', 'const ').replace('TerrainMaterial material', 'const mat')}
    const light = { direction, color: 1 }, directionalLights = [{direction: 1}];
    const equal = (a,b) => a === b, all = x => x, nl = 1, RECIPROCAL_PI = 1;
    const n = 1, v = 1, dot = () => 1, inversesqrt = () => 1, saturate = x => x;
    const pow2 = x => x*x, terrainGGX = () => 1, reflected = {directSpecular: 0};
    ${direct.replace(/#.*$/gm, '').replace(/\b(float|vec3) /g, 'let ')}
    }
    return reflected.directSpecular;
  `)
  const azimuth = Math.hypot(sunDir.x, sunDir.z)
  expect(specular(sunDir, azimuth, .131, 1, smooth)).toBe(0)
  expect(specular(sunDir, azimuth, 0, 1, smooth)).toBeGreaterThan(0)
  expect(specular(sunDir, azimuth, .131, 2, smooth)).toBeGreaterThan(0)
})
