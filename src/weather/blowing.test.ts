import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { compile, hasCompiler } from '../render/shaderTest'
import { altitude, strips } from '../land'
import { weather } from '../env/weather'
import { powder, powdery } from '../fx/powder'
import { Atmosphere } from './atmosphere'
import { blowing, blowingSnow } from './blowing'
import { softLayers } from './soft'

const air = (wind: number, temp = -8, lying = 0.1, crust = 0, damp = 0) => ({ conditions: { wx: wind, wz: 0, temp }, lying: { x: lying }, lain: { x: crust, y: damp } })

describe('blowing snow', () => {
  it('needs loose snow, frost and more than 6 m/s of wind', () => {
    expect(blowing(air(5.9)).amount).toBe(0)
    expect(blowing(air(12, 3)).amount).toBe(0)
    expect(blowing(air(20, -8, 0)).amount).toBe(0)
    expect(blowing(air(8)).amount).toBeGreaterThan(0.2)
    expect(blowing(air(8)).amount).toBeLessThan(0.6)
    expect(blowing(air(15)).amount).toBe(1)
    // A crust holds most of it down, and wet snow does not blow at all.
    expect(blowing(air(15, -8, 0.1, 1)).amount).toBeLessThan(0.4)
    expect(blowing(air(15, -8, 0.1, 0, 1)).amount).toBe(0)
    // High ground is colder than the valley.
    expect(blowing(air(12, 2), 900).amount).toBeGreaterThan(0.4)
  })
  it('stays below the knee until a full ground blizzard lifts it', () => {
    expect(blowing(air(8)).depth).toBeLessThan(0.3)
    expect(blowing(air(15)).depth).toBeLessThan(0.5)
    expect(blowing(air(15)).storm).toBe(0)
    expect(blowing(air(22)).storm).toBe(1)
    expect(blowing(air(22)).depth).toBeGreaterThan(1.2)
  })

  function drawn(at = new T.Vector3(strips[0].x, 0, strips[0].z)) {
    const w = new Atmosphere(), scene = new T.Scene(), layers = softLayers(scene)
    const update = blowingSnow(layers, w, new T.Texture()), camera = new T.PerspectiveCamera()
    camera.position.copy(at).setY(Math.max(0, altitude(at.x, at.z)) + 1.7)
    return { w, scene, layers, update, camera }
  }
  it('draws and reads nothing over dry ground or in still air', () => {
    const { w, update, camera } = drawn()
    const version = update.mesh.material.uniforms.ground.value.version
    for (const [preset, lying] of [['clear', 0], ['rain', 0], ['clear', 0.2]] as const) {
      w.set(preset, 0)
      w.lying.x = lying
      update(camera)
      expect(update.mesh.visible).toBe(false)
    }
    expect(update.mesh.material.uniforms.ground.value.version).toBe(version)
    w.set({ wx: 9, wz: 2, temp: -9 }, 0)
    update(camera)
    expect(update.mesh.visible).toBe(true)
    // Not from high above, where it is finer than a pixel.
    camera.position.y += 900
    update(camera)
    expect(update.mesh.visible).toBe(false)
  })
  it('learns the ground around the eye a little at a time, and leaves open water bare', () => {
    const { w, update, camera } = drawn()
    w.set({ wx: 9, wz: 2, temp: -9 }, 0)
    w.lying.x = 0.1
    const { x, z } = camera.position
    let asked = 0
    const bare = (u: number) => (asked++, u < x)
    update(camera, bare)
    expect(asked).toBeLessThanOrEqual(160)
    // The fine heights are left out until every one of them has been read.
    const close = update.mesh.material.uniforms.close
    expect(close.value).toBe(0)
    for (let i = 0; i < 60; i++) update(camera, bare)
    expect(close.value).toBe(1)
    const data = update.mesh.material.uniforms.ground.value.image.data as Float32Array
    const texel = (cell: number, square: number, u: number, v: number) => {
      const cx = Math.round(u / cell), cz = Math.round(v / cell), m = (n: number) => ((n % 64) + 64) % 64
      const i = 2 * ((square * 64 + m(cz)) * 64 + m(cx))
      return [data[i], data[i + 1], cx * cell, cz * cell]
    }
    for (const [cell, square] of [[2, 0], [28, 1]])
      for (const off of [-20, -4, 6, 20]) {
        const [y, snow, u, v] = texel(cell, square, x + off * cell, z)
        expect(y).toBeCloseTo(Math.max(0, altitude(u, v)), 2)
        expect(snow).toBe(u < x ? 0 : 1)
      }
    const settled = asked
    for (let i = 0; i < 20; i++) update(camera, bare)
    expect(asked).toBe(settled)
  })
  it('keeps the streaks fixed to the moving air while the eye walks about in it', () => {
    const { w, update, camera } = drawn()
    w.set({ wx: 9, wz: 3, temp: -9 }, 0)
    w.lying.x = 0.1
    const lanes = update.mesh.material.uniforms.lanes.value as T.Vector4[]
    // Where a snowflake is in the streak pattern, seen from wherever the eye is.
    const place = (x: number, z: number) => {
      const [d, , c] = lanes, along = (x - camera.position.x) * d.x + (z - camera.position.z) * d.y
      return along / 46 + c.z
    }
    const { x, z } = camera.position
    update(camera)
    const was = place(x + 5, z + 2)
    camera.position.x += 3.7
    camera.position.z -= 1.2
    update(camera)
    const same = (a: number, b: number) => expect(Math.abs(a - b - Math.round(a - b))).toBeLessThan(1e-6)
    same(place(x + 5, z + 2), was)
    // The air moves on and takes the pattern with it, along the wind.
    w.advectionX += 9
    w.advectionZ += 3
    update(camera)
    same(place(x + 5 + 9 * 0.46, z + 2 + 3 * 0.46), was)
  })
  it.skipIf(!hasCompiler)('compiles', () => {
    const { update } = drawn()
    for (const m of [update.mesh.material, powder(new T.Scene(), new Atmosphere(), new T.Texture()).mesh.material as T.ShaderMaterial]) {
      expect(compile(m.vertexShader, 'vert')).toBe('')
      expect(compile(m.fragmentShader, 'frag')).toBe('')
    }
  })
})

