// @ts-ignore Node typings are omitted from the browser project.
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { smooth } from '../land'
import { airHeight, altitude, clean, dustHeight, dustScatter, earth, gathered } from './air'
import { scattering } from './dome'
import { drawnGround, shrink as airShrink, skyBend } from './haze'
import { multipleScattering } from './multiple'
import { skyRadiance, sunlight } from './scattering'

// Run the compiled terrain shader's own clear-air code, one channel at a
// time, so the checks cover what the graphics card receives.
type Values = {
  y: number; limit: number; slope: number; backdrop: number; surface: number
  sun?: number; overcast?: number; light?: number; ch: number
}
function shaderHaze(source: string) {
  const js = (glsl: string) => glsl
    .replace(/\/\/.*/g, '')
    .replace(/#(ifdef WX_TERRAIN|endif)/g, '')
    .replace(/vec3\(([^()]+)\)/g, '([$1][ch])')
    .replace(/\b(float|vec3) (\w+)\(([^)]*)\)\{/g, (_, _type, name, args) =>
      `function ${name}(${args.replace(/\b(float|vec3) /g, '')}){`)
    .replace(/\b(float|vec3) /g, 'let ')
  const functions = ['float wxExpLeg', 'float wxExpSpan', 'vec3 wxClearAir', 'vec3 wxClearShare', 'float wxDrawnLand']
    .map(name => source.slice(source.indexOf(name + '(')).match(/^[^]*?\n  \}/)![0]).join('\n')
  const blend = source.slice(source.indexOf('vec3 clearAir='), source.indexOf('// Apply low-altitude'))
  const run = new Function('smoothstep', 'v', `
    // One channel at a time, so the light is grey.
    const dot=a=>a, {exp,max,min,abs}=Math, mix=(a,b,t)=>a+(b-a)*t, {ch,limit,backdrop:sky}=v;
    const cameraPosition={y:v.y}, d={y:v.slope}, solar={y:v.sun??.5}, wxHaze={w:v.overcast??0};
    const wxLight=v.light??1, haze=1, aerial=1, gain=1, wxAirBefore=()=>sky, lit=1;
    let surface=v.surface;
    ${js(functions)}
    const land=wxDrawnLand(limit);
    ${js(blend)}
    return {air:clearAir,color:surface*through+scatter,through};`)
  return (v: Values) => run(smooth, v) as { air: number; color: number; through: number }
}
function terrain() {
  const scene = new T.Scene()
  const { system } = weather(scene, new T.Texture())
  const ground = new T.MeshLambertMaterial()
  scene.add(new T.Mesh(new T.BufferGeometry().setAttribute('biome', new T.Float32BufferAttribute([], 4)), ground))
  system.update(new T.PerspectiveCamera())
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  ground.onBeforeCompile(shader, {} as T.WebGLRenderer)
  const dome = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as
    T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  return { system, uniforms: shader.uniforms, source: shader.fragmentShader, dome: dome.material }
}
const { system, uniforms, source, dome } = terrain()
const haze = shaderHaze(source)
const channels = [0, 1, 2]
// The same shader with other air in it: every coefficient and height set.
function medium(extinction: number) {
  const { rayleigh, mie } = clean, shrink = airShrink / 1000, text = (n: number) => n.toExponential(6)
  return shaderHaze(source
    .replaceAll(`vec3(${rayleigh.map(k => text(k * shrink))})`, `vec3(${Array(3).fill(text(extinction))})`)
    .replaceAll(text(mie * shrink), text(0))
    .replaceAll(text(airHeight / shrink), text(1e12)))
}

it('gives the worked reference picture of constant air', () => {
  const k = Math.LN2
  const seen = medium(k / 1000)({ y: 10, limit: 3000, slope: 0, backdrop: 1, surface: 1, ch: 1 })
  expect(seen.air).toBeCloseTo(1 / 8, 6)
  expect(seen.color).toBeCloseTo(1, 6)
  const dark = medium(k / 1000)({ y: 10, limit: 3000, slope: 0, backdrop: 1, surface: 0, ch: 1 })
  expect(dark.color).toBeCloseTo(7 / 8, 6)
})

it('leaves the view untouched in a vacuum and thins constant air exponentially', () => {
  for (const ch of channels) {
    const seen = medium(0)({ y: 500, limit: 15000, slope: -0.02, backdrop: 5, surface: 0.3, ch })
    expect(seen.air).toBe(1)
    expect(seen.color).toBe(0.3)
  }
  for (const limit of [10, 900, 7000, 18000]) for (const slope of [-0.4, 0, 0.3])
    expect(medium(1e-4)({ y: 8000, limit, slope, backdrop: 1, surface: 0, ch: 0 }).air).toBeCloseTo(Math.exp(-1e-4 * limit), 6)
})

