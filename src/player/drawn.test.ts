import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { altitude } from '../land'
import { tires } from '../flight'
import { physics } from './body'
import { chaseView } from './chase'
import { Drawn, stance } from './drawn'

const tick = 1 / 120,
  walk = 1 / 60
// Main's 120 Hz clock feeding the walk's 60 Hz one, as src/main.ts and onfoot.ts run them.
function run(hz: number, seconds: number, step: (d: Drawn) => void, seen: (s: ReturnType<typeof stance>, dt: number) => void) {
  const d = new Drawn(),
    out = stance(),
    dt = 1 / hz
  d.reset(new T.Vector3(), 1.66)
  let lag = 0,
    physLag = 0
  for (let t = 0; t < seconds; t += dt) {
    for (lag += dt; lag >= tick; lag -= tick) {
      physLag += tick
      if (physLag < walk - 1e-6) continue
      physLag -= walk
      step(d)
    }
    seen(d.at((physLag + lag) / walk, out), dt)
  }
}

describe('the walk as drawn', () => {
  it.each([60, 90, 144])('moves evenly at %i Hz', (hz) => {
    const feet = new T.Vector3()
    let last = NaN,
      n = 0
    const speeds: number[] = []
    run(hz, 2, (d) => {
      feet.x += 4.1 * walk
      d.step(feet, 1.66, 0, 0, 0, 0, walk)
    }, (s, dt) => {
      if (n++ > 6) speeds.push((s.x - last) / dt)
      last = s.x
    })
    expect(Math.min(...speeds)).toBeGreaterThan(4.1 * 0.98)
    expect(Math.max(...speeds)).toBeLessThan(4.1 * 1.02)
  })

  it('eases a step up and settles on it, and leaves a hillside alone', () => {
    const feet = new T.Vector3()
    let stepped = 0
    const heights: number[] = []
    run(60, 1, (d) => {
      const rise = stepped++ === 20 ? 0.3 : 0
      feet.y += rise
      d.step(feet, 0, 0, 0, rise, 0, walk)
    }, (s) => heights.push(s.y))
    const most = Math.max(...heights.map((h, i) => (i ? h - heights[i - 1] : 0)))
    expect(most).toBeLessThan(0.12)
    expect(heights[30]).toBeGreaterThan(0.28) // 0.15 s on
    expect(heights.at(-1)).toBeCloseTo(0.3, 6)

    const d = new Drawn(),
      hill = new T.Vector3()
    d.reset(hill, 0)
    hill.y = 0.06
    d.step(hill, 0, 0, 0, 0.06, 0.058, walk)
    expect(d.at(1, stance()).y).toBe(0.06)
  })

  it('eases the real body over a real ledge', async () => {
    const x = 12,
      z = -150,
      ground = altitude(x, z)
    const plane = new T.Group()
    plane.position.set(x + 30, ground + tires.Tundra.clearance, z)
    const phys = await physics([{ x: x - 3, z, y: ground, w: 1, d: 3, h: 0.25 }], plane)
    try {
      phys.place(new T.Vector3(x, ground, z))
      const d = new Drawn()
      d.reset(phys.feet, 0)
      let body = 0,
        eye = 0,
        feet = phys.feet.y,
        seen = feet
      for (let i = 0; i < 90; i++) {
        const under = altitude(phys.feet.x, phys.feet.z)
        const r = phys.move(new T.Vector3(-3 * walk, -0.3 * walk, 0))
        phys.step(walk)
        d.step(phys.feet, 0, 0, 0, r.moved.y, altitude(phys.feet.x, phys.feet.z) - under, walk)
        const y = d.at(1, stance()).y
        body = Math.max(body, Math.abs(phys.feet.y - feet))
        eye = Math.max(eye, Math.abs(y - seen))
        feet = phys.feet.y
        seen = y
      }
      expect(body).toBeGreaterThan(0.1) // the capsule jumps
      expect(eye).toBeLessThan(body * 0.6) // the eye follows it
    } finally {
      phys.dispose()
    }
  })
})

it('holds the airplane still in the outside view between two physics steps', () => {
  const root = new T.Group(),
    camera = new T.PerspectiveCamera()
  const centred = (z: number, yaw: number) => {
    root.position.set(0, 300, z)
    root.rotation.set(0.05, yaw, 0, 'YXZ')
    root.updateMatrixWorld()
    chaseView(camera, root, 0.3, 0, 1, () => 0)
    camera.updateMatrixWorld()
    return camera.worldToLocal(root.position.clone())
  }
  const a = centred(-0.1, 0.4)
  for (const [z, yaw] of [[-0.31, 0.402], [-0.5, 0.404]]) expect(centred(z, yaw).distanceTo(a)).toBeLessThan(1e-9)
})
