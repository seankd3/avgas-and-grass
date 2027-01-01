// @ts-ignore Node typings are omitted from the browser project.
import { createHash } from 'node:crypto'
// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'

const sha256 = (view: ArrayBufferView) =>
  createHash('sha256').update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)).digest('hex')

const readGzip = (url: string) => readFile(`public/${url.replace(/^\/+/, '')}`)
const readUnpacked = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('streams home survey and computes cover/relief/heights/load with exact byte parity to loadRegion (towns installed)', async () => {
  // 1. Baseline via monolithic loadRegion in an isolated module instance.
  vi.resetModules()
  const baseSim = await import('./worldsim')
  const { coverBytes } = await import('./env/cover')
  const { buildReliefBytes } = await import('./env/relief')
  const { landShadeHeights } = await import('./weather/landHeights')
  const { loadOf } = await import('./env/alpine/flow')

  await baseSim.loadRegion(readUnpacked, true)
  const baseRegion = baseSim.region!
  const baseCover = coverBytes(baseRegion)
  const baseRelief = buildReliefBytes(baseRegion.head, baseRegion.water)
  const baseHeights = landShadeHeights(baseRegion)
  const baseLoad = loadOf(baseCover, baseRegion.left, baseRegion.top)

  // 2. Two-stage streaming worker in a fresh module instance.
  vi.resetModules()
  const messages: any[] = []
  const workerSelf: Record<string, any> = {
    name: 'world-sim-boot',
    addEventListener: () => {},
    postMessage: (msg: any) => messages.push(msg),
  }
  vi.stubGlobal('self', workerSelf)
  vi.stubGlobal('document', undefined)
  vi.stubGlobal('location', { href: 'http://127.0.0.1/' })
  vi.stubGlobal('crossOriginIsolated', false)
  vi.stubGlobal('fetch', async (url: string) => new Response(await readGzip(String(url))))

  await import('./worldsim.worker')
  await workerSelf.onmessage({ data: { type: 'boot', sharing: false } })
  await workerSelf.onmessage({ data: { type: 'stream' } })

  const complete = messages.find((m) => m.type === 'complete')
  expect(complete).toBeDefined()
  expect(complete.towns.length).toBeGreaterThan(0)
  expect(sha256(complete.painted.cover)).toBe(sha256(baseCover))
  expect(sha256(complete.painted.relief)).toBe(sha256(baseRelief))
  expect(sha256(complete.painted.heights)).toBe(sha256(baseHeights))
  expect(sha256(complete.painted.load.bytes)).toBe(sha256(baseLoad.bytes))
  for (const [k, a] of Object.entries(baseRegion.planes)) {
    const b = complete.planes[k]
    if (a && b) expect(sha256(b), `plane ${k}`).toBe(sha256(a))
  }
}, 120000)
