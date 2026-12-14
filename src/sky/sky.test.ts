import * as T from 'three'
import { expect, it } from 'vitest'
import { dark, startMinutes } from '../career/clock'
import { sunlight, weather } from '../env/weather'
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

it('keeps weather seconds, tree shadows, materials and environment lifetime independent of clock jumps', () => {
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
    expect(sunlight.y).toBeGreaterThan(0.15)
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
  sky.material.dispose()
  expect(scene.environment).toBe(previous)
  expect(metal.envMapIntensity).toBe(0.8)
})

it('eases exposure when looking into the sun and adapts unlit forest cards without dimming lamps', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const trees = new T.PointsMaterial({ alphaToCoverage: true })
  const beacon = new T.MeshBasicMaterial({ transparent: true })
  scene.add(new T.Points(new T.BufferGeometry(), trees), new T.Mesh(new T.BoxGeometry(), beacon))
  system.clock.setTime(38)
  system.update(camera)
  const sky = scene.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  const { gain } = sky.material.uniforms
  const initial = gain.value
  camera.lookAt(system.clock.sun)
  system.time += 0.016
  system.update(camera)
  const first = gain.value
  expect(first).toBeLessThan(initial)
  system.time += 0.2
  system.update(camera)
  expect(gain.value).toBeLessThan(first)
  for (const [material, source] of [[trees, T.ShaderLib.points], [beacon, T.ShaderLib.basic]] as const) {
    const shader = { ...source, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.fragmentShader.includes('gl_FragColor.rgb *= wxLight')).toBe(material === trees)
  }
  sky.material.dispose()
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
