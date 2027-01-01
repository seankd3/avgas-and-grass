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
import { layingLib } from '../sim/lie'
import { rainWaves } from './impacts'
import { groundDusting, groundMud, groundRain, mudLib, mudSky } from './groundResponse'

// Stop at the streaming boundary. Keep both real onBeforeCompile hooks.
vi.mock('../env/tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../env/tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../env/alpine/joints', () => ({ jointMap: () => new T.DataTexture(new Uint8Array(4 * 512 * 512), 512, 512) }))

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
  const source = terrainProgram().shader.fragmentShader
  expect(source).toContain(groundDusting)
  expect(source).toContain(groundRain)
  expect(source).toContain('directLight.color *= wxDirect(cameraPosition+wxRay);')
  expect(source).not.toContain('reflectedLight.indirectDiffuse *= wxBeam')
  expect(source).toContain(mudSky)
  expect(source).toContain('(pool-peatPool)*wxLight')
  expect(source.indexOf(groundDusting)).toBeLessThan(source.indexOf('#include <normal_fragment_begin>'))
  expect(source.indexOf(groundRain)).toBeGreaterThan(source.indexOf('#include <opaque_fragment>'))
  expect(groundDusting + groundRain).not.toContain('texture')
})

// Chrome on Windows and Mac offers exactly sixteen, and a shader that asks for more draws nothing.
it('reads no more textures than every graphics card offers, weather and sun shadow included', () => {
  const source = terrainProgram().shader.fragmentShader.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
  const names = [...source.matchAll(/uniform\s+(?:\w+p\s+)?sampler\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',').map(n => n.trim()))
  const used = names.filter(n => source.match(new RegExp(`\\b${n}\\b`, 'g'))!.length > 1)
  for (const map of ['cover', 'patterns', 'closeMap', 'trackMask', 'wxField', 'wxCloudShadow', 'puddleMap']) expect(used).toContain(map)
  expect(new Set(used).size + 1, used.join(' ')).toBeLessThanOrEqual(16)
})

