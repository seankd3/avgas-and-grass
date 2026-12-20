import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { expect, it } from 'vitest'
import { dark, startMinutes } from '../career/clock'
import { sunlight, weather } from '../env/weather'
import { getSceneWeather } from '../tsl/atmosphere'
import skyDomeTsl from '../tsl/skyDome.ts?raw'
import { SkyClock } from './clock'
import { skyRadiance } from './scattering'

it('follows the career date, with an eastern sunrise, southern noon and long Alaskan twilight', () => {
  const clock = new SkyClock(startMinutes / 60)
  expect(clock.sun.x).toBeGreaterThan(0.9)
  expect(clock.sun.y).toBeLessThan(0)
  clock.setTime(24 + 14)
  expect(clock.sun.z).toBeGreaterThan(0.8)
  expect(clock.sun.y).toBeCloseTo(0.55, 1)
  clock.setTime(24 + 20)
  expect(clock.sun.x).toBeLessThan(-0.9)
  expect(clock.sun.y).toBeGreaterThan(0)
  clock.setTime(24 + 21.5)
  expect(clock.sun.y).toBeLessThan(0)
  expect(clock.isDark).toBe(false)
  clock.setTime(24 * 17 + 20)
  expect(clock.sun.y).toBeLessThan(0)
  expect(() => clock.setTime(NaN)).toThrow(RangeError)
})

it('keeps stars, moon and occasional aurora continuous across midnight and repeatable after restore', () => {
  const clock = new SkyClock(47.999)
  const moon = clock.moon.clone(), sidereal = clock.sidereal
  clock.setTime(48.001)
  expect(clock.moon.distanceTo(moon)).toBeLessThan(0.001)
  expect(Math.cos(clock.sidereal - sidereal)).toBeGreaterThan(0.99999)
  const active = clock.aurora
  expect(active).toBeGreaterThan(0)
  clock.setTime(25)
  expect(clock.aurora).toBe(0)
  clock.setTime(48.001)
  expect(clock.aurora).toBe(active)
  for (let h = 0; h < 24 * 30; h++) {
    clock.setTime(h)
    expect(clock.time).toBe(h)
    expect(clock.isDark).toBe(dark(h * 60))
    expect(clock.sun.lengthSq()).toBeCloseTo(1, 8)
    expect(clock.moon.lengthSq()).toBeCloseTo(1, 8)
    if (clock.sun.y > 0) expect(clock.aurora).toBe(0)
  }
})

it('reddens the direct beam, keeps blue skylight and publishes complete scattering tables', () => {
  const sky = skyRadiance()
  sky.update(0.5)
  const noon = sky.direct.clone(), ambient = sky.diffuse.clone()
  expect(ambient.b).toBeGreaterThan(ambient.r)
  const version = sky.map.version
  for (let i = 0; i < 7; i++) sky.update(0.501)
  expect(sky.map.version).toBe(version)
  expect(sky.diffuse).toEqual(ambient)
  sky.update(0.501)
  expect(sky.map.version).toBe(version + 1)
  sky.update(0.05)
  expect(sky.direct.b / sky.direct.r).toBeLessThan(0.15)
  expect(sky.direct.r).toBeLessThan(noon.r)
  sky.update(-0.07)
  expect(sky.direct.toArray()).toEqual([0, 0, 0])
  const twilight = sky.diffuse.b
  sky.update(-0.35)
  expect(sky.diffuse.b).toBeLessThan(twilight)
  expect(sky.diffuse.b).toBeGreaterThan(0)
  sky.map.dispose()
})

it('moves the direct beam between diffuse sky updates at both edges of the day', () => {
  for (const hour of [31.18, 44.7]) {
    const sky = skyRadiance(), clock = new SkyClock(hour)
    sky.update(clock.sun.y)
    const version = sky.map.version, initial = sky.direct.r
    let previous = initial, largestStep = 0
    // Ten seconds at 60 Hz and six game minutes per real minute.
    for (let i = 1; i <= 600; i++) {
      clock.setTime(hour + i / 36000)
      sky.update(clock.sun.y)
      largestStep = Math.max(largestStep, Math.abs(sky.direct.r - previous))
      previous = sky.direct.r
    }
    expect(Math.abs(previous - initial)).toBeGreaterThan(0.02)
    expect(largestStep).toBeLessThan(0.0002)
    expect(sky.map.version - version).toBeLessThanOrEqual(3 * 8)
    sky.map.dispose()
  }
})

