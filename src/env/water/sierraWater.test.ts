// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { cascades } from './cascades'
import { cameraImage } from '../../render/post/camera'
import { fullscreen } from '../../render/upscale'
import { smooth } from '../../land'
import { seasonModifiers } from '../../wilderness/seasons'
import { Atmosphere } from '../../weather/atmosphere'
import { glacialRiver } from '../river'
import { weather } from '../weather'
import { fragmentShader, vertexShader } from './shader'
import { sierraControls } from './sierraControls'
import { airWaterSun, refractedSun } from './sierraOptics'
import { createPortableSpectrum, createSpectrum, dispersion, periods, waveSeeds } from './sierraSpectrum'
import { crestSpray } from './spray'
import { waterTextures } from './textures'

it('round-trips Patch presets and resets to Alaskan defaults without exposing mutable state', () => {
  const water = sierraControls()
  const defaults = { wind: 50, clarity: 120, flow: 60, polar: false, light: 'auto', scene: 'cove' }
  expect(water.get()).toEqual(defaults)
  expect(water.set({ wind: -10, clarity: 200, flow: 46, polar: true })).toEqual({
    ...defaults,
    wind: 0,
    clarity: 160,
    flow: 45,
    polar: true,
  })
  expect(water.set({ wind: 221, clarity: 17, flow: 300 })).toMatchObject({
    wind: 150,
    clarity: 40,
    flow: 120,
  })
  water.get().wind = 33
  expect(water.set({ wind: NaN, clarity: 112, flow: -3 })).toMatchObject({
    wind: 150,
    clarity: 110,
    flow: 24,
  })
  for (const [id, scene, light, wind, clarity, flow] of [
    ['shore', 'cove', 'morning', 50, 100, 60],
    ['paddle', 'kayak', 'morning', 25, 130, 45],
    ['inlet', 'inlet', 'morning', 55, 110, 45],
    ['sunset', 'cruise', 'dusk', 85, 100, 60],
    ['drain', 'drain', 'morning', 50, 80, 48],
    ['race', 'race', 'morning', 30, 115, 30],
  ] as const) {
    expect(water.preset(id)).toEqual({ scene, light, wind, clarity, flow, polar: false })
  }
  expect(water.block.triggers.map((t) => t.id)).toEqual(['reset'])
  expect(water.reset()).toEqual(defaults)
})

const n = 64,
  tau = 2 * Math.PI
const mode = (i: number) => (i < n / 2 ? i : i - n)

it('normalizes directional seed energy by physical slope in both wind directions', () => {
  expect(periods).toEqual([26.4, 5.82])
  expect(dispersion(0)).toBe(0)
  expect(dispersion(100)).toBeCloseTo(Math.sqrt(1055), 10)
  for (const back of [false, true]) {
    const seed = waveSeeds(n, back)
    for (const band of [0, 1]) {
      let power = 0,
        direction = 0
      for (let i = 0; i < n * n; i++) {
        const x = mode(i % n),
          z = mode(Math.floor(i / n)),
          j = 4 * i + 2 * band
        const energy = seed[j] ** 2 + seed[j + 1] ** 2
        direction += z * energy
        power += 0.5 * energy * (Math.sin((tau * x) / n) ** 2 + Math.sin((tau * z) / n) ** 2)
      }
      expect(direction * (back ? -1 : 1)).toBeGreaterThan(0)
      expect((Math.sqrt(power) * n) / periods[band]).toBeCloseTo([0.081, 0.051][band], 7)
    }
  }
})

