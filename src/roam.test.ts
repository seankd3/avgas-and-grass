// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { afterAll, describe, expect, it } from 'vitest'
import { plotSize, streamStands } from './env/stands'
import { altitude, barren, detail, outposts, strips, surveyAltitude } from './land'
import { lieAt } from './sim/lie'
import { ploughed } from './sim/drifts'
import { landMoved, squaresAbout, strayed } from './roam'
import { canopyAt, ecology, homeRegion, inland, moveRegion, region, runoff, squareSize } from './worldsim'

const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
afterAll(() => moveRegion(read, 0, 0))

describe('the land that follows the player', () => {
  it('moves by whole squares, long before anyone nears its edge', () => {
    expect(squaresAbout(0, 0)).toEqual([0, 0])
    expect(strayed(6000, -6000, 0, 0)).toBe(false)
    expect(strayed(7100, 0, 0, 0)).toBe(true)
    for (let x = -120000; x < 60000; x += 1370) for (let z = -200000; z < 60000; z += 9130) {
      const [row, col] = squaresAbout(x, z)
      expect(strayed(x, z, row, col)).toBe(false)
      expect(2.5 * squareSize - Math.max(Math.abs(x - col * squareSize), Math.abs(z - row * squareSize))).toBeGreaterThan(17000)
    }
  })

  it('carries every kept square over unchanged, and home stays as it was', async () => {
    const points = Array.from({ length: 4000 }, (_, i) => ({ x: ((i * 7919) % 43900) - 21950, z: ((i * 104729) % 43900) - 21950 }))
    const look = ({ x, z }: { x: number; z: number }) => [surveyAltitude(x, z), inland(x, z), runoff(x, z)?.angle, ecology(x, z)?.moisture, +barren(x, z)]
      .map(n => n?.toFixed(3))
    const before = points.map(look), home = strips.map(s => altitude(s.x, s.z))
    const old = region!
    await moveRegion(read, -1, 1)
    expect(region).not.toBe(old)
    expect(homeRegion).toBe(old)
    // Inside both, away from the blend at either edge, the same numbers come from the new arrays.
    const kept = points.map((p, i) => ({ p, i })).filter(({ p }) => region!.within(p.x, p.z) > 0 && old.within(p.x, p.z) > 300)
    expect(kept.length).toBeGreaterThan(1500)
    for (const { p, i } of kept) expect(look(p)).toEqual(before[i])
    expect(strips.map(s => altitude(s.x, s.z))).toEqual(home)
    for (const [x, z] of [[-21000, 21000], [21000, -21000]]) expect(detail(x, z)).toBeGreaterThan(0)
    expect(region!.hasFreshwater(-20000, 15000, 10, 0)).toBe(false)
    await moveRegion(read, 0, 0)
    expect(region).toBe(old)
    expect(points.map(look)).toEqual(before)
  })

  it('plants the forest once the land for it is here, never before', async () => {
    // A camera can be put down in deep forest a moment ahead of its land.
    const camera = new T.Vector3(-49700, 270, -85500), i = Math.floor(camera.x / plotSize), j = Math.floor(camera.z / plotSize)
    const cards = new T.PlaneGeometry()
    const stands = streamStands(new T.Scene(), [], cards, new T.MeshBasicMaterial(), [])
    stands.update(camera)
    expect(stands.stems(i, j)).toBeUndefined()
    await moveRegion(read, ...squaresAbout(camera.x, camera.z))
    for (const tell of landMoved) tell()
    stands.update(camera)
    expect(stands.stems(i, j)!.length).toBeGreaterThan(1000)
    cards.dispose()
  })

  it('lays the snow by the real ground and woods of far places', async () => {
    const x = -49700, z = -85500
    await moveRegion(read, 0, 0)
    const guessed = lieAt(x, z)
    await moveRegion(read, ...squaresAbout(x, z))
    const lie = lieAt(x, z)
    expect(lie).not.toEqual(guessed)
    const reach = 16, climb = (altitude(x + reach, z) - altitude(x - reach, z)) / (2 * reach)
    expect(Math.abs(lie[0] - climb)).toBeLessThan(0.05)
    for (let k = 0; k < 40; k++) expect(canopyAt(x + 90 * k, z)).toBeCloseTo(ecology(x + 90 * k, z)!.canopy, 6)
    for (const s of outposts) expect(ploughed(s.x, s.z), s.name).toBe(true)
  })
})
