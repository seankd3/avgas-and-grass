// @ts-ignore Node typings are omitted from the browser project.
import { createHash } from 'node:crypto'
// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'

const sha256 = (view: ArrayBufferView) =>
  createHash('sha256').update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)).digest('hex')

const readUnpacked = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('handles shared away and home orders without deadlocking on worldReady or re-fetching towns', async () => {
  // Prepare a real home Held snapshot (as produced on the page after Stage 1 completes).
  vi.resetModules()
  vi.stubGlobal('crossOriginIsolated', true)
  const pageSim = await import('../worldsim')
  const { coverBytes } = await import('./cover')
  await pageSim.loadRegion(readUnpacked, true)
  const homeFrom = pageSim.held()
  const homeWays = pageSim.homeRegion!.ways!
  const homeCoverHash = sha256(coverBytes(pageSim.homeRegion!))

  // Compute reference cover for away region [0, -2] (Tamarack) via loadRegion.
  vi.resetModules()
  vi.stubGlobal('crossOriginIsolated', false)
  const refSim = await import('../worldsim')
  const { coverBytes: refCoverBytes } = await import('./cover')
  await refSim.loadRegion(readUnpacked, true, false, 0, -2)
  const awayCoverHash = sha256(refCoverBytes(refSim.region!))
  const awayLeft = refSim.region!.left
  const awayTop = refSim.region!.top

  // 1. Shared away transition [0, -2]: no separate `{ land }` message is ever sent.
  vi.resetModules()
  const fetchedAway: string[] = []
  const postedAway: any[] = []
  const sharedSelf: Record<string, any> = {
    name: 'world-sim-shared',
    addEventListener: () => {},
    postMessage: (msg: any) => postedAway.push(msg),
  }
  vi.stubGlobal('self', sharedSelf)
  vi.stubGlobal('document', undefined)
  vi.stubGlobal('location', { href: 'http://127.0.0.1/' })
  vi.stubGlobal('crossOriginIsolated', true)
  vi.stubGlobal('fetch', async (url: string) => {
    fetchedAway.push(String(url))
    return new Response(await readFile(`public/${String(url).replace(/^\/+/, '')}`))
  })

  await import('./fields.worker')
  const spare = pageSim.spareLand()
  await sharedSelf.onmessage({ data: { goal: [0, -2], from: homeFrom, home: homeWays, planes: spare } })

  expect(postedAway[0]).toBe('laid')
  expect(postedAway[1].x).toBe(awayLeft)
  expect(postedAway[1].z).toBe(awayTop)
  expect(sha256(postedAway[1].cover)).toBe(awayCoverHash)
  // Must fetch ONLY the 10 new columns (-2 and -1), never re-downloading towns/ways/chart/far.
  expect(fetchedAway.some((u) => u.includes('towns.bin') || u.includes('ways.bin') || u.includes('chart.bin') || u.includes('far.bin'))).toBe(false)
  expect(fetchedAway.length).toBe(10)

  // 2. Shared return-home transition [0, 0]: `from` is homeRegion, no `planes`, zero fetches.
  const fetchedHome: string[] = []
  const postedHome: any[] = []
  sharedSelf.postMessage = (msg: any) => postedHome.push(msg)
  vi.stubGlobal('fetch', async (url: string) => {
    fetchedHome.push(String(url))
    return new Response(await readFile(`public/${String(url).replace(/^\/+/, '')}`))
  })
  await sharedSelf.onmessage({ data: { goal: [0, 0], from: homeFrom, home: homeWays } })

  expect(fetchedHome).toEqual([])
  expect(postedHome[0]).toBe('laid')
  expect(postedHome[1].x).toBe(pageSim.homeRegion!.left)
  expect(postedHome[1].z).toBe(pageSim.homeRegion!.top)
  expect(sha256(postedHome[1].cover)).toBe(homeCoverHash)
}, 120000)

it('preserves non-shared fields.worker loadRegion path when order has no from', async () => {
  vi.resetModules()
  const posted: any[] = []
  const nonSharedSelf: Record<string, any> = {
    name: 'world-sim-colour 0 -2',
    addEventListener: () => {},
    postMessage: (msg: any) => posted.push(msg),
  }
  vi.stubGlobal('self', nonSharedSelf)
  vi.stubGlobal('document', undefined)
  vi.stubGlobal('location', { href: 'http://127.0.0.1/' })
  vi.stubGlobal('crossOriginIsolated', false)
  vi.stubGlobal('fetch', async (url: string) => new Response(await readFile(`public/${String(url).replace(/^\/+/, '')}`)))

  await import('./fields.worker')
  await nonSharedSelf.onmessage({ data: { goal: [0, -2] } })

  expect(posted[0]).toBe('laid')
  expect(posted[1].x).toBe(-2 * 8800 - 22000)
  expect(posted[1].z).toBe(-22000)
  expect(posted[1].cover.byteLength).toBeGreaterThan(0)
}, 120000)