it('eases the complete twilight sky with its diffuse light but skips the blend for time jumps', () => {
  const sky = skyRadiance()
  const texels = sky.map.image.data as Uint16Array
  const read = () => [T.DataUtils.fromHalfFloat(texels[0]), sky.diffuse.g]
  sky.update(-0.011)
  const samples = [read()]
  for (let frame = 1; frame <= 15; frame++) {
    sky.update(-0.01)
    samples.push(read())
  }
  expect(samples[7]).toEqual(samples[0])
  for (let channel = 0; channel < 2; channel++) {
    const span = samples[15][channel] - samples[0][channel]
    expect(span).toBeGreaterThan(0)
    for (let i = 8; i <= 15; i++) {
      const step = samples[i][channel] - samples[i - 1][channel]
      expect(step).toBeGreaterThan(0)
      expect(step).toBeLessThan(span * 0.2)
    }
  }
  const version = sky.map.version
  for (let frame = 0; frame < 60; frame++) sky.update(-0.01)
  expect(read()).toEqual(samples[15])
  expect(sky.map.version).toBe(version)
  for (let frame = 0; frame < 8; frame++) sky.update(-0.009)
  sky.update(-0.35)
  const night = read()
  expect(night[0]).toBeLessThan(samples[0][0] * 0.1)
  sky.update(-0.35)
  expect(read()).toEqual(night)
  sky.map.dispose()
})

it('holds narrow peach light on the solar horizon without a magenta shelf', () => {
  const sky = skyRadiance()
  const data = sky.map.image.data as Uint16Array
  const texel = (j: number, i: number) => [0, 1, 2].map((c) => T.DataUtils.fromHalfFloat(data[4 * (32 * j + i) + c]))
  for (const sun of [-0.014, -0.03, -0.072, -0.12]) {
    sky.update(sun)
    let magenta = 0
    for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) {
      const [r, g, b] = texel(j, i)
      magenta = Math.max(magenta, Math.min(r, b) / g)
    }
    expect(magenta).toBeLessThan(1.6)
    const [r, g, b] = texel(1, 0)
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
    // Row 14 is about 12 degrees up, toward the sun.
    if (sun < -0.05) expect(r + g + b).toBeGreaterThan(3 * texel(14, 0).reduce((x, y) => x + y))
  }
  sky.map.dispose()
})

it('keeps the celestial direction in sync across clock jumps without resetting weather or materials', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const previous = new T.CubeTexture()
  scene.environment = previous
  const metal = new T.MeshStandardMaterial({ envMap: previous, envMapIntensity: 0.8 })
  scene.add(new T.Mesh(new T.BoxGeometry(), metal))
  const light = weather(scene, new T.Texture()), { system } = light
  system.time = 123
  const focus = new T.Vector3(100, 100, -110)
  function draw(hour: number) {
    system.clock.setTime(hour)
    light(focus)
    system.update(camera)
    expect(sunlight).toEqual(system.clock.sun.y < -0.015 ? system.clock.moon : system.clock.sun)
    expect(system.time).toBe(123)
  }
  draw(38)
  const noon = system.sun.intensity, probe = scene.environment!
  expect(probe).not.toBe(previous)
  const version = probe.version
  draw(38.001)
  expect(probe.version).toBe(version)
  draw(25)
  expect(probe.version).toBeGreaterThan(version)
  expect(system.sun.intensity).toBeLessThan(noon * 0.05)
  expect(metal.envMapIntensity).toBeLessThan(0.1)
  draw(31.25)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  ;(sky.material as T.Material).dispose()
  expect(scene.environment).toBe(previous)
  expect(metal.envMapIntensity).toBe(0.8)
})

it('eases exposure when looking into the sun and adapts unlit forest cards without dimming lamps', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const wx = getSceneWeather(scene)!
  system.clock.setTime(38)
  system.update(camera)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh
  const { gain } = wx.uniforms
  const initial = gain.value
  camera.lookAt(system.clock.sun)
  system.time += 0.016
  system.update(camera)
  const first = gain.value
  expect(first).toBeLessThan(initial)
  system.time += 0.2
  system.update(camera)
  expect(gain.value).toBeLessThan(first)
  ;(sky.material as T.Material).dispose()
})

it('meters both the painted skin and the WebGPU cabin when the assembled aircraft joins the scene', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const skin = new T.MeshPhysicalMaterial({ envMap: new T.Texture(), envMapIntensity: 1.08 })
  const panel = new MeshStandardNodeMaterial({ envMap: new T.Texture(), envMapIntensity: 0.65 })
  const body = new T.Group().add(new T.Mesh(undefined, skin), new T.Mesh(undefined, panel))
  scene.add(new T.Group().add(body))
  system.clock.setTime(14)
  system.update(camera)
  const daylight = skin.envMapIntensity
  expect(daylight).toBeGreaterThan(0.5)
  expect(panel.envMapIntensity / 0.65).toBeCloseTo(daylight / 1.08)
  system.clock.setTime(1)
  system.update(camera)
  expect(skin.envMapIntensity).toBeLessThan(daylight * 0.1)
  expect(panel.envMapIntensity / 0.65).toBeCloseTo(skin.envMapIntensity / 1.08)
  panel.dispose()
  const retired = panel.envMapIntensity
  system.clock.setTime(14)
  system.update(camera)
  expect(panel.envMapIntensity).toBe(retired)
  expect(skin.envMapIntensity).toBeCloseTo(daylight)
})