describe('the soft layers', () => {
  it('draw once: with the world, or over it when there is depth to read', () => {
    const scene = new T.Scene(), layers = softLayers(scene)
    const { mesh } = blowingSnow(layers, new Atmosphere(), new T.Texture())
    const draws: number[] = []
    const renderer = {
      autoClear: true, getDrawingBufferSize: (v: T.Vector2) => v.set(100, 50),
      render: (s: T.Scene) => { draws.push(s.children.filter((o) => o.visible).length); expect(mesh.material.uniforms.useSceneDepth.value).toBe(1) },
    } as unknown as T.WebGLRenderer
    const camera = new T.PerspectiveCamera()
    layers.setDeferred(true)
    expect(mesh.layers.mask).toBe(0)
    layers.renderDeferred(renderer, camera, new T.DepthTexture(1, 1))
    expect(draws).toEqual([])
    mesh.visible = true
    layers.renderDeferred(renderer, camera, new T.DepthTexture(1, 1))
    expect(draws).toEqual([1])
    expect(mesh.material.uniforms.useSceneDepth.value).toBe(0)
    layers.setDeferred(false)
    expect(mesh.layers.mask).toBe(1)
  })
})

describe('propeller powder', () => {
  it('comes only from deep, dry snow', () => {
    expect(powdery(0, -10)).toBe(0)
    expect(powdery(0.2, 3)).toBe(0)
    expect(powdery(0.2, -10)).toBe(1)
    // A kept strip holds about 5 cm, and that is still plenty.
    expect(powdery(0.05, -10)).toBeGreaterThan(0.8)
  })
})

describe('flat light', () => {
  const shown = (preset: Parameters<Atmosphere['set']>[0], lying: number) => {
    const scene = new T.Scene(), { system } = weather(scene, new T.Texture())
    system.set(preset, 0)
    system.lying.x = lying
    system.update(new T.PerspectiveCamera())
    const sky = scene.children.find((o) => o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry) as T.Mesh<T.SphereGeometry, T.ShaderMaterial>
    const { wxFlat, wxAir } = sky.material.uniforms
    return { ground: wxFlat.value.x as number, sky: wxFlat.value.y as number, air: (wxAir.value as T.Color).getHex() }
  }
  it('is absent in sun, slight under a deck and strong in a snowstorm', () => {
    expect(shown('clear', 0.2)).toMatchObject({ ground: 0, sky: 0 })
    const grey = shown('overcast', 0.2), storm = shown('snow', 0.2)
    expect(grey.ground).toBeGreaterThan(0.1)
    expect(grey.ground).toBeLessThan(0.35)
    expect(storm.ground).toBeGreaterThan(0.8)
  })
  it('leaves the sky over bare ground as it was', () => {
    for (const preset of ['overcast', 'rain', 'drizzle'] as const) expect(shown(preset, 0).sky).toBe(0)
    expect(shown('overcast', 0.2).air).not.toBe(shown('overcast', 0).air)
  })
})
