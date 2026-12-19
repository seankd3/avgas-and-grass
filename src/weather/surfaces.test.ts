import { smooth } from '../land'
import { scattering } from '../sky/dome'
import { cameraImage } from '../render/post/camera'
import * as T from 'three'
import { expect, it } from 'vitest'
import { shoulders } from '../env/shoulders'
import { understory } from '../env/understory'
import { treeline } from '../env/treeline'
import { cascades } from '../env/water/cascades'
import { vertexShader as riverVert, fragmentShader as riverFrag } from '../env/water/shader'
import { grass } from '../fx/brush'
import { rotation } from '../fx/engine'
import { propeller } from '../sim/gear'
import { weather } from '../env/weather'

it('binds each streamed surface material once and stops listening when the world is released', () => {
  const scene = new T.Scene()
  const field = new T.Texture()
  const light = weather(scene, field)
  light.system.update(new T.PerspectiveCamera())
  const ground = new T.MeshLambertMaterial()
  const channel = new T.ShaderMaterial()
  const tile = () => {
    const mesh = new T.Mesh(new T.BufferGeometry(), ground)
    mesh.geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    const river = new T.Mesh(new T.BufferGeometry(), channel)
    river.geometry.setAttribute('flow', new T.Float32BufferAttribute([], 4))
    mesh.add(river)
    return mesh
  }
  const before = ground.onBeforeCompile
  scene.add(tile())
  const patched = ground.onBeforeCompile
  expect(patched).not.toBe(before)
  expect(channel.customProgramCacheKey()).toContain('mist-water')
  expect(channel.blendSrc).toBe(T.SrcAlphaFactor)
  expect(channel.blendDstAlpha).toBe(T.OneFactor)
  scene.add(tile())
  expect(ground.onBeforeCompile).toBe(patched)
  const aircraft = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial())
  const root = new T.Group()
  scene.add(root)
  root.add(aircraft)
  expect(aircraft.material.onBeforeCompile).not.toBe(before)
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
  expect(aircraft.material.onBeforeCompile).toBe(before)
  expect(ground.onBeforeCompile).toBe(before)
  const late = tile()
  late.material = new T.MeshLambertMaterial()
  scene.add(late)
  expect(late.material.onBeforeCompile).toBe(before)
})

