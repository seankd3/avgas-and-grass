// Dedicated two-stage streaming loader for the home Alaska survey.
// Stage 0 ('boot'): fetches & unpacks ONLY 2_2.bin + ways.bin + horizon-home.bin (~930 KB)
// off the main thread (with IndexedDB caching for instant repeat loads).
// Stage 1 ('stream'): streams chart.bin + far.bin, inner 8 tiles, outer 16 tiles, towns.bin,
// and computes full cover + relief + flow + shade heightmaps off the main thread.

import { cacheGet, cacheSet } from './bootCache'
import {
  hold, planesFor, readChart, readHorizon, readPlane, readTowns, Region, storedTiles,
  type Planes, type StreamPainted,
} from './worldsim'
import { coverBytes } from './env/cover'
import { loadOf } from './env/alpine/flow'
import { buildReliefBytes } from './env/relief'
import { landShadeHeights } from './weather/landHeights'

async function readCached(name: string, useCache: boolean): Promise<Uint8Array> {
  if (useCache) {
    const hit = await cacheGet(`worldsim:${name}`)
    if (hit && hit.byteLength > 0) return new Uint8Array(hit)
  }
  const bytes = await readPlane(name)
  if (useCache) void cacheSet(`worldsim:${name}`, bytes)
  return bytes
}

function collectBuffers(obj: Record<string, ArrayBufferView | undefined>): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>()
  for (const val of Object.values(obj)) {
    if (val && val.buffer instanceof ArrayBuffer) seen.add(val.buffer)
  }
  return [...seen]
}

let bootRegion: Region | undefined
let useSharing = false

self.onmessage = async ({ data }: MessageEvent<{ type: 'boot' | 'stream'; planes?: Planes; sharing?: boolean }>) => {
  try {
    if (data.type === 'boot') {
      useSharing = Boolean(data.sharing)
      const planes = data.planes ?? planesFor('surface')
      const [tile22, ways, horizonBytes] = await Promise.all([
        readCached('2_2', true),
        readCached('ways', true),
        readCached('horizon-home', true).catch(() => undefined),
      ])
      // Validate cached payloads; if stale/corrupted, re-fetch cleanly from network.
      let r = new Region(0, 0, 'surface', planes)
      let validWays = ways
      let horizon: ReturnType<typeof readHorizon> | undefined
      try {
        r.putSquare(2, 2, tile22)
        r.lay(validWays)
        horizon = horizonBytes ? readHorizon(horizonBytes) : undefined
      } catch {
        const [fresh22, freshWays, freshHz] = await Promise.all([
          readPlane('2_2'),
          readPlane('ways'),
          readPlane('horizon-home').catch(() => undefined),
        ])
        void cacheSet('worldsim:2_2', fresh22)
        void cacheSet('worldsim:ways', freshWays)
        if (freshHz) void cacheSet('worldsim:horizon-home', freshHz)
        r = new Region(0, 0, 'surface', planes)
        r.putSquare(2, 2, fresh22)
        r.lay(validWays = freshWays)
        horizon = freshHz ? readHorizon(freshHz) : undefined
      }
      bootRegion = r
      if (useSharing) {
        self.postMessage({ type: 'boot', homeWays: validWays, horizon })
      } else {
        // Non-SAB fallback: send raw center tile bytes (~5 MB) so bootRegion stays live in this worker for Stage 1.
        const copy22 = tile22.slice()
        const copyWays = validWays.slice()
        const msg = { type: 'boot', tile22: copy22, homeWays: copyWays, horizon }
        const transfer = [
          copy22.buffer,
          copyWays.buffer,
          ...(horizon ? collectBuffers(horizon as unknown as Record<string, ArrayBufferView | undefined>) : []),
        ]
        self.postMessage(msg, { transfer })
      }
      return
    }

    if (data.type === 'stream' && bootRegion) {
      const r = bootRegion
      // 1. Full-Alaska 200 m chart + 100 m far horizon
      const [chartBytes, farBytes] = await Promise.all([readPlane('chart'), readPlane('far')])
      const fullChart = readChart(chartBytes, farBytes)
      self.postMessage(
        { type: 'chart', chart: fullChart },
        { transfer: useSharing ? [] : collectBuffers(fullChart as unknown as Record<string, ArrayBufferView | undefined>) },
      )

      // 2. Inner ring of 8 squares around home (1_1..3_3 excluding 2_2)
      const ring1: [number, number][] = []
      const ring2: [number, number][] = []
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
          if (row === 2 && col === 2) continue
          if (Math.abs(row - 2) <= 1 && Math.abs(col - 2) <= 1) ring1.push([row, col])
          else ring2.push([row, col])
        }
      }

      const fetchList = async (coords: [number, number][]) => {
        const fetched = await Promise.all(
          coords.map(async ([row, col]) => {
            const name = `${row}_${col}`
            const bytes = storedTiles.has(name) ? await readPlane(name) : undefined
            return [row, col, bytes] as const
          }),
        )
        for (const [row, col, bytes] of fetched) if (!bytes) r.putSquare(row, col, undefined)
        for (const [row, col, bytes] of fetched) if (bytes) r.putSquare(row, col, bytes)
      }

      await fetchList(ring1)
      if (useSharing) self.postMessage({ type: 'ring', ring: 1 })

      // 3. Outer ring of 16 squares + towns.bin in parallel
      const townsPromise = readPlane('towns').then(readTowns)
      await fetchList(ring2)
      const towns = await townsPromise
      // Install towns before coverBytes() drains town clearings via townGap().
      hold({ row: 0, col: 0, planes: r.planes, towns })

      // Compute full 44 km cover + relief + glacier load + shade heightmap off the main thread.
      const cover = coverBytes(r)
      const relief = buildReliefBytes(r.head, r.water)
      const heights = landShadeHeights(r)
      const load = loadOf(cover, r.left, r.top)
      const painted: StreamPainted = { x: r.left, z: r.top, cover, relief, heights, load }
      const transfer: ArrayBuffer[] = [cover.buffer, relief.buffer, heights.buffer, load.bytes.buffer as ArrayBuffer]
      if (!useSharing) transfer.push(...collectBuffers(r.planes as Record<string, ArrayBufferView | undefined>))
      self.postMessage(
        { type: 'complete', towns, painted, planes: useSharing ? undefined : r.planes },
        { transfer },
      )
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
