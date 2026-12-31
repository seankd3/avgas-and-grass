// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { afterAll, expect, it } from 'vitest'
import { bank, falls } from './land'
import { homeRegion, inland, moveRegion, region, type Region } from './worldsim'

const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
afterAll(() => moveRegion(read, 0, 0), 900000)
const side = (r: Region) => Math.sqrt(r.head.length)

it('leaves no hump of rock for a steep stream to be drawn over', () => {
  const r = homeRegion ?? region!, w = side(r), beside = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]
  const runs = (i: number) => r.water[i] > 220 && r.water[i] < 255
  const home = falls.filter(f => r.within(f.x, f.z) > 500)
  expect(home.length).toBeGreaterThan(0)
  for (const f of home) {
    const a = Math.round((f.x - r.left) / 10), b = Math.round((f.z - r.top) / 10)
    for (let z = b - 20; z <= b + 20; z++) for (let x = a - 20; x <= a + 20; x++) {
      const i = z * w + x, about = beside.filter(n => runs(i + n))
      if (r.water[i] || about.length < 6) continue
      expect(r.head[i], `${x} ${z}`).toBeLessThanOrEqual(about.reduce((sum, n) => sum + r.head[i + n], 0) / about.length + 30)
    }
  }
})

it('lets a river cross its beach into the sea', () => {
  // The river by Spruce Creek, from its last reach out to the edge of the water.
  for (let x = -210; ; x -= 5) {
    const across = [-40, -30, -20, -10, 0, 10, 20].map(z => [x, -460 + z] as const).filter(([u, v]) => bank(u, v) > 3)
    if (!across.length) break
    expect(x).toBeGreaterThan(-260)
    if (across.length === 7) expect(Math.max(...across.map(([u, v]) => inland(u, v))), `${x}`).toBeGreaterThan(0)
  }
})

it('settles streams alike whichever squares are held, so land made by two threads meets', async () => {
  const first = region!, w = side(first), head = first.head.slice(), left = first.left, top = first.top
  await moveRegion(read, 0, 1)
  const across = Math.round((region!.left - left) / 10)
  expect(region!.top).toBe(top)
  let differ = 0
  for (let z = 0; z < w; z++) for (let x = 0; x < w - across; x++) if (region!.head[z * w + x] !== head[z * w + x + across]) differ++
  expect(differ).toBe(0)
}, 900000)