it('keeps the same world fog on both sides of the deck and preserves foliage coverage', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  system.set('freezingFog', 0)
  const camera = new T.PerspectiveCamera()
  const leaves = new T.MeshBasicMaterial({ alphaToCoverage: true })
  const crowns = new T.PointsMaterial({ alphaToCoverage: true })
  scene.add(new T.InstancedMesh(new T.PlaneGeometry(), leaves, 1))
  system.update(camera)
  scene.add(new T.Points(new T.BufferGeometry(), crowns))
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  const { wxAir, wxHaze, wxDeck } = sky.material.uniforms
  const state = () => [wxAir, wxHaze, wxDeck].map((u) => u.value.toArray())
  const below = state()
  for (const height of [70, 134, 310]) {
    camera.position.y = height
    system.update(camera)
    expect(state()).toEqual(below)
  }
  for (const [material, source] of [[leaves, T.ShaderLib.basic], [crowns, T.ShaderLib.points]] as const) {
    const shader = { ...source, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.uniforms.wxDeck).toBe(wxDeck)
    expect(shader.vertexShader).toContain('mvPosition.xyz')
    expect(shader.fragmentShader).not.toContain('#include <fog_fragment>')
    expect(shader.fragmentShader).toMatch(/wxIntegrate\(gl_FragColor.rgb[^]*#include <tonemapping_fragment>/)
    expect(material.alphaToCoverage).toBe(true)
    expect(material.blending).toBe(T.CustomBlending)
    expect(material.blendSrcAlpha).toBe(T.ZeroFactor)
    expect(material.blendDstAlpha).toBe(T.OneFactor)
  }
  sky.material.dispose()
  expect(crowns.blending).toBe(T.NormalBlending)
})

function compile(material: T.Material, source: { vertexShader: string; fragmentShader: string }) {
  const shader = {
    vertexShader: source.vertexShader,
    fragmentShader: source.fragmentShader,
    uniforms: {},
  } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('keeps the wind and spinning disc inside the fog when effects restart on retained meshes', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  shoulders(scene)
  const plot = scene.children.find(o => o.renderOrder === 2) as T.Mesh
  const root = new T.Group(), hub = new T.Group()
  const disc: T.Mesh = new T.Mesh(new T.CircleGeometry(propeller.radius), new T.MeshBasicMaterial())
  hub.add(new T.Group())
  root.add(hub, disc)
  scene.add(root)
  const original = plot.material
  const camera = new T.PerspectiveCamera()
  system.set('freezingFog', 0)
  for (let pass = 0; pass < 2; pass++) {
    const blades = grass(scene)!, prop = rotation(root)!
    system.update(camera)
    const brush = compile(plot.material as T.Material, T.ShaderLib.lambert)
    const spinning = compile(disc.material as T.Material, disc.material as T.ShaderMaterial)
    expect(brush.vertexShader).toContain('uniform vec4 wash')
    expect(brush.vertexShader).toContain('vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );')
    expect(brush.fragmentShader).toContain('normal *= faceDirection;')
    expect(spinning.vertexShader).toContain('vec4 mvPosition')
    expect(brush.uniforms.wxDeck).toBeDefined()
    expect(spinning.uniforms.wxDeck).toBe(brush.uniforms.wxDeck)
    for (const shader of [brush, spinning]) {
      expect(shader.fragmentShader.match(/wxIntegrate\(gl_FragColor.rgb/g)).toHaveLength(1)
    }
    prop.dispose()
    blades.dispose()
    expect(plot.material).toBe(original)
  }
})

it('attenuates additive light without adding a second copy of the air over the background', () => {
  const scene = new T.Scene(), holder = new T.Mesh()
  const { system } = weather(scene, new T.Texture())
  scene.add(holder)
  system.update(new T.PerspectiveCamera())
  const lamp = new T.SpriteMaterial({ blending: T.AdditiveBlending })
  const smoke = new T.SpriteMaterial()
  holder.add(new T.Sprite(lamp), new T.Sprite(smoke))
  const glow = compile(lamp, T.ShaderLib.sprite), plume = compile(smoke, T.ShaderLib.sprite)
  expect(glow.uniforms.wxHaze).toBeDefined()
  expect(glow.uniforms.wxHaze).toBe(plume.uniforms.wxHaze)
  expect(lamp.customProgramCacheKey()).not.toBe(smoke.customProgramCacheKey())
  expect(glow.fragmentShader).toContain('gl_FragColor.rgb*fogged.a')
  expect(plume.fragmentShader).toContain('result=fogged.rgb')
})

it('dusts brush and distant crowns with the same snow as the sky without replacing coverage', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const atlas = new T.Texture()
  const brush = new T.Mesh(new T.PlaneGeometry(), understory(atlas, new T.Texture(), { value: new T.DataArrayTexture() }))
  const trees = treeline()(0, 0, { roots: new Float32Array([0, 0, -950]), trees: new Float32Array([1, 16]) })!
  scene.add(brush, trees)
  system.set('snow', 0)
  system.update(camera)
  const cover = compile(brush.material, T.ShaderLib.basic)
  const crowns = compile(trees.material, T.ShaderLib.points)
  expect(cover.uniforms.wxSnow.value).toBe(1)
  expect(crowns.uniforms.wxSnow).toBe(cover.uniforms.wxSnow)
  expect(cover.fragmentShader).toContain('diffuseColor.a *= coverFade')
  expect(crowns.fragmentShader).toContain('foliage(sampleColor,visibility)')
  for (const shader of [cover, crowns]) {
    expect(shader.fragmentShader).toMatch(/foliageSnow\(diffuseColor\.rgb,wxSnow\)[^]*wxIntegrate\(gl_FragColor\.rgb/)
  }
  system.set('clear', 0)
  system.update(camera)
  expect(crowns.uniforms.wxSnow.value).toBe(0)
})

it('skips wxIntegrate on non-fog interior materials while preserving daylight envMap scaling', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  const cabin = new T.MeshStandardMaterial({ fog: false, envMap: new T.Texture(), envMapIntensity: 0.8 })
  const origCompile = cabin.onBeforeCompile
  scene.add(new T.Mesh(new T.PlaneGeometry(), cabin))
  system.clock.setTime(2)
  system.update(new T.PerspectiveCamera())
  expect(cabin.onBeforeCompile).toBe(origCompile)
  expect(cabin.envMapIntensity).toBeLessThan(0.8)
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
  expect(cabin.envMapIntensity).toBe(0.8)
})

it('fogs sceneLit cascade and mist shaders without double-multiplying wxLight and uses billboard mvPosition for mist', () => {
  const scene = new T.Scene(), field = new T.Texture()
  const { system } = weather(scene, field)
  cascades(scene, field, { value: 0 })
  system.update(new T.PerspectiveCamera())
  const meshes = scene.children.filter(
    (o): o is T.Mesh => o instanceof T.Mesh && o.material instanceof T.ShaderMaterial && !!o.material.userData?.sceneLit,
  )
  expect(meshes.length).toBeGreaterThanOrEqual(2)
  const mistMesh = meshes.find((m) => m.geometry instanceof T.PlaneGeometry)!
  const fallMesh = meshes.find((m) => !(m.geometry instanceof T.PlaneGeometry))!
  expect(mistMesh).toBeDefined()
  expect(fallMesh).toBeDefined()
  for (const mesh of [mistMesh, fallMesh]) {
    const mat = mesh.material as T.ShaderMaterial
    const compiled = compile(mat, mat)
    expect(compiled.fragmentShader).toContain('wxIntegrate(gl_FragColor.rgb')
    expect(compiled.fragmentShader).not.toContain('gl_FragColor.rgb *= wxLight;')
  }
  const compiledMist = compile(mistMesh.material as T.ShaderMaterial, mistMesh.material as T.ShaderMaterial)
  expect(compiledMist.vertexShader).toContain('wxRay=(vec4(mvPosition.xyz,0.)*viewMatrix).xyz;')
  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})

it('integrates mirrored aerial legs accurately, eliminates whiteout wind leak, and avoids implicit reads in water surface()', () => {
  const scene = new T.Scene(), field = new T.Texture()
  const { system } = weather(scene, field)
  const waterMat = new T.ShaderMaterial({ vertexShader: riverVert, fragmentShader: riverFrag })
  const geom = new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4))
  scene.add(new T.Mesh(geom, waterMat))
  system.update(new T.PerspectiveCamera())
  const compiled = compile(waterMat, waterMat)
  const frag = compiled.fragmentShader

  // Extract and evaluate the compiled GLSL wxAerialDepth + wxAerial directly.
  const depthFn = frag.match(/float wxAerialDepth\([^)]*\)\{[\s\S]*?\n  \}/)?.[0]
  const aerialFn = frag.match(/float wxAerial\([^)]*\)\{[\s\S]*?\n  \}/)?.[0]
  expect(depthFn).toBeDefined()
  expect(aerialFn).toBeDefined()
  const toJs = (glsl: string) =>
    glsl
      .replace(/float\s+(\w+)\s*\(([^)]*)\)/g, (_, name, params) =>
        `function ${name}(${params.replace(/\bfloat\s+/g, '')})`,
      )
      .replace(/\bfloat\s+(\w+)/g, 'let $1')
      .replace(/\b(abs|exp|min|max)\(/g, 'Math.$1(')
  const evalAerial = new Function(
    'cameraPosition',
    'wxHaze',
    'distanceM',
    'slope',
    `${toJs(depthFn!)}\n${toJs(aerialFn!)}\nreturn wxAerial(distanceM, slope);`,
  ) as (cam: { y: number }, haze: { w: number }, d: number, s: number) => number

  // Overcast mirrored ray from y=-600 climbing to y=+600 over 12 km splits at y=0.
  const overcastW = 0.975
  const exactLeg = (y0: number, len: number, s: number) => {
    const r = (len * s) / 1200
    return len * ((1 - Math.exp(-r)) / r) * Math.exp(-y0 / 1200)
  }
  const expectedMirror = Math.exp(-0.00015 * overcastW * (exactLeg(600, 6000, -0.1) + exactLeg(0, 6000, 0.1)))
  expect(evalAerial({ y: -600 }, { w: overcastW }, 12000, 0.1)).toBeCloseTo(expectedMirror, 5)
  // Real-camera ray above sea level remains identical to the single-leg integral.
  const expectedDirect = Math.exp(-0.00015 * overcastW * exactLeg(600, 12000, 0.05))
  expect(evalAerial({ y: 600 }, { w: overcastW }, 12000, 0.05)).toBeCloseTo(expectedDirect, 5)

  // Evaluate the compiled water reflection fog blend under whiteout and clear air.
  const resultExpr = frag.match(/vec3 result=\(([^;]+)\);/)?.[1]
  expect(resultExpr).toBeDefined()
  expect(frag).toContain('wxReflCol = rawSky;')
  const evalResult = new Function(
    'fogged',
    'gl_FragColor',
    'wxReflW',
    'wxReflCol',
    `return ${resultExpr!.replace(/\.rgb\b/g, '.rgb').replace(/\.a\b/g, '.a')};`,
  ) as (
    fogged: { rgb: number; a: number },
    fragCol: { rgb: number },
    w: number,
    refl: number,
  ) => number
  const fresnel = 0.952, windGain = 1.1254, catspaw = 1, rawSky = 0.8, body = 0.05
  const modulatedSky = rawSky * (1 - 0.12 * catspaw * (1 - fresnel))
  const fragRgb = ((1 - fresnel) * body + fresnel * modulatedSky) * windGain
  // Complete whiteout (T=0, S=rawSky): windGain and catspaw must vanish completely.
  expect(evalResult({ rgb: rawSky, a: 0 }, { rgb: fragRgb }, fresnel, rawSky)).toBeCloseTo(rawSky, 6)
  // Clear air (T=1, S=0): full windGain and catspaw surface modulation remain intact.
  expect(evalResult({ rgb: fragRgb, a: 1 }, { rgb: fragRgb }, fresnel, rawSky)).toBeCloseTo(fragRgb, 6)

  // Ensure zero implicit-LOD texture2D reads remain inside water surface() or breakersGrad(),
  // and verify downward solar absorption uses exact 1/cos(theta_t) >= 1.
  const surfaceBody = riverFrag.slice(riverFrag.indexOf('vec4 surface('), riverFrag.indexOf('void main()'))
  expect(surfaceBody).not.toContain('texture2D(')
  expect(surfaceBody).not.toContain('breakers(')
  expect(surfaceBody).toContain('float invCosSun = inversesqrt(.43722 + .56278 * sun.y * sun.y);')
  expect(1 / Math.sqrt(0.43722 + 0.56278 * 0.7 * 0.7)).toBeCloseTo(1.1843, 3)

  const sky = scene.children.find(
    (o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry,
  ) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})

