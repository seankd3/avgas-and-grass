// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { afterAll, expect, it, vi } from 'vitest'
import { altitude } from '../land'
import { landMoved } from '../roam'
import { moveRegion, region } from '../worldsim'
import { drawnRuns } from './parts'
import { count, patch, patchIndices } from './patch'
import { stream } from './tiles'

const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
afterAll(() => moveRegion(read, 0, 0), 900000)

it('works out anew whatever the worker sketched while it held other land than the page', async () => {
  // A worker holds only the land about the player. What it makes elsewhere is a sketch, told here by its height.
  const sketch = 20000, asked: { id: number; x: number; z: number; size: number; crownsOnly?: boolean; brushOnly?: boolean }[] = []
  let page: { onmessage: (e: { data: object }) => void }
  vi.stubGlobal('Worker', class { onmessage = () => {}; constructor() { page = this as never } postMessage(m: never) { if ('id' in (m as object)) asked.push(m) } terminate() {} })
  const answer = () => {
    for (const { id, x, z, size, crownsOnly, brushOnly } of asked.splice(0)) {
      if (crownsOnly || brushOnly) { page.onmessage({ data: { id, ...(brushOnly ? { brush: null } : { crowns: { roots: new Float32Array(), trees: new Float32Array() } }) } }); continue }
      const g = patch(x, z, size), p = g.getAttribute('position').array as Float32Array
      if (region!.within(x + size / 2, z + size / 2) < 300) for (let k = 1; k < p.length; k += 3) p[k] += sketch
      page.onmessage({ data: { id, land: { attributes: Object.entries(g.attributes).map(([name, a]) => [name, a.array, a.itemSize]), index: undefined }, brush: null } })
    }
  }
  const scene = new T.Scene(), water = { add: () => null, addFromTerrain: () => null, setVisible() {}, remove() {}, flush() {} }
  const update = stream(scene, new T.MeshBasicMaterial(), water as never, new T.MeshBasicMaterial(), () => {})
  const settle = (eye: T.Vector3) => { for (let k = 0; k < 600 && (k < 3 || update.pendingTiles()); k++) { update(eye); answer() } }
  /** Sketched tiles on show within reach of home. */
  const sketched = () => {
    let n = 0
    for (const mesh of scene.children as T.Mesh[]) if (mesh.visible && mesh.geometry?.getAttribute('biome')) {
      const p = mesh.geometry.getAttribute('position').array
      for (const { start, count: all } of drawnRuns(mesh)) for (let at = start; at < start + all; at += patchIndices.length) {
        const o = (at / patchIndices.length) * count * 3 + 3 * 144
        if (p[o + 1] > sketch / 2 && Math.hypot(p[o], p[o + 2]) < 15000) n++
      }
    }
    return n
  }
  const eye = new T.Vector3(0, 0, -6000)
  eye.y = altitude(0, -6000) + 1500
  update(eye)
  await moveRegion(read, 0, 6)
  // The player is back over home, but the worker's land has yet to follow.
  settle(eye.clone().add(new T.Vector3(40, 0, 0)))
  expect(sketched()).toBeGreaterThan(5)
  await moveRegion(read, 0, 0)
  for (const tell of landMoved) tell()
  settle(eye.clone().add(new T.Vector3(80, 0, 0)))
  expect(sketched()).toBe(0)
}, 900000)
