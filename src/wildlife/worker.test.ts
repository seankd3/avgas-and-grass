// @ts-ignore The browser project excludes Node typings.
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { afterAll, expect, it, vi } from 'vitest'
import { populate, type Animal } from './habitat'
import { createWildlife } from './index'

afterAll(() => vi.unstubAllGlobals())

it('brings every animal from the worker to the scene, plain at first and then with its hair', async () => {
  let ask: (e: { data: unknown }) => Promise<void> = async () => {}
  const waiting: unknown[] = [], page: { onmessage?: (e: { data: unknown }) => void } = {}
  vi.stubGlobal('fetch', async () => new Response(readFileSync('public/wildlife/animals.bin')))
  vi.stubGlobal('self', { postMessage: (data: unknown, { transfer }: { transfer: Transferable[] }) => waiting.push(structuredClone(data, { transfer })), set onmessage(f: typeof ask) { ask = f } })
  vi.stubGlobal('Worker', class {
    postMessage(data: unknown) { void ask({ data }) }
    set onmessage(f: (e: { data: unknown }) => void) { page.onmessage = f }
    terminate() {}
  })
  await import('./coat.worker')
  const deliver = async () => {
    for (let k = 0; k < 60 && !waiting.length; k++) await new Promise((ok) => setTimeout(ok, 50))
    for (const data of waiting.splice(0)) page.onmessage!({ data })
  }
  const land = { altitude: () => 388 }, scene = new T.Scene(), wildlife = createWildlife(scene, land), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
  await deliver()
  await deliver()
  let at: Animal | undefined
  for (let i = 5; !at; i++) at = populate(i, -20, 18, land, () => true).find((a) => a.brain.species === 'caribou')
  const drawn = () => {
    const seen: Record<string, number> = {}
    scene.traverse((o) => { if (o instanceof T.InstancedMesh && o.visible && o.name) seen[o.name] = o.count })
    return seen
  }
  const look = (away: number) => {
    camera.position.set(at.p.x, 389.5, at.p.z + away)
    camera.lookAt(at.p)
    wildlife.update(1 / 60, camera, { x: 0, y: 1e4, z: 0, throttle: 0 }, false, 18)
  }
  look(170)
  expect(Object.entries(drawn()).filter(([name]) => name.startsWith('caribou')).reduce((n, [, count]) => n + count, 0)).toBeGreaterThan(5)
  await deliver()
  look(8)
  expect(drawn()['caribou 0']).toBeGreaterThan(0)
  const near = scene.getObjectByName('caribou 0') as T.InstancedMesh
  expect(near.geometry.index!.count / 3).toBeGreaterThan(50000)
  wildlife.dispose()
}, 60000)
