import * as T from 'three'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { Behavior, type Mammal } from './behavior'
import { limb, limbs } from './limbs'
import { anatomy, buildParts, cycle, joints, proportions } from './rig'

beforeAll(() => {
  const pixels = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
  const ctx: object = new Proxy({ createImageData: pixels, getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h) }, {
    get: (t, key) => (t as Record<PropertyKey, unknown>)[key] ?? (() => ({ addColorStop() {} })),
  })
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) })
})
afterAll(() => vi.unstubAllGlobals())

/** Runs one of the shader's scalar functions here, as written. */
function run(name: string, s: Mammal) {
  const [, args, body] = limbs.match(new RegExp(`vec2 ${name}\\((.*?)\\) \\{([\\s\\S]*?)\\n  \\}`))!
  const js = body.replace(/\bfloat /g, 'const ').replace(/\b(smoothstep|min|max|sqrt|sin|cos|acos|atan|fract)\(/g, 'm.$1(')
  const m = {
    ...Object.fromEntries((['min', 'max', 'sqrt', 'sin', 'cos', 'acos'] as const).map((k) => [k, Math[k]])),
    atan: Math.atan2,
    fract: (x: number) => x - Math.floor(x),
    smoothstep: (a: number, b: number, x: number) => T.MathUtils.smoothstep(x, a, b),
  }
  const f = new Function('m', 'limb', 'vec2', ...args.replace(/float /g, '').split(', '), js)
  return (...at: number[]) => f(m, limb(s)[0], (x: number, y: number) => [x, y], ...at) as [number, number]
}

// The switch to the distant mesh comes at 26 to 40 m, near enough to see a leg jump.
it.each<[Mammal, number]>([['bear', 12], ['moose', 13], ['caribou', 15], ['sheep', 11], ['fox', 9]])('puts the feet and knees of a distant %s where the close one has them', (s, top) => {
  const rig = anatomy(s, buildParts(s)).rig()
  const paws: T.Object3D[] = []
  rig.root.traverse((o) => {
    if (o instanceof T.Mesh && !o.children.length && o.parent instanceof T.Mesh && o.parent.parent instanceof T.Mesh &&
      Math.abs(o.position.y) > 0.3 && o.position.x === 0) paws.push(o)
  })
  expect(paws).toHaveLength(4)
  const { size, reach } = proportions(s), { hip, ankle } = joints(s)
  const footAt = run('footAt', s), kneeAt = run('kneeAt', s), w = new T.Vector3(), scale = 0.94
  let lifted = 0
  for (const speed of [0, 0.6, 1.2, 4, 8, top]) {
    const b = new Behavior(s, 0.5)
    b.action = 'walk'
    b.age = 3
    b.speed = speed
    for (let i = 0; i < 24; i++) {
      b.stride = i * 0.41
      rig.root.position.set(0, 0, 0)
      rig.root.rotation.set(0, 0, 0)
      rig.pose(b, 0, scale, false)
      rig.root.updateMatrixWorld(true)
      paws.forEach((paw, k) => {
        // The front legs hang from the body, so they come first.
        const front = k < 2 ? 1 : 0, side = k % 2 ? 1 : -1, gallop = T.MathUtils.smoothstep(speed, 4, 9)
        const place = cycle(s, b.stride, scale)
        const [ahead, up] = footAt(side, front, place, speed), lift = up * (0.134 + gallop * 0.162)
        paw.getWorldPosition(w).divideScalar(size * scale)
        // The close body also rocks nose up and down in a gallop, which moves the shoulders a little.
        const near = 0.02 + front * gallop * 0.14
        expect(Math.abs(w.z - (front ? reach : -reach) - ahead), `foot ahead at ${speed} m/s`).toBeLessThan(near)
        expect(Math.abs(w.y - ankle - lift), `foot height at ${speed} m/s`).toBeLessThan(near)
        const bob = T.MathUtils.smoothstep(speed, 0, 1) * (0.021 * Math.sin(place * 2) + gallop * 0.06 * Math.sin(place))
        // Breathing moves the hips by millimetres, which a nearly straight leg magnifies at the knee.
        const loose = 0.1 + front * gallop * 0.2
        const [high, out] = kneeAt(front, ahead, hip - ankle + bob - lift)
        paw.parent!.getWorldPosition(w).divideScalar(size * scale)
        expect(Math.abs(w.z - (front ? reach : -reach) - out), `knee ahead at ${speed} m/s`).toBeLessThan(loose)
        expect(Math.abs(w.y - high - lift), `knee height at ${speed} m/s`).toBeLessThan(loose)
        lifted = Math.max(lifted, lift)
      })
    }
  }
  expect(lifted).toBeGreaterThan(0.2)
})