it('bounds the 20.75 h mountains by the exposed dome along each clear ray, including the anti-solar belt', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const ground = new T.MeshLambertMaterial()
  scene.add(new T.Mesh(new T.BufferGeometry().setAttribute('biome', new T.Float32BufferAttribute([], 4)), ground))
  camera.position.set(-2350, 810, 21850)
  camera.lookAt(-600, 250, 25900)
  system.clock.setTime(20.75)
  system.update(camera)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as
    T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  const { uniforms, fragmentShader: source } = compile(ground, T.ShaderLib.lambert)
  for (const key of ['skyView', 'solar', 'gain']) expect(uniforms[key]).toBe(sky.material.uniforms[key])
  expect(source).toContain('#define WX_TERRAIN')
  expect(source).toContain(scattering)
  expect(sky.material.fragmentShader).toContain(scattering)
  // Run the compiled clear-air blend channel by channel, at actual texel
  // centres of the warped sky table. No clouds or low fog at this height.
  const clear = source.match(/float wxClearAir\([^)]*\)\{([^}]+)\}/)![1]
  const grazing = source.match(/float wxGrazing\(\)\{([^}]+)\}/)![1]
  const tint = source.match(/vec3 wxClearTint\([^)]*\)\{([^}]+)\}/)![1]
  const blend = source.slice(source.indexOf('float clearAir='), source.indexOf('// Apply low-altitude'))
  const toChannel = (glsl: string) =>
    glsl
      .replace(/#(ifdef WX_TERRAIN|endif)/g, '')
      .replace(/(float|vec3) /g, 'let ')
      .replace(/vec3\(([^)]+)\)/g, '([$1][ch])')
  const evaluate = new Function(
    'smoothstep', 'limit', 'd', 'solar', 'wxSun', 'wxHaze', 'mu', 'gain', 'skyScatter', 'surface', 'wxLight', 'ch',
    `const {exp,max,min,abs,pow}=Math, mix=(a,b,t)=>a+(b-a)*t, cameraPosition={y:810}, haze=0;
     let aerial=1;
     function wxClearAir(limit,slope){${toChannel(clear)}}
     function wxGrazing(){${toChannel(grazing)}}
     function wxClearTint(limit,slope,mu){${toChannel(tint)}}
     ${toChannel(blend)}
     return surface*aerial+scatter;`)
  const data = uniforms.skyView.value.image.data as Uint16Array
  const gain = uniforms.gain.value, solar = uniforms.solar.value
  const wxSun = uniforms.wxSun.value, wxHaze = uniforms.wxHaze.value
  let excess = -Infinity, error = 0
  for (const distance of [4000, 6500, 12000, 19000, 23500]) for (let j = 0; j <= 12; j++) for (let i = 0; i < 32; i++) {
    const ray = { y: (j / 31) ** 2 }
    const azCos = 1 - 2 * (i / 31) ** 2
    const horiz = Math.sqrt(Math.max(0, 1 - ray.y * ray.y))
    const sunHoriz = Math.sqrt(Math.max(0, 1 - wxSun.y * wxSun.y))
    const mu = Math.max(0, horiz * sunHoriz * azCos + ray.y * wxSun.y)
    let difference = 0
    for (const [c, weight] of [.2126, .7152, .0722].entries()) {
      const texel = T.DataUtils.fromHalfFloat(data[4 * (j * 32 + i) + c])
      const result = evaluate(smooth, distance, ray, solar, wxSun, wxHaze, mu, gain, () => texel, 1, uniforms.wxLight.value.toArray()[c], c)
      difference += weight * (result - texel * gain)
    }
    excess = Math.max(excess, difference)
    if (distance === 23500) error = Math.max(error, Math.abs(difference))
  }
  expect(excess).toBeLessThan(1e-6)
  expect(error).toBeLessThan(1e-6)
  sky.material.dispose()
})

