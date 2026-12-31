// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { afterAll, expect, it } from 'vitest'
import { ecology, exposure, lastTree, timberline } from '../src/env/ecology'
import { sampleStem } from '../src/env/plant'
import { altitude, random } from '../src/land'
import { squaresAbout } from '../src/roam'
import { distantRoots } from '../src/env/treeline'
import { moveRegion, ecology as grown } from '../src/worldsim'

const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
const slow = 900000
afterAll(() => moveRegion(read, 0, 0), slow)

it('ends the forest where the simulation does, from the north to the south', async () => {
  // Mountain country of the interior, 22 km about each.
  for (const [cx, cz] of [[-20000, -120000], [-20000, -90000], [-45000, -48000], [-5000, -8000]]) {
    await moveRegion(read, ...squaresAbout(cx, cz))
    const heights: number[] = []
    for (let x = cx - 20000; x < cx + 20000; x += 130) for (let z = cz - 20000; z < cz + 20000; z += 130) {
      const site = grown(x, z), y = altitude(x, z)
      if (site && site.canopy > 0.12) heights.push(y / timberline(z)), expect(y).toBeLessThan(lastTree + 60)
    }
    heights.sort((a, b) => a - b)
    const last = heights[Math.floor(0.98 * heights.length)]
    expect(heights.length).toBeGreaterThan(3000)
    expect(last, `${cx}, ${cz}`).toBeGreaterThan(0.8)
    expect(last, `${cx}, ${cz}`).toBeLessThan(1.15)
  }
}, slow)

it('plants the high woods the land grows, near and far, and stunts them towards their last trees', async () => {
  await moveRegion(read, ...squaresAbout(-20000, -90000))
  const rng = random(5), spots: [number, number][] = []
  for (let k = 0; k < 400000 && spots.length < 60; k++) {
    const x = -40000 + 40000 * rng(), z = -110000 + 40000 * rng(), y = altitude(x, z)
    if (y > 620 && y < 760 && ecology(x, z).canopy > 0.4) spots.push([x, z])
  }
  expect(spots.length).toBe(60)
  let stems = 0, groves = 0
  for (const [x, z] of spots) for (let k = 0; k < 20; k++) {
    const u = x + 60 * (rng() - 0.5), v = z + 60 * (rng() - 0.5), stem = sampleStem(u, v, altitude, rng)
    if (stem) stems++
  }
  expect(stems).toBeGreaterThan(300)
  for (const [x, z] of spots.slice(0, 6)) {
    const { roots } = distantRoots(Math.floor(x / 1024) * 1024, Math.floor(z / 1024) * 1024)
    for (let i = 1; i < roots.length; i += 3) if (roots[i] > 600) groves++
  }
  expect(groves).toBeGreaterThan(300)
  const line = timberline(-90000)
  expect(exposure(line, -90000)).toBe(1)
  expect(exposure(0.6 * line, -90000)).toBe(0)
}, slow)
