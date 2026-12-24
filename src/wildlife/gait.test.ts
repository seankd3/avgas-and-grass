import * as T from 'three'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { Behavior, type Mammal } from './behavior'
import { anatomy, buildParts } from './rig'

// Textures draw on a canvas that Node does not have. Only the bones matter here.
beforeAll(() => {
  const pixels = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
  const ctx: object = new Proxy({ createImageData: pixels, getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h) }, {
    get: (t, key) => (t as Record<PropertyKey, unknown>)[key] ?? (() => ({ addColorStop() {} })),
  })
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) })
})
afterAll(() => vi.unstubAllGlobals())

// The bear used to slide 18% at 4 m/s: its foot stayed down for longer than its leg could follow.
it.each<[Mammal, number]>([['bear', 12], ['moose', 13], ['caribou', 15], ['fox', 9]])('keeps a %s from skating at any pace', (species, top) => {
  const rig = anatomy(species, buildParts(species)).rig()
  const paws: T.Object3D[] = []
  rig.root.traverse((o) => {
    if (o instanceof T.Mesh && !o.children.length && o.parent instanceof T.Mesh && o.parent.parent instanceof T.Mesh &&
      Math.abs(o.position.y) > 0.3 && o.position.x === 0) paws.push(o)
  })
  expect(paws).toHaveLength(4)
  for (const speed of [1.2, 4, 8, top]) {
    const b = new Behavior(species, 0.5), dt = 1 / 240, scale = 0.95
    b.action = 'walk'
    b.speed = speed
    b.age = 3
    let z = 0, slid = 0, ground = 0
    const low = paws.map(() => Infinity), track = paws.map(() => [] as [number, number][]), w = new T.Vector3()
    for (let i = 0; i < 960; i++) {
      b.stride += (dt * speed * 6.28) / (1.3 + 3.5 * T.MathUtils.smoothstep(speed, 0, 12))
      z += speed * dt
      rig.root.position.set(0, 0, z)
      rig.root.rotation.set(0, 0, 0)
      rig.pose(b, i * dt, scale, false)
      rig.root.updateMatrixWorld(true)
      paws.forEach((paw, k) => {
        paw.getWorldPosition(w)
        low[k] = Math.min(low[k], w.y)
        track[k].push([w.y, w.z])
      })
    }
    track.forEach((path, k) => {
      for (let i = 1; i < path.length; i++) {
        if (path[i][0] > low[k] + 1e-4 || path[i - 1][0] > low[k] + 1e-4) continue
        slid += Math.abs(path[i][1] - path[i - 1][1])
        ground += speed * dt
      }
    })
    expect(ground).toBeGreaterThan(0.5)
    expect(slid / ground, `${speed} m/s`).toBeLessThan(0.03)
  }
})