it('adds directional dawn Mie forward-scattering while preserving the anti-solar twilight clamp', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const ground = new T.MeshLambertMaterial()
  scene.add(new T.Mesh(new T.BufferGeometry().setAttribute('biome', new T.Float32BufferAttribute([], 4)), ground))
  system.update(camera)
  const source = compile(ground, T.ShaderLib.lambert).fragmentShader
  const grazing = source.match(/float wxGrazing\(\)\{([^}]+)\}/)![1]
  const tint = source.match(/vec3 wxClearTint\([^)]*\)\{([^}]+)\}/)![1]
  const toChannel = (glsl: string) =>
    glsl.replace(/(float|vec3) /g, 'let ').replace(/vec3\(([^)]+)\)/g, '([$1][ch])')
  const evalTint = new Function(
    'smoothstep', 'cameraPosition', 'wxSun', 'wxHaze', 'wxLight', 'limit', 'slope', 'mu', 'ch',
    `const {exp,max,min,abs,pow}=Math, mix=(a,b,t)=>a+(b-a)*t;
     function wxGrazing(){${toChannel(grazing)}}
     function wxClearTint(limit,slope,mu){${toChannel(tint)}}
     return { grazing: wxGrazing(), tint: wxClearTint(limit, slope, mu) };`,
  ) as (
    s: typeof smooth, cam: { y: number }, sun: { y: number }, haze: { w: number },
    light: number, limit: number, slope: number, mu: number, ch: number,
  ) => { grazing: number; tint: number }

  // Dawn (wxSun.y = 0.12, clear wxHaze.w = 0): wxGrazing() === 1 and sunward Mie glows warm amber-gold.
  const sunward = [0, 1, 2].map(c => evalTint(smooth, { y: 120 }, { y: 0.12 }, { w: 0 }, 1, 3000, 0.02, 0.98, c))
  const antisolar = [0, 1, 2].map(c => evalTint(smooth, { y: 120 }, { y: 0.12 }, { w: 0 }, 1, 3000, 0.02, 0, c))
  expect(sunward[0].grazing).toBe(1)
  expect(sunward[0].tint).toBeGreaterThan(antisolar[0].tint * 2.5)
  expect(sunward[0].tint).toBeGreaterThan(sunward[2].tint) // warm amber-gold (R > B)
  expect(antisolar[2].tint).toBeGreaterThan(antisolar[0].tint) // cool aerial blue-silver away from sun
  // Height stratification: high alpine air thins the Mie forward glow compared to valley air.
  const aloft = evalTint(smooth, { y: 1800 }, { y: 0.12 }, { w: 0 }, 1, 3000, 0.02, 0.98, 0)
  expect(aloft.tint).toBeLessThan(sunward[0].tint)
  // Overcast suppresses clear-air Mie forward glow.
  const overcast = evalTint(smooth, { y: 120 }, { y: 0.12 }, { w: 1 }, 1, 3000, 0.02, 0.98, 0)
  expect(overcast.grazing).toBe(0)
  expect(overcast.tint).toBeCloseTo(antisolar[0].tint, 6)
  // Early horizon blend starts at 1400 m (not 4000 m).
  expect(source).toContain('smoothstep(1400.,11000.,limit)')
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as
    T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})