// Exercise standalone and weather-patched terrain, with and without the regional survey.
it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each([[false, false], [false, true], [true, false], [true, true]])(
    'compiles GLSL ES 3.00 terrain with fields=%s and weather=%s', (fields, withWeather) => {
      const { shader } = terrainProgram(withWeather)
      const prefix = `#version 300 es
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
          expect(result.status, `${stage} lit=${lit} ${result.stdout}${result.stderr}`).toBe(0)
        }
      }
    },
  )

// Execute the actual groundDusting GLSL composite over a terrain pixel with moss, crown, barShore and rock.
function compositeShader({ moss = 0.1, tree = 0.8, stone = 0.4, canopy = 0, rock = 0, shore = 0,
  east = 0, south = 0, wx = 0, wz = 0, blowX = 0, blowZ = 0,
  barMoss = 0, wxSnow = 0, lying = 0, sheerFace = 0, curvature = 0.8, slope = 1, exposure = 1, grain = 0.5, dist = 100 } = {}) {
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
    's', 'clamp', 'smoothstep', 'mix', 'vec3', 'dot',
    `const { max, min } = Math;
     const laying = () => ({ x: 1, y: .4, z: 0 }), lying = 0;
     let { diffuse, wxSnow, wxFall, wxLying, wxLain, wet, pool, ground, species, axis, rock, wxSun, rough, broad, grain, grit, cavity, dist, slope, sheerFace,
           snow, land, exposure, crownWeight, crown, shadeScale } = s;
     ${body}
     return { diffuse, wxDust };`,
  )
  return run(
    {
      diffuse: soil * shadeScale,
      wxSnow,
      wxFall: { x: wx, y: wz },
      wxLying: { x: lying, y: 0, z: blowX, w: blowZ },
      sheerFace,
      wxLain: { x: 0, y: 0, z: 0, w: 0 },
      wet: 0,
      pool: 0,
      ground: { y: 100 },
      species: { z: curvature },
      axis: { x: east, y: slope, z: south },
      rock,
      wxSun: { x: 0, y: 1, z: 0 },
      rough: { b: 0.5 },
      broad: { b: 0.5 },
      grain: { b: grain },
      grit: { b: 0.5 },
      cavity: 0,
      dist,
      slope,
      snow: 0,
      land: { w: 0 },
      exposure,
      crownWeight,
      crown: tree,
      shadeScale,
    },
    T.MathUtils.clamp,
    smooth,
    (a: number, b: number, t: number) => a + (b - a) * t,
    // One channel stands for a colour, and the parts are there for what is not one.
    (x: number, y?: number, z?: number) => y === undefined ? x : Object.assign(new Number(x), { x, y, z }),
    (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
      a.x * b.x + a.y * b.y + a.z * b.z,
  ) as { diffuse: number; wxDust: number }
}

// Scalar mirror at neutral grain and broad relief, with the sun overhead.
function response({ rain = 0, flurry = 0, gravel = 0, curvature = 0, rough = .5,
  rock = 0, slope = 1, east = 0, canopy = 0, pool = 0, wet = 0, height = 100,
  snow = 0, ice = 0, exposure = 1 } = {}) {
  const pocket = smooth(.025, .72, curvature), crest = smooth(.05, .82, -curvature)
  const lip = crest * smooth(0, .4, east) * rock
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

it('deposits powder downwind and keeps old snow in place when the wind turns', () => {
  const ridge = { rock: 1, curvature: -.9, slope: .86, dist: 5100 }
  const fall = { ...ridge, wxSnow: 1, wx: 12 }
  const lee = compositeShader({ ...fall, east: .5 }).wxDust
  const bare = compositeShader({ ...fall, east: -.5 }).wxDust
  expect(lee).toBeGreaterThan(bare + .1)
  expect(compositeShader({ ...fall, east: -.5, wx: -12 }).wxDust).toBeCloseTo(lee)
  expect(compositeShader({ ...fall, south: .5, wx: 0, wz: 12 }).wxDust).toBeCloseTo(lee)
  expect(compositeShader({ ...fall, east: .5, wx: 0 }).wxDust).toBeCloseTo(bare)
  const old = { ...ridge, lying: .035, blowX: 1, east: .5 }
  const drift = compositeShader({ ...old, wx: 12 })
  expect(compositeShader({ ...old, wx: -12 })).toEqual(drift)
  expect(drift.wxDust).toBeGreaterThan(compositeShader({ ...old, blowX: -1 }).wxDust)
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

it('lays half a cover of snow in patches near by, and as an even tone far off', () => {
  const thin = { rock: 1, lying: .1, slope: .65, curvature: 0 }
  const [high, low] = [.8, .2].map(grain => compositeShader({ ...thin, grain }).wxDust)
  expect(high).toBeGreaterThan(.9)
  expect(low).toBeLessThan(.1)
  const [a, b] = [.8, .2].map(grain => compositeShader({ ...thin, grain, dist: 6000 }).wxDust)
  expect(Math.abs(a - b)).toBeLessThan(.1)
  expect(a).toBeGreaterThan(.2)
  expect(a).toBeLessThan(.8)
})

it('lets no fresh snow stand on a wall beside a level ledge', () => {
  expect(compositeShader({ rock: 1, lying: .4, slope: 1 }).wxDust).toBeGreaterThan(.8)
  expect(compositeShader({ rock: 1, lying: .4, slope: 1, sheerFace: 1 }).wxDust).toBe(0)
})

const mesa = '/usr/share/glvnd/egl_vendor.d/50_mesa.json'
/** Runs a compute shader on Mesa's CPU renderer, one whole number for each case, or gives nothing where Mesa is missing. */
function compute(input: string, cases: number) {
  if (!existsSync(mesa) || !existsSync('/usr/include/GLES3/gl31.h') || !existsSync('/usr/include/EGL/egl.h')
      || spawnSync('cc', ['--version']).error) return
  const temp = mkdtempSync(`${tmpdir()}/terrain-`)
  try {
    const binary = `${temp}/compute`
    const build = spawnSync('cc', ['tests/terrain-compute.c', '-lEGL', '-lGLESv2', '-o', binary], { encoding: 'utf8' })
    expect(build.status, build.stderr).toBe(0)
    const result = spawnSync(binary, [String(cases)], { input, encoding: 'utf8',
      env: { LIBGL_ALWAYS_SOFTWARE: 'true', GALLIUM_DRIVER: 'llvmpipe', __EGL_VENDOR_LIBRARY_FILENAMES: mesa } })
    if (result.status === 77) return
    expect(result.status, result.stderr).toBe(0)
    const counts = result.stdout.trim().split('\n').map(Number)
    expect(counts).toHaveLength(cases)
    return counts
  } finally {
    rmSync(temp, { recursive: true })
  }
}

it('sends ripples out from stationary impacts, only on nearby, exposed liquid water', ({ skip }) => {
  const source = terrainProgram().shader.fragmentShader
  const start = source.indexOf('vec3 rainWave =')
  const ripple = source.slice(start, source.indexOf('#endif', start))
  const cases = [
    '', 'wxDrops.y=.25;', 'wxDrops.y=0.;', 'standing=0.;', 'wxFrozen=1.;',
    'wxTemp=-1.;', 'roof=1.;', 'dist=30.;', 'pDx.x=.05;',
    'standing=0.; peatPool=1.; pool=1.;', 'standing=0.; peatPool=1.; pool=0.;',
  ]
  const results = compute(`#version 310 es
    layout(local_size_x=1) in;
    layout(std430,binding=0) buffer Counts { int out_[]; };
    ${rainWaves}
    float roof=0.;
    float wxRoofed(vec3 at){ return roof; }
    void main(){
      uint i=gl_GlobalInvocationID.x;
      vec2 wxDrops=vec2(13.75,1.);
      float dist=2., standing=1., peatPool=0., pool=0., wxFrozen=0., wxTemp=10.;
      vec2 pDx=vec2(.004,0.), pDy=pDx.yx;
      ${cases.map((code, i) => `if(i==${i}u){ ${code} }`).join('\n')}
      int moving=0;
      for(int j=0;j<4096;j++){
        vec2 p=vec2(j%64,j/64)*.073-vec2(3.7,12.);
        vec3 ground=vec3(p.x,8.,p.y), wNorm=vec3(0.,1.,0.);
        ${ripple}
        if(length(wNorm.xz)>.005 || abs(rainWave.z)>.05) moving++;
      }
      out_[i]=moving;
      // A crest travels 28 mm over 0.1 s. Its centre cannot move with the viewer.
      for(int k=-50;k<50;k++){
        ivec2 cell=ivec2(k,3*k);
        vec4 a=wxImpact(cell,0,vec2(1023.99,1.));
        vec4 b=wxImpact(cell,0,vec2(.01,1.));
        if(a.z<.95 && (distance(a.xy,b.xy)>.0001 || abs(b.z-a.z-.04)>.001)) out_[i]=-1;
        if(any(notEqual(ivec2(floor(a.xy/wxPitch(0))),cell))) out_[i]=-2;
      }
      vec2 crest=vec2(wxRadius(.3),0.);
      if(wxSlope(crest,.3,.004).x<.1 || wxSlope(crest,.5,.004).x>0. ||
         wxSlope(crest+vec2(.028,0.),.5,.004).x<.07) out_[i]=-3;
    }
  `, cases.length)
  if (!results) return skip()
  const [heavy, light, ...rest] = results
  console.log('Moving samples per 4096 in heavy and light rain', heavy, light)
  expect(heavy).toBeGreaterThan(100)
  expect(light).toBeGreaterThan(10)
  expect(light).toBeLessThan(heavy / 2)
  expect(rest).toEqual([0, 0, 0, 0, 0, 0, 0, heavy, 0])
})

// The mud itself, over 400 points of noise like the ground's own for each case.
it('makes puddles that grow and join, bogs in low ground, water in ruts and ice in frost, and leaves dry ground alone', ({ skip }) => {
  type Ground = { soak?: number; frozen?: number; hollow?: number; sunk?: number; rain?: number; steep?: number; halo?: number; from?: number }
  const cases: Ground[] = [
    { soak: 0 }, { soak: .3 }, { soak: .6 }, { soak: 1 },
    { soak: 1, hollow: -.5 }, { soak: 1, hollow: .6 }, { soak: .6, hollow: .6 },
    { soak: 0, sunk: .09 }, { soak: .9, sunk: .09, hollow: -.5, halo: .25 }, { soak: .9, sunk: .02, hollow: -.5 }, { frozen: .9, sunk: .09, hollow: -.5, halo: .25 },
    { soak: .2, sunk: .04 }, { soak: .2, sunk: .04, rain: 1 }, { soak: 1, steep: .9 },
    { soak: .9, hollow: -.5 }, { soak: .9, hollow: -.5, halo: .15 }, { soak: .1, hollow: -.5, halo: .15 }, { soak: .1, hollow: -.5 },
    // The same soaked low ground from 800 m off, looking down on it and looking across it.
    { soak: 1, hollow: 1, from: .8 }, { soak: 1, hollow: 1, from: .1 },
  ]
  const f = (n = 0) => n.toFixed(4), outs = ['standing', 'slick', 'light', 'ice'] as const
  const input = `#version 310 es
    layout(local_size_x=1) in;
    layout(std430,binding=0) buffer Counts { int out_[]; };
    ${layingLib}
    ${mudLib}
    float nearMark = 0.;
    float trackHalo(vec2 p){ return nearMark; }
    float roll(uint n){ n = (n^(n>>16u))*2654435769u; n = (n^(n>>15u))*2246822519u; n ^= n>>13u; return float(n&65535u)/65535.; }
    float bell(uint n){ return .5+.18*(roll(n)+roll(n+7919u)+roll(n+104729u)-1.5); }
    void main(){
      uint kase = gl_GlobalInvocationID.x/${outs.length}u, which = gl_GlobalInvocationID.x%${outs.length}u;
      float total = 0.;
      for(uint n=0u;n<400u;n++){
        vec4 wxLying = vec4(0.), wxLain = vec4(0.), wxHaze = vec4(0.);
        vec4 track = vec4(0.), diffuseColor = vec4(.2);
        vec3 trackShape = vec3(0.), axis = vec3(0.,1.,0.), ground = vec3(0.,50.,0.), lying = vec3(0.);
        float slope = 1., standing = 0., slick = 0., ice = 0., rainBed = 0.;
        float dist = 10., look = 1.;
        nearMark = 0.;
        ${cases.map((c, i) => `if(kase==${i}u){ nearMark=${f(c.halo)}; wxLying.y=${f(c.soak)}; wxLain.w=${f(c.frozen)}; lying.z=${f(c.hollow)}; trackShape.z=${f(-(c.sunk ?? 0))}; wxHaze.z=${f(c.rain)}; slope=${f(c.steep ?? 1)}; ${c.from ? `dist=800.; look=${f(c.from)};` : ''} }`).join('\n')}
        float wxFrozen = wxLain.w>0. ? 1. : 0.;
        vec3 wxHere = laying(lying,wxLying.zw,0.,max(wxLying.y,wxLain.w));
        // Far off, one point covers metres of ground and the fine noise has blurred away.
        float fine = dist>100. ? .1 : 1., foot = dist>100. ? 1.5 : .002;
        vec3 wxRay = vec3(0.,-look*dist,0.);
        vec4 rough = vec4(.5,.5,mix(.5,bell(n*3u+1u),fine),.5), grain = vec4(.5,.5,mix(.5,bell(n*3u+50000u),fine),.5), grit = vec4(.5,.5,mix(.5,bell(n*3u+90000u),fine),.5);
        vec4 broad = vec4(.5,.5,bell(n*3u+130000u),.5);
        const float crownWeight = 0., rock = 0., snow = 0., iceCover = 0., pool = 0., wet = 0., wxDust = 0., closeHollow = 0., gravel = 0., kind = 0.;
        const vec2 edge = vec2(0.);
        const bool submerged = false;
        vec2 p = vec2(float(n)*.31,float(n)*.17), pDx = vec2(foot,0.), pDy = vec2(0.,foot);
        ${groundMud}
        float values[4] = float[4](standing,slick,dot(diffuseColor.rgb,vec3(1./3.)),ice);
        total += values[which];
      }
      out_[gl_GlobalInvocationID.x] = int(total*2.5);
    }`
  const counts = compute(input, cases.length * outs.length)
  if (!counts) return skip('Needs Mesa, EGL/GLES development headers and cc')
  // Thousandths, averaged over the points.
  const [dry, damp, wet, soaked, high, low, lowDamp, dryRut, wetRut, faint, icyRut, drying, raining, steep, turf, torn, firm, firmBeside, above, across] = cases.map((_, i) =>
    Object.fromEntries(outs.map((k, j) => [k, counts[i * outs.length + j]])) as Record<(typeof outs)[number], number>)
  expect(dry).toMatchObject({ standing: 0, slick: 0, ice: 0 })
  expect(dry.light).toBeCloseTo(200, -1)
  expect(dryRut).toEqual(dry)
  expect(damp.standing).toBeLessThan(wet.standing)
  expect(wet.standing).toBeLessThan(soaked.standing)
  expect(soaked.standing).toBeGreaterThan(50)
  expect(soaked.standing).toBeLessThan(400)
  // A soaked meadow is dark with water in it, never a lake, however low it lies or far off it is.
  expect(low.standing).toBeLessThan(500)
  expect(above.standing).toBeGreaterThan(20)
  expect(above.standing).toBeLessThan(350)
  expect(across.standing).toBeLessThan(.3 * above.standing)
  expect(above.light).toBeLessThan(.6 * dry.light)
  expect(low.standing).toBeGreaterThan(3 * high.standing)
  expect(low.light).toBeLessThan(.4 * high.light)
  expect(lowDamp.standing).toBeLessThan(low.standing)
  expect(steep.standing).toBe(0)
  // Clods break the water in a rut, and the turf beside it is torn to wet mud, but not on firm ground.
  expect(wetRut.standing).toBeGreaterThan(400)
  expect(torn.light).toBeLessThan(.7 * turf.light)
  expect(torn.slick).toBeGreaterThan(5 * turf.slick)
  expect(firmBeside).toEqual(firm)
  expect(faint.standing).toBeLessThan(200)
  // Frost keeps the water where it was, as ice, and there is no wet mud left to shine.
  expect(icyRut.standing).toBe(wetRut.standing)
  expect(icyRut).toMatchObject({ ice: 1000, slick: 0 })
  expect(icyRut.light).toBeGreaterThan(wetRut.light)
  // Drying mud is pale, and rain on it is not.
  expect(drying.light).toBeGreaterThan(raining.light)
})

// Execute the material on Mesa's CPU renderer. One compute invocation per
// fragment, with fixed derivatives and neutral texels. This counts every call
// inside the hex/plane loops, including only branches taken by the fixture.
it('bounds terrain texture reads against b113962', ({ skip }) => {
  const cases = [
    // height, normal, distance, apron boundary, baseline reads
    [8, '0,1,0', 12, -10, 4],      // graded ramp
    [80, '0,1,0', 12, 100, 9],     // open tundra
    [600, '1,0,0', 12, 100, 11],   // cliff
    [600, '1,1,1', 12, 100, 25],   // three projections
    [1600, '0,1,0', 12, 100, 16],  // snow over scanned scree, two reads more, and its own grain
    [80, '0,1,0', 100, 100, 9],    // beyond bed, one read more for the scrub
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
    const vec3 cameraPosition = vec3(0.);
    ${source.slice(source.indexOf('varying float bluejoint'), source.indexOf('#define LAMBERT'))}
    void main(){
      uint i = gl_GlobalInvocationID.x;
      vec4 diffuseColor = vec4(1.);
      vec4 land = vec4(100.,100.,0.,0.), strip = vec4(0.), species = vec4(0.);
      vec3 ground, up, vViewPosition, toEye = vec3(0.);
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
  const counts = compute(input, cases.length)
  if (!counts) return skip('Needs Mesa, EGL/GLES development headers and cc')
  cases.forEach((fixture, i) => {
    expect(counts[i]).toBeGreaterThan(0)
    expect(counts[i], String(fixture)).toBeLessThanOrEqual(fixture[4])
  })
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
    const diffuseColor = {rgb: 1}, filteredAlpha = .42*.42, submerged = false, sheen = 1;
    const TerrainMaterial = (rgb,alpha,specular,sunVisibility) => ({alpha,specular,sunVisibility});
    ${ridge}
    ${sun.replaceAll('float ', 'const ').replace('TerrainMaterial material', 'const mat')}
    const light = { direction, color: 1 }, directionalLights = [{direction: 1}];
    const equal = (a,b) => a === b, all = x => x, nl = 1, RECIPROCAL_PI = 1;
    const n = 1, v = 1, dot = () => 1, inversesqrt = () => 1, saturate = x => x;
    const { min } = Math, pow2 = x => x*x, terrainGGX = () => 1, reflected = {directSpecular: 0};
    ${direct.replace(/#.*$/gm, '').replace(/\b(float|vec3) /g, 'let ')}
    }
    return reflected.directSpecular;
  `)
  const azimuth = Math.hypot(sunDir.x, sunDir.z)
  expect(specular(sunDir, azimuth, .131, 1, smooth)).toBe(0)
  expect(specular(sunDir, azimuth, 0, 1, smooth)).toBeGreaterThan(0)
  expect(specular(sunDir, azimuth, .131, 2, smooth)).toBeGreaterThan(0)
})