// Independently sum traveling heights, then take the same centered difference
// used by both render paths. Check boundary wrap as well as interior texels.
it('publishes FFT slopes matching a direct Fourier sum, with all seven half-float mip levels', () => {
  const { texture, update, dispose } = createPortableSpectrum()
  expect(texture.type).toBe(T.HalfFloatType)
  expect(texture.generateMipmaps).toBe(false)
  const levels = texture.mipmaps as T.CompressedTextureMipmap[]
  expect(levels.map((level) => level.width)).toEqual([64, 32, 16, 8, 4, 2, 1])
  const data = texture.image.data as Uint16Array
  for (const [time, back] of [
    [0, 0],
    [1.75, 0],
    [1.75, 1],
    [2.5, 0.5],
  ]) {
    const version = texture.version
    update(time, back)
    update(time, back)
    expect(texture.version).toBe(version + 1)
    const forward = waveSeeds(n),
      reverse = waveSeeds(n, true)
    const seed = forward.map((value, i) => value * (1 - back) + reverse[i] * back)
    for (const band of [0, 1]) {
      // Renormalize the mixed distribution directly, independently of rho.
      let variance = 0
      for (let i = 0; i < n * n; i++) {
        const j = 4 * i + 2 * band
        const x = (tau * (i % n)) / n,
          z = (tau * Math.floor(i / n)) / n
        variance += 0.5 * (seed[j] ** 2 + seed[j + 1] ** 2) * (Math.sin(x) ** 2 + Math.sin(z) ** 2)
      }
      const gain = ([0.081, 0.051][band] * periods[band]) / (n * Math.sqrt(variance))
      const q16 = (v: number) => T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(v))
      const height = (x: number, z: number) => {
        let h = 0
        for (let i = 0; i < n * n; i++) {
          const u = mode(i % n),
            v = mode(Math.floor(i / n)),
            j = 4 * i + band * 2
          const k = (tau * Math.hypot(u, v)) / periods[band]
          const phase = (tau * (u * x + v * z)) / n - time * dispersion(k)
          h += seed[j] * Math.cos(phase) - seed[j + 1] * Math.sin(phase)
        }
        return q16(h * gain)
      }
      for (const [x, z] of [
        [0, 0],
        [13, 7],
        [63, 59],
      ]) {
        const j = 4 * (x + z * n) + band * 2,
          k = (1.1 * n) / periods[band]
        expect(T.DataUtils.fromHalfFloat(data[j])).toBeCloseTo(
          q16(0.5 + k * (height(x - 1, z) - height(x + 1, z))),
          3,
        )
        expect(T.DataUtils.fromHalfFloat(data[j + 1])).toBeCloseTo(
          q16(0.5 + k * (height(x, z - 1) - height(x, z + 1))),
          3,
        )
      }
    }
    for (const value of levels[6].data) expect(T.DataUtils.fromHalfFloat(value)).toBeCloseTo(0.5, 3)
  }
  const released = vi.fn()
  texture.addEventListener('dispose', released)
  dispose()
  expect(released).toHaveBeenCalledTimes(1)

  // Also verify the Node 22 DataUtils.toHalfFloat fallback path when Float16Array is absent.
  const g = globalThis as { Float16Array?: unknown }
  const savedHalf = g.Float16Array
  try {
    g.Float16Array = undefined
    const fallback = createPortableSpectrum({ capabilities: { getMaxAnisotropy: () => 4 } } as never)
    fallback.update(0, 0)
    const fbData = (fallback.texture.mipmaps as { data: Uint16Array }[])[0].data
    const q16 = (v: number) => T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(v))
    const seed = waveSeeds(n, false)
    let variance = 0
    for (let i = 0; i < n * n; i++) {
      const j = 4 * i
      const x = (tau * (i % n)) / n, z = (tau * Math.floor(i / n)) / n
      variance += 0.5 * (seed[j] ** 2 + seed[j + 1] ** 2) * (Math.sin(x) ** 2 + Math.sin(z) ** 2)
    }
    const gain = (0.081 * periods[0]) / (n * Math.sqrt(variance))
    const hAt = (x: number, z: number) => {
      let h = 0
      for (let i = 0; i < n * n; i++) {
        const u = mode(i % n), v = mode(Math.floor(i / n)), j = 4 * i
        const phase = (tau * (u * x + v * z)) / n
        h += seed[j] * Math.cos(phase) - seed[j + 1] * Math.sin(phase)
      }
      return q16(h * gain)
    }
    const k = (1.1 * n) / periods[0]
    for (const [x, z] of [[0, 0], [13, 7], [63, 59]]) {
      const j = 4 * (x + z * n)
      expect(T.DataUtils.fromHalfFloat(fbData[j])).toBeCloseTo(q16(0.5 + k * (hAt(x - 1, z) - hAt(x + 1, z))), 3)
      expect(T.DataUtils.fromHalfFloat(fbData[j + 1])).toBeCloseTo(q16(0.5 + k * (hAt(x, z - 1) - hAt(x, z + 1))), 3)
    }
    fallback.dispose()
  } finally {
    g.Float16Array = savedHalf
  }
})

it('refracts the solar beam and preserves irradiance on a horizontal bed', () => {
  const out = new T.Vector4()
  airWaterSun(out, 1)
  expect(out.x).toBe(1)
  expect(out.y).toBeCloseTo((0.333 / 2.333) ** 2, 8)
  expect(airWaterSun(out, 0, 0, 0.25).toArray().slice(1)).toEqual([1, 0.75, 0.75])
  const ray = new T.Vector3(0.6, 0.8, 0)
  const bed = refractedSun(new T.Vector4(), ray)
  expect(bed.x).toBeCloseTo(0.6 / 1.333, 8)
  expect(bed.y * bed.w).toBeCloseTo(0.8, 8)
  expect(airWaterSun(out, ray.y).x * bed.y).toBeCloseTo(1, 8)
})