it('uses half-res cloud buffers, clipped grazing march steps, sky-cloud reuse past slab exit, and pre-sharpen cloud compositing', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  const volume = clouds.volumetric
  const draws: { target: T.WebGLRenderTarget | null; shader: T.ShaderMaterial }[] = []
  let bound: T.WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true,
    getRenderTarget: () => bound,
    setRenderTarget(t: T.WebGLRenderTarget | null) { bound = t },
    render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
      draws.push({ target: bound, shader: mesh.material })
    },
  } as unknown as T.WebGLRenderer
  system.set('clear', 0)
  system.update(camera)
  const depth = new T.DepthTexture(1280, 720)
  volume.renderSky(renderer, camera, 1280, 720)
  volume.renderScene(renderer, camera, depth, 1280, 720)
  expect(draws).toHaveLength(2)
  // Half-resolution cloud buffers (640x360 for 1280x720 world).
  expect([draws[0].target!.width, draws[0].target!.height]).toEqual([640, 360])
  expect([draws[1].target!.width, draws[1].target!.height]).toEqual([640, 360])

  const skyShader = draws[0].shader.fragmentShader
  const sceneShader = draws[1].shader.fragmentShader
  // Non-periodic integer hash grain, stride band-limiting, clipped marchEnd before step/stride, and raised grazing step budget.
  expect(skyShader).toContain('0x7feb352du')
  expect(skyShader).toContain('smoothstep(140.,480.,stride)')
  expect(skyShader).toContain('float marchEnd=min(end,limit);')
  expect(skyShader).not.toContain('wxHalfRate')
  const stepExpr = skyShader.match(/float steps=([^;]+);/)![1]
  const evalSteps = new Function('smoothstep', 'spanLen',
    `const mix=(a,b,t)=>a+(b-a)*t; return ${stepExpr};`) as (s: typeof smooth, spanLen: number) => number
  const overheadSteps = evalSteps(smooth, 500)
  const grazingSteps = evalSteps(smooth, 12000)
  expect(grazingSteps).toBeGreaterThanOrEqual(36)
  expect(grazingSteps).toBeGreaterThan(overheadSteps * 2)
  // Terrain clipping a 16 km grazing slab at 1.2 km keeps stride fine (< 100 m instead of > 700 m).
  const clippedSpan = Math.min(16000, 1200)
  expect(clippedSpan / evalSteps(smooth, clippedSpan)).toBeLessThan(100)

  // sceneFrag reuses wxSkyCloud whenever terrain lies past the cloud slab exit.
  expect(sceneShader).toContain('limit>=bound.y')
  expect(sceneShader).toContain('textureLod(wxSkyCloud,skyUv,0.)')

  // cameraImage composites terrain clouds before resolveImage(sharpness),
  // skips already-clouded sky (z >= skyCut), reuses wxSkyCloud past slab exit,
  // and falls back smoothly to wxSkyCloud on thin peak tips (wSum <= 1e-4).
  for (const temporal of [false, true]) {
    const camFrag = cameraImage(temporal)
    expect(camFrag.indexOf('applySceneCloud')).toBeLessThan(camFrag.indexOf('resolveImage'))
    expect(camFrag).toContain('if (z >= skyCut || z <= wxMinBound) return c;')
    expect(camFrag).toContain('if (z >= zBound.y')
    expect(camFrag).toContain('float frac = smoothstep(zBound.x, zBound.y, z);')
  }

  depth.dispose()
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as
    T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  sky.material.dispose()
})