it('crosses the same coloured air in both directions, thins above the valley and folds at the water', () => {
  const air = (y: number, limit: number, slope: number, ch = 1) =>
    haze({ y, limit, slope, backdrop: 1, surface: 1, ch }).air
  expect(air(0, 4000, 0.4)).toBeCloseTo(air(1600, 4000, -0.4), 6)
  expect(air(0, 4000, 0)).toBeLessThan(air(1600, 4000, 0))
  expect(air(-500, 4000, 0.25)).toBeCloseTo(air(500, 2000, -0.25) * air(0, 2000, 0.25), 6)
  expect(air(0, 0, 0)).toBe(1)
  // Blue goes first, red last, and no distance shuts the view on its own.
  expect(air(300, 9000, 0, 0)).toBeGreaterThan(air(300, 9000, 0, 1))
  expect(air(300, 9000, 0, 1)).toBeGreaterThan(air(300, 9000, 0, 2))
  expect(air(300, 24000, 0, 0) / air(300, 23000, 0, 0)).toBeGreaterThan(0.95)
})

it('turns distant ridges into the sky behind them in every direction, without a seam', () => {
  expect(source).toContain(scattering)
  expect(dome.fragmentShader).toContain(scattering)
  for (const key of ['skyView', 'solar', 'gain']) expect(uniforms[key]).toBe(dome.uniforms[key])
  const table = uniforms.skyView.value.image.data as Uint16Array
  for (const hour of [38, 43.5, 20.75]) {
    system.clock.setTime(hour)
    system.update(new T.PerspectiveCamera())
    for (let i = 0; i < 32; i++) for (const ch of channels) {
      const backdrop = T.DataUtils.fromHalfFloat(table[4 * i + ch])
      let gap = Infinity
      for (const limit of [2000, 6000, 12000, 18000]) {
        const seen = haze({ y: 40, limit, slope: 0, backdrop, surface: 0, sun: system.clock.sun.y, ch })
        expect(Math.abs(backdrop - seen.color)).toBeLessThan(gap)
        gap = Math.abs(backdrop - seen.color)
      }
      const edge = haze({ y: 40, limit: drawnGround, slope: 0, backdrop, surface: 0.7, sun: system.clock.sun.y, ch })
      expect(edge.color).toBeCloseTo(backdrop, 6)
    }
    // Walk once round the compass with the shader's own azimuth. No step may
    // stand out, least of all where the bearing wraps from north to north.
    const { solar } = uniforms
    const azimuth = new Function('d', 'solar', 'dot', 'inversesqrt', 'max',
      'return ' + scattering.match(/float az=([^;]+);/)![1])
    const flat = (x: number, z: number) => ({ xz: [x, z] })
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1]
    const at = (bearing: number) => {
      const az = azimuth(flat(Math.sin(bearing), -Math.cos(bearing)), flat(solar.value.x, solar.value.z),
        dot, (x: number) => 1 / Math.sqrt(x), Math.max)
      const u = 31 * Math.sqrt(Math.max(0, 0.5 - 0.5 * az)), i = Math.min(30, Math.floor(u)), half = T.DataUtils.fromHalfFloat
      return (1 - u + i) * half(table[4 * i + 1]) + (u - i) * half(table[4 * i + 5])
    }
    const steps = Array.from({ length: 720 }, (_, i) =>
      Math.abs(at((i + 1) * Math.PI / 360) - at(i * Math.PI / 360)) / at(i * Math.PI / 360))
    expect(Math.max(...steps)).toBeLessThan(0.05)
    expect(at(2 * Math.PI)).toBeCloseTo(at(0), 6)
  }
  // A rising ray gathers the whole sky by the time it leaves the air.
  for (const slope of [0.02, 0.1, 0.5]) for (const y of [20, 1500, -300]) for (const ch of channels) {
    const far = shaderHaze(source.replace(/float wxDrawnLand\(float limit\)\{[^}]*\}/, 'float wxDrawnLand(float limit){\n    return 1.;\n  }'))
    expect(far({ y, limit: 160000 / slope, slope, backdrop: 0.8, surface: 0, ch }).color).toBeCloseTo(0.8, 6)
  }
})

it('never lets sunset terrain outshine the sky behind it', () => {
  for (const sun of [-0.05, 0.01]) for (const y of [40, 810, 3000]) for (const slope of [-0.1, 0, 0.05, 0.3])
    for (const limit of [4000, 6500, 12000, 19000, 23500]) for (const ch of channels)
      expect(haze({ y, limit, slope, backdrop: 0.2, surface: 1, sun, ch }).color).toBeLessThan(0.2 + 1e-6)
  // By day snow may still be brighter than the sky.
  expect(haze({ y: 810, limit: 4000, slope: 0, backdrop: 0.2, surface: 1, ch: 0 }).color).toBeGreaterThan(0.5)
})

