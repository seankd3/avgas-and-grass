// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { altitude, strips } from '../src/land'
import { patch } from '../src/env/patch'
import { elevation, landAt, moveRegion, returnHome } from '../src/worldsim'

/** The most and the median that loose rock adds to steep ground about a place, in metres. */
function added(x: number, z: number, reach: number) {
  const list: number[] = [], data = landAt(x, z)!
  for (let u = -reach; u <= reach; u += 5) for (let v = -reach; v <= reach; v += 5) {
    const h = (a: number, b: number) => elevation(data, x + u + a, z + v + b, 0)
    if (Math.hypot(h(10, 0) - h(-10, 0), h(0, 10) - h(0, -10)) / 20 > 0.6) list.push(Math.abs(altitude(x + u, z + v) - h(0, 0)))
  }
  list.sort((a, b) => a - b)
  return { places: list.length, most: list.at(-1)!, usual: list[list.length >> 1] }
}

it('keeps the ribs of a mountain off a short steep bank', async () => {
  const wall = added(-9500, -8900, 200)
  expect(wall.places).toBeGreaterThan(500)
  expect(wall.usual).toBeGreaterThan(3)
  try {
    // The end of a long lake on the northern plain, under a bluff some 20 m high.
    await moveRegion(async name => gunzipSync(await readFile(`public/worldsim/${name}.bin`)), -19, -4)
    const bank = added(-48980, -188630, 150)
    expect(bank.places).toBeGreaterThan(5)
    expect(bank.most).toBeLessThan(3)
  } finally {
    returnHome()
  }
}, 60000)

it('leaves no crease in a cliff along the lines of the survey', () => {
  const bend = (x: number, z: number, u: number, v: number) => {
    const h = (t: number) => altitude(x + u * t, z + v * t)
    return Math.abs(h(0.1) - h(0.05) - h(-0.05) + h(-0.1)) / 0.05
  }
  // Rock is full of true creases, so weigh the lines against the ground between them.
  const on: number[] = [], off: number[] = [], data = landAt(-9500, -8900)!
  for (let x = -9700; x < -9300; x += 10) for (let z = -9100; z < -8700; z += 10) {
    const h = (a: number, b: number) => elevation(data, x + a, z + b, 0)
    if (Math.hypot(h(10, 0) - h(-10, 0), h(0, 10) - h(0, -10)) / 20 < 0.9) continue
    on.push(bend(x, z + 3.7, 1, 0), bend(x + 3.7, z, 0, 1))
    off.push(bend(x + 3.3, z + 3.7, 1, 0), bend(x + 3.7, z + 3.3, 0, 1))
  }
  const worst = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(0.9 * n.length)]
  expect(on.length).toBeGreaterThan(300)
  expect(worst(on)).toBeLessThan(2 * worst(off))
})

it('tells every tile that holds a field where it lies, up to four kilometres wide', () => {
  const s = strips[3]
  for (const size of [512, 2048, 4096]) {
    const x = Math.floor(s.x / size) * size, z = Math.floor(s.z / size) * size, field = patch(x, z, size).getAttribute('airfield')
    expect(field.getZ(0)).toBe(s.width / 2)
    // The same place has the same coordinates in the field, whichever tile draws it.
    expect(field.getX(0)).toBeCloseTo((x - s.x) * s.cos + (z - s.z) * s.sin, 1)
  }
})

it('stands no lone cone on the crest of a ridge', () => {
  // One stood 17 m over all the ground about it here, on the skyline above Needle Pass.
  let most = 0
  for (let x = -3900; x < -3700; x += 4) for (let z = -9100; z < -8940; z += 4) {
    let ring = 0
    for (let k = 0; k < 8; k++) ring += altitude(x + 8 * Math.cos(k * 0.785), z + 8 * Math.sin(k * 0.785)) / 8
    if (elevation(landAt(x, z)!, x, z, 0) > 2800) most = Math.max(most, altitude(x, z) - ring)
  }
  expect(most).toBeGreaterThan(1)
  expect(most).toBeLessThan(11)
})