it('cuts glare to six percent at Brewster incidence with a vertical analyser', () => {
  // Evaluate the actual scalar GLSL, supplying the s projection for an
  // upright camera and a horizontal surface (analyser parallel to p).
  const body = fragmentShader
    .match(/float filmFresnel\([^)]*\)\{([\s\S]*?)\n  \}/)![1]
    .replace(/float v=.*?;/, '')
    .replace(/vec3 up=[\s\S]*?float s2=.*?;/, 'const s2=0;')
    .replaceAll('float ', 'let ')
    .replaceAll('sqrt(', 'Math.sqrt(')
  const evaluate = new Function('v', 'path', 'climate', 'smoothstep', 'mix', body)
  const f = (angle: number, polar: boolean) =>
    evaluate(Math.cos(angle), 1, { w: Number(polar) }, smooth, T.MathUtils.lerp)
  const brewster = Math.atan(1.333)
  expect(f(brewster, true) / f(brewster, false)).toBeCloseTo(0.06, 6)
  expect(f(0, true)).toBeCloseTo(f(0, false), 6)
  expect(fragmentShader).toContain('glint*=1.+1.88*h*(2.*projected-z)/(h*h+z*z);')
})

function rendererStub(device = 'Intel UHD', floatTargets = true) {
  const original = new T.WebGLRenderTarget(8, 8)
  let target = original
  const passes: T.ShaderMaterial[] = []
  const targets = new Set<T.WebGLRenderTarget>()
  const geometry = new Set<T.BufferGeometry>()
  const renderer = {
    autoClear: true,
    extensions: { has: (name: string) => floatTargets && name === 'EXT_color_buffer_float' },
    capabilities: { getMaxAnisotropy: () => 8 },
    getContext: () => ({ getExtension: () => null, getParameter: () => device }),
    getRenderTarget: () => target,
    setRenderTarget(next: T.WebGLRenderTarget) {
      target = next
    },
    render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
      passes.push(mesh.material)
      targets.add(target)
      geometry.add(mesh.geometry)
    },
  } as unknown as T.WebGLRenderer
  return { renderer, original, passes, targets, geometry }
}

it('selects portable FFT for software and devices without float targets', () => {
  for (const { renderer } of [rendererStub('SwiftShader'), rendererStub('Intel UHD', false)]) {
    const spectrum = createSpectrum(renderer)
    expect(spectrum.texture).toBeInstanceOf(T.DataTexture)
    spectrum.dispose()
  }
})

it('restores the parent target after Stockham passes, including failed draws, and releases resources', () => {
  const { renderer, original, passes, targets, geometry } = rendererStub()
  const spectrum = createSpectrum(renderer)
  const fail = vi.spyOn(renderer, 'render').mockImplementationOnce(() => {
    throw new Error('interrupted')
  })
  expect(() => spectrum.update(1)).toThrow('interrupted')
  expect(renderer.getRenderTarget()).toBe(original)
  expect(renderer.autoClear).toBe(true)
  fail.mockRestore()
  spectrum.update(1)
  spectrum.update(1)
  expect(passes).toHaveLength(8)
  expect(renderer.getRenderTarget()).toBe(original)
  expect(targets.size).toBe(4)
  expect(spectrum.texture.generateMipmaps).toBe(true)
  const uniforms = passes[0].uniforms
  const resources = [...targets, ...geometry, ...new Set(passes), uniforms.seed.value, uniforms.lake.value]
  const released = resources.map((resource) => vi.spyOn(resource, 'dispose'))
  spectrum.dispose()
  for (const spy of released) expect(spy).toHaveBeenCalledTimes(1)
  original.dispose()
})