it('leaves a town its contrast at five kilometres and a ridge its tone at forty', () => {
  for (const ch of channels) expect(haze({ y: 300, limit: 5000, slope: -0.05, backdrop: 1, surface: 1, ch }).air).toBeGreaterThan(0.8)
  // A lit slope and a shaded one stay apart, and nearer ridges stay darker than farther ones.
  const seen = (limit: number, surface: number) => haze({ y: 800, limit, slope: 0, backdrop: 0.5, surface, ch: 0 }).color
  expect(seen(40000, 0.3) - seen(40000, 0.05)).toBeGreaterThan(0.08)
  expect(seen(20000, 0.05)).toBeLessThan(seen(40000, 0.05) * 0.75)
})

it('lights the air from the grey field under a deck', () => {
  const v = { y: 100, limit: 30000, slope: 0, backdrop: 2, surface: 0, light: 0.3, ch: 1 }
  expect(haze({ ...v, overcast: 1 }).color).toBeLessThan(0.3)
  expect(haze({ ...v, overcast: 0 }).color).toBeGreaterThan(0.5)
})

it('stays close to a full march through the same air', () => {
  // The sky at real scale, against the haze over land drawn smaller.
  const sky = skyRadiance()
  const bounce = multipleScattering(clean, sunlight, new T.Color()), light = new T.Color(), more = new T.Color()
  const ratios: number[] = []
  for (const sunY of [0.55, 0.2]) for (const y of [0.0, 0.05, 0.15]) for (const cosAz of [0.7, 0, -0.9]) {
    const mu = sunY * y + Math.sqrt((1 - sunY ** 2) * (1 - y * y)) * cosAz
    const phaseR = 3 / (16 * Math.PI) * (1 + mu * mu)
    const phaseM = dustScatter * 0.36 / (4 * Math.PI * (1.64 - 1.6 * mu) ** 1.5)
    const reach = Math.sqrt((earth + 80) ** 2 - earth ** 2 * (1 - y * y)) - earth * y
    const march = (km: number) => {
      const sum = [0, 0, 0], depth = [0, 0, 0]
      let start = 0
      for (let k = 1; k <= 200; k++) {
        const end = km * (k / 200) ** 2, t = 0.5 * (start + end), step = end - start
        const h = altitude(earth, y, t), slope = (earth * sunY + t * mu) / (earth + h)
        const gas = Math.exp(-h / airHeight), dust = clean.mie * Math.exp(-h / dustHeight)
        sunlight(h, slope, light)
        bounce.lookup(h, slope, more)
        for (const c of channels) {
          const extinction = clean.rayleigh[c] * gas + dust
          const scatter = clean.rayleigh[c] * gas * (phaseR * light.toArray()[c] + more.toArray()[c]) +
            dust * (phaseM * light.toArray()[c] + dustScatter * more.toArray()[c])
          sum[c] += Math.exp(-depth[c]) * gathered(scatter, extinction, step)
          depth[c] += extinction * step
        }
        start = end
      }
      return sum
    }
    const whole = march(reach)
    for (const metres of [4000, 12000, 30000]) {
      const part = march((metres * airShrink) / 1000)
      for (const ch of channels) {
        const seen = haze({ y: 1, limit: metres, slope: y, backdrop: whole[ch], surface: 0, ch })
        ratios.push(seen.color / part[ch])
      }
    }
  }
  sky.map.dispose()
  for (const r of ratios) {
    expect(r).toBeGreaterThan(0.85)
    expect(r).toBeLessThan(1.6)
  }
  const mean = Math.exp(ratios.reduce((s, r) => s + Math.log(r), 0) / ratios.length)
  expect(mean).toBeGreaterThan(0.85)
  expect(mean).toBeLessThan(1.15)
})

it('ends the drawn land where the terrain does', () => {
  const tiles = readFileSync('src/env/tiles.ts', 'utf8')
  expect(Number(tiles.match(/const horizon = (\d+)/)![1])).toBe(drawnGround)
})

it('brings the foot of the sky down to the edge of the drawn ground without folding or moving the sky above', () => {
  const body = skyBend.match(/float above=[^]*?return [^;]+;/)![0].replace('float ', 'let ')
  const bend = new Function('smoothstep', 'max', 'slope', 'drop', body).bind(null, smooth, Math.max) as (slope: number, drop: number) => number
  for (const eye of [0, 2, 810, 2400, 5000]) {
    const drop = eye / drawnGround
    expect(bend(-drop, drop)).toBeCloseTo(0, 9)
    expect(bend(8 * drop, drop)).toBeCloseTo(8 * drop, 9)
    expect(bend(1, drop)).toBe(1)
    let last = -Infinity
    for (let y = -1; y <= 1; y += 0.0005) {
      const now = bend(y, drop)
      expect(now).toBeGreaterThan(last)
      last = now
    }
  }
})