it('closes residual sky and ridge contrast only in an opaque snow deck', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system, clouds } = weather(scene, new T.Texture())
  const volume = clouds.volumetric
  const renderer = { getRenderTarget: () => null, setRenderTarget() {}, render() {} } as unknown as T.WebGLRenderer
  const body = cameraImage(false).match(/float whiteout\([^)]*\)\{([^}]+)\}/)![1]
  const weight = new Function('smoothstep', 'snow', 'z', 'trans', body)
  function cover(y: number, z: number, trans: number) {
    camera.position.set(12, y, -264)
    camera.updateMatrixWorld()
    system.update(camera)
    volume.renderSky(renderer, camera, 800, 600)
    return weight(smooth, volume.whiteout, z, trans)
  }
  system.set('snow', 0)
  for (const z of [900, 8000, 26000]) expect(cover(320, z, .0119)).toBe(1)
  expect(cover(320, 100, .01)).toBe(0)
  expect(cover(320, 8000, .15)).toBe(0)
  expect(cover(1300, 8000, .01)).toBe(0)
  system.set('clear', 0)
  expect(cover(1700, 8000, .01)).toBe(0)
})

it('crosses the same clear air in both directions and thins above the valley', () => {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  const material = new T.MeshLambertMaterial()
  scene.add(new T.Mesh(new T.BoxGeometry(), material))
  system.update(new T.PerspectiveCamera())
  const code = compile(material, T.ShaderLib.lambert).fragmentShader
  const body = code.match(/float wxClearAir\([^)]*\)\{([^}]+)\}/)![1]
  const trans = new Function('cameraPosition', 'limit', 'slope', 'smoothstep',
    'const {exp,abs}=Math;' + body.replaceAll('float ', 'let '))
  expect(trans({ y: 0 }, 4000, .4, smooth)).toBeCloseTo(trans({ y: 1600 }, 4000, -.4, smooth), 6)
  expect(trans({ y: 0 }, 4000, 0, smooth)).toBeLessThan(trans({ y: 1600 }, 4000, 0, smooth))
  expect(trans({ y: -500 }, 4000, .25, smooth)).toBeCloseTo(trans({ y: 500 }, 4000, -.25, smooth), 6)
  expect(trans({ y: 0 }, 0, 0, smooth)).toBe(1)
  expect(trans({ y: 0 }, 24000, 0, smooth)).toBe(0)
})