it('dims diffuse light and both kinds of reflections below a thick deck and restores them above', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const paint = new T.MeshStandardMaterial({ envMap: new T.Texture() })
  scene.add(new T.Mesh(new T.BoxGeometry(), paint))
  const hemi = scene.children.find(o => o instanceof T.HemisphereLight)!
  system.clock.setTime(14)
  function sample(preset: 'clear' | 'overcast' | 'rain' | 'freezingFog', y: number) {
    system.set(preset, 0)
    camera.position.y = y
    system.update(camera)
    return {
      fill: hemi.intensity * hemi.color.g, direct: system.sun.intensity,
      paint: paint.envMapIntensity, probe: scene.environmentIntensity,
    }
  }
  const clear = sample('clear', 60)
  const deck = sample('overcast', 60)
  const fog = sample('freezingFog', 60)
  const rain = sample('rain', 60)
  const above = sample('overcast', 2400)
  for (const k of ['fill', 'paint', 'probe', 'direct'] as const) {
    expect(deck[k]).toBeLessThan(clear[k] * .75)
    expect(above[k]).toBeCloseTo(clear[k])
    expect(fog[k]).toBeLessThan(clear[k] * .5)
    expect(rain[k]).toBeLessThan(clear[k] * .5)
  }
})

it('holds exposure when the gaze drops to the footwell and wins back part of a deck', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh
  const { gain } = getSceneWeather(scene)!.uniforms
  system.clock.setTime(38)
  camera.lookAt(0, -0.18, -1)
  camera.updateMatrixWorld()
  system.update(camera)
  const level = gain.value
  camera.lookAt(0, -1, -0.45)
  camera.updateMatrixWorld()
  for (let i = 0; i < 120; i++) {
    system.time += 1 / 60
    system.update(camera)
  }
  expect(gain.value).toBeCloseTo(level, 5)
  system.set('overcast', 0)
  for (let i = 0; i < 600; i++) {
    system.time += 1 / 60
    system.update(camera)
  }
  expect(gain.value).toBeGreaterThan(level * 1.15)
  expect(gain.value).toBeLessThan(level * 1.4)
  ;(sky.material as T.Material).dispose()
})

it('returns ground light in proportion to the sun and sky that reach it', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const hemi = scene.children.find(o => o instanceof T.HemisphereLight)!
  function bounce(hour: number, preset: 'clear' | 'overcast') {
    system.set(preset, 0)
    system.clock.setTime(hour)
    system.update(camera)
    return hemi.groundColor.g / hemi.color.g
  }
  const noon = bounce(38, 'clear'), evening = bounce(43.5, 'clear'), deck = bounce(38, 'overcast')
  expect(noon).toBeGreaterThan(evening * 1.5)
  expect(noon).toBeGreaterThan(deck * 2)
  // Without the sun the floor returns only a fraction of the sky.
  expect(deck).toBeLessThan(0.3)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  ;(sky.material as T.Material).dispose()
})