it('keeps procedural fallbacks until both bed maps arrive and handles disposal during loading', () => {
  const maps: T.Texture[] = [],
    complete: (() => void)[] = []
  vi.stubGlobal('document', {})
  const loader = vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation((_url, ready) => {
    const map = new T.Texture<HTMLImageElement>()
    maps.push(map)
    complete.push(() => ready?.(map))
    return map
  })
  try {
    const { uniforms, dispose } = waterTextures()
    const packed = uniforms.stones.value
    const released = [packed, uniforms.waves.value, ...maps].map((map) => vi.spyOn(map, 'dispose'))
    complete[1]()
    expect(uniforms.stones.value).toBe(packed)
    expect(uniforms.pebblesReady.value).toBe(false)
    complete[0]()
    expect(uniforms.stones.value.colorSpace).toBe(T.SRGBColorSpace)
    expect(uniforms.stoneNormal.value).toBe(maps[1])
    expect(uniforms.pebblesReady.value).toBe(true)
    dispose()
    complete[2]()
    expect(uniforms.frothMap.value).toBe(uniforms.waves.value)
    for (const spy of released) expect(spy).toHaveBeenCalledTimes(1)
  } finally {
    loader.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('couples controls to local wind and optics while preserving frozen state', () => {
  const scene = new T.Scene(),
    field = new T.Texture()
  const river = glacialRiver(scene, field, () => -2, false)
  const pool = river.createPool()
  pool.add({
    position: new Float32Array([-1, 0, -2, 1, 0, -2, 0, 0, -3]),
    lane: new Float32Array(6),
    flow: new Float32Array(12),
    response: new Float32Array(3),
    index: [0, 1, 2],
    sphere: new T.Sphere(new T.Vector3(0, 0, -2), 2),
  })
  pool.flush()
  const mesh = scene.children.find((o) => o instanceof T.Mesh && o.geometry.hasAttribute('flow')) as T.Mesh<
    T.BufferGeometry,
    T.ShaderMaterial
  >
  expect(mesh.renderOrder).toBe(3)
  // The snow on frozen lakes shares the water's buffers, and is drawn only while they are frozen.
  const drifts = scene.children.filter(o => o instanceof T.Mesh && o.geometry.hasAttribute('flow') && o !== mesh) as T.Mesh[]
  expect(drifts).toHaveLength(1)
  expect(drifts[0].geometry).toBe(mesh.geometry)
  expect([mesh.visible, drifts[0].visible]).toEqual([true, false])
  const u = mesh.material.uniforms
  const wx = new Atmosphere(),
    eye = new T.Vector3()
  wx.set({ wx: 8, wz: -2 }, 0)
  river.season(seasonModifiers('winter'))
  expect(drifts[0].visible).toBe(true)
  river.waterControls.set({ wind: 0, flow: 90, clarity: 155, polar: true, light: 'dusk' })
  river(1, eye, wx)
  expect(u.winds.value[4].length()).toBe(0)
  expect(u.discharge.value).toBe(1.5)
  expect(u.climate.value.toArray()).toEqual([1, 0, 1.55, 1])
  river.waterControls.reset()
  river(2, eye, wx)
  expect(u.winds.value[4].x).toBeCloseTo(wx.windAt(0, 10, 0).x)
  expect(u.climate.value.z).toBe(1.2)
  expect(u.freeze.value).toBe(true)
  river.season(seasonModifiers('spring-breakup'))
  river.waterControls.preset('drain')
  expect(u.freeze.value).toBe(false)
  expect(u.stageM.value).toBe(0.85)
  // A cached mirror still needs a fresh wave texture each frame.
  const { renderer, original } = rendererStub('SwiftShader')
  const camera = new T.PerspectiveCamera()
  camera.position.y = 1
  camera.updateMatrixWorld()
  const reflect = vi.fn(() => expect(u.windMap.value.type).toBe(T.HalfFloatType))
  Object.assign(renderer, {
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
    state: { buffers: { depth: { setMask() {} } } },
    render: reflect,
  })
  river.prepare(renderer, scene, camera)
  const version = u.windMap.value.version
  river(3, eye, wx)
  river.prepare(renderer, scene, camera)
  expect(reflect).toHaveBeenCalledTimes(1)
  expect(u.windMap.value.version).toBe(version + 1)
  const released = [u.stones.value, u.waves.value, u.windMap.value, field].map((map) =>
    vi.spyOn(map, 'dispose'),
  )
  mesh.material.dispose()
  expect(released.map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1, 0])
  original.dispose()
  field.dispose()
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) =>
    expand(T.ShaderChunk[key]),
  )
}

function validate(shader: { vertexShader: string; fragmentShader: string }) {
  for (const stage of ['vert', 'frag']) {
    const vertex = stage === 'vert'
    const input = `#version 300 es
      precision highp float;
      precision highp int;
      uniform mat4 viewMatrix;
      uniform vec3 cameraPosition;
      uniform bool isOrthographic;
      #define texture2D texture
      #define average threeAverage
      ${
        vertex
          ? `#define varying out
        #define attribute in
        in vec3 position, normal;
        in vec2 uv;
        uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
        uniform mat3 normalMatrix;`
          : `#define varying in
        #define gl_FragColor fragColor
        out vec4 fragColor;
        vec4 linearToOutputTexel(vec4 c){return c;}`
      }
      ${expand(vertex ? shader.vertexShader : shader.fragmentShader).replace(/\bNUM_\w+\b/g, '0')}`
    const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  }
}

// Production switches both paths with uniforms. Specialize their values
// here in addition to validating the actual dynamic programs below.
function validateWaterVariants(shader: { vertexShader: string; fragmentShader: string }) {
  for (const freeze of [false, true]) for (const ready of [false, true]) {
    validate({
      vertexShader: shader.vertexShader.replace('uniform bool freeze;', `const bool freeze = ${freeze};`),
      fragmentShader: shader.fragmentShader.replace('uniform bool pebblesReady;', `const bool pebblesReady = ${ready};`),
    })
  }
}

it('takes derivatives only in the uniform prefix of main and uses explicit texture footprints', () => {
  const [helpers, main] = fragmentShader.split('void main()')
  const derivative = /\b(dFdx|dFdy|fwidth)\s*\(/
  expect(helpers).not.toMatch(derivative)
  const branch = main.indexOf('if(gravelPass')
  expect(branch).toBeGreaterThan(0)
  expect(main.slice(branch)).not.toMatch(derivative)
  expect(vertexShader + fragmentShader).not.toMatch(/\b(texture|texture2D)\s*\(/)
})

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)(
  'compiles base, weather-patched and Stockham shader stages in GLSL ES 3.00',
  () => {
    validate({ vertexShader, fragmentShader })
    validateWaterVariants({ vertexShader, fragmentShader })
    const scene = new T.Scene()
    weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
    const material = new T.ShaderMaterial({ vertexShader, fragmentShader })
    const geometry = new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
    const { renderer, passes } = rendererStub()
    const shader = { vertexShader, fragmentShader, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, renderer)
    expect(shader.fragmentShader).toContain('#define WX_CLOUD_LIGHT')
    validate(shader)
    const spectrum = createSpectrum(renderer)
    spectrum.update(1, 0.5)
    for (const pass of new Set(passes)) validate(pass)
    spectrum.dispose()
    geometry.dispose()
    material.dispose()
    const sky = scene.children.find(
      (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
    ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
    sky.material.dispose()
  },
)

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each([false, true])('compiles the dome, cascades, spray and post stages with fog debug=%s', debug => {
    const scene = new T.Scene(), field = new T.Texture()
    vi.stubGlobal('location', { search: debug ? '?debug=fog' : '' })
    try {
      const water = new T.ShaderMaterial({ vertexShader, fragmentShader })
      const tile = new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4))
      scene.add(new T.Mesh(tile, water))
      const spray = crestSpray(scene, water)
      const mist = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('rapid')) as T.Mesh<
        T.InstancedBufferGeometry, T.ShaderMaterial
      >
      validate(mist.material)
      cascades(scene, field, { value: 0 })
      weather(scene, field).system.update(new T.PerspectiveCamera())
      const river = { vertexShader, fragmentShader, uniforms: {} } as T.WebGLProgramParametersWithUniforms
      water.onBeforeCompile(river, {} as T.WebGLRenderer)
      expect(river.fragmentShader).toContain('#define WX_CLOUD_LIGHT')
      expect(river.fragmentShader.includes('vec3(fogged.a)')).toBe(debug)
      validateWaterVariants(river)
      const plumes = {
        vertexShader: mist.material.vertexShader, fragmentShader: mist.material.fragmentShader, uniforms: {},
      } as T.WebGLProgramParametersWithUniforms
      mist.material.onBeforeCompile(plumes, {} as T.WebGLRenderer)
      expect(plumes.fragmentShader).toContain('gl_FragColor.rgb *= wxLight')
      validate(plumes)
      spray.dispose()
      tile.dispose()
      water.dispose()
      const programs = new Set<string>()
      for (const mesh of scene.children) {
        if (!(mesh instanceof T.Mesh && mesh.material instanceof T.ShaderMaterial)) continue
        const m = mesh.material
        if (!(m.userData.sceneLit || m.defines.WX_SKY) || programs.has(m.fragmentShader)) continue
        programs.add(m.fragmentShader)
        const shader = { vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms: {} } as T.WebGLProgramParametersWithUniforms
        m.onBeforeCompile(shader, {} as T.WebGLRenderer)
        if (m.defines.WX_SKY) shader.fragmentShader = '#define WX_SKY 1\n' + shader.fragmentShader
        validate(shader)
      }
      expect(programs.size).toBe(3)
      if (!debug) for (const temporal of [false, true]) {
        validate({ vertexShader: fullscreen, fragmentShader: '#define CAMERA_HDR\n#define MOTION\n' + cameraImage(temporal) })
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