it('follows the sky level every frame and rebakes the probe without stepping the gloss', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh
  const { gain } = getSceneWeather(scene)!.uniforms
  const reflection = () => scene.environmentIntensity / gain.value
  // Every texel of every level, as uploaded.
  const probe = scene.environment as T.CubeTexture
  const texels = () => [probe, ...probe.mipmaps as T.CubeTexture[]].flatMap(cube =>
    (cube.images as T.DataTexture[]).flatMap(face => Array.from(face.image.data as Uint16Array, T.DataUtils.fromHalfFloat)))
  system.clock.setTime(43.9)
  system.update(camera)
  let version = probe.version
  const before = reflection()
  for (let i = 1; i <= 4; i++) {
    system.clock.setTime(43.9 + i * 0.007)
    system.time += 1 / 60
    system.update(camera)
  }
  expect(probe.version).toBe(version)
  expect(reflection()).toBeLessThan(before * 0.995)

  // Scrub 19:25 to 19:35 in ten seconds, through four two-minute rebakes,
  // as the sun reddens along the horizon. Each rebake may move the radiance
  // a texel reflects (texel times intensity) by only part of the sky's own
  // two-minute change, never by a jump to the next table entry.
  system.clock.setTime(43 + 25 / 60)
  system.time += 1 / 60
  system.update(camera)
  let cube = texels(), intensity = scene.environmentIntensity, rebakes = 0, worst = 0
  version = probe.version
  for (let i = 1; i <= 600; i++) {
    system.clock.setTime(43 + 25 / 60 + i / 3600)
    system.time += 1 / 60
    system.update(camera)
    const now = scene.environmentIntensity
    expect(Math.abs(now / intensity - 1)).toBeLessThan(0.005)
    if (probe.version !== version) {
      const next = texels()
      for (let k = 0; k < next.length; k++) {
        if (k % 4 === 3 || cube[k] * intensity < 1e-3) continue
        worst = Math.max(worst, Math.abs((next[k] * now) / (cube[k] * intensity) - 1))
      }
      cube = next
      version = probe.version
      rebakes++
    }
    intensity = now
  }
  expect(rebakes).toBe(4)
  expect(worst).toBeGreaterThan(0)
  expect(worst).toBeLessThan(0.06)
  ;(sky.material as T.Material).dispose()
})

it('reveals stars and northern curtains only after twilight and through clear air', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh
  const { starLight, aurora } = getSceneWeather(scene)!.uniforms
  function sample(hour: number, preset: 'clear' | 'overcast' | 'freezingFog', altitude = 60) {
    system.clock.setTime(hour)
    system.set(preset, 0)
    camera.position.y = altitude
    system.update(camera)
    return [starLight.value, aurora.value]
  }
  expect(sample(38, 'clear')).toEqual([0, 0])
  expect(sample(46, 'clear')).toEqual([0, 0])
  expect(system.clock.sun.y).toBeLessThan(0)
  const clear = sample(50, 'clear')
  expect(clear[0]).toBeGreaterThan(0.95)
  expect(clear[1]).toBeGreaterThan(0)
  expect(sample(50, 'overcast')).toEqual([0, 0])
  expect(sample(50, 'freezingFog')).toEqual([0, 0])
  expect(sample(50, 'overcast', 2400)).toEqual(clear)
  expect(sample(26, 'clear')).toEqual([clear[0], 0])
  expect(skyDomeTsl).toContain('curtains(d)')
  expect(skyDomeTsl).toContain('skyCol.mul(c.a).add(c.rgb)')
  expect(skyDomeTsl).toContain('wx.integrateSurfaceAir(skyCol, d, float(26000)')
  ;(sky.material as T.Material).dispose()
})

it('keeps the strip visible by skylight before the first sunrise without lighting the night', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const hemi = scene.children.find(o => o instanceof T.HemisphereLight)!
  const sample = (hour: number) => {
    system.clock.setTime(hour)
    system.update(camera)
    return hemi.color.clone().multiplyScalar(hemi.intensity)
  }
  const night = sample(1)
  const dawn = sample(startMinutes / 60)
  expect(system.sun.intensity).toBeLessThan(0.05)
  expect(dawn.g).toBeGreaterThan(0.42)
  expect(dawn.b).toBeGreaterThan(dawn.r)
  expect(night.g).toBeLessThan(0.08)
  expect(sample(14).g).toBeGreaterThan(dawn.g)
})

it('settles a cool layer in the river valley at calm twilight without changing storm or night visibility', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const { airColumn, haze } = getSceneWeather(scene)!.uniforms
  camera.position.y = 40
  const sample = (hour: number) => {
    system.clock.setTime(hour)
    system.update(camera)
    return airColumn.value.clone()
  }
  const start = startMinutes / 60
  const dawn = sample(start)
  expect(dawn.w).toBeGreaterThan(0.95)
  expect(dawn.z).toBeGreaterThan(dawn.y)
  expect(dawn.y).toBeGreaterThan(dawn.x)
  expect(system.sun.intensity).toBeLessThan(0.05)
  const clearMist = haze.value.y
  expect(sample(38).w).toBe(0)
  expect(sample(44.5).w).toBeGreaterThan(0.9)
  expect(sample(49).w).toBe(0)
  system.set({ wx: 10 }, 0)
  expect(sample(start).w).toBe(0)
  system.set({ wx: 0, wz: 6 }, 0)
  expect(sample(start).w).toBeCloseTo(dawn.w * 0.5)
  expect(haze.value.y).toBe(clearMist)
  for (const preset of ['rain', 'freezingFog', 'snow'] as const) {
    system.set(preset, 0)
    expect(sample(start).w).toBe(0)
    expect(haze.value.y).toBe(system.conditions.mist)
  }
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh
  ;(sky.material as T.Material).dispose()
})
