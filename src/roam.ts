import type * as T from 'three'
import {
  bootPainted, held, homeRegion, homeWays, moveRegion, readPlane, region, returnHome, sharing, spareLand, squareSize,
  startWorldStreaming, takeLand, worldComplete, worldReady, worldUpgraded, type LandMove,
} from './worldsim'
import type { Order, Painted } from './env/fields.worker'

// Keeps the detailed land about the player. Once they are well off its middle, a
// worker lays out the squares ahead, and the page and all its workers go over to
// them. Where memory cannot be shared, each of them fetches its own.
// The edge is never closer than 15 km.
const drift = 0.8 * squareSize

const workers = new Set<Worker>()
let latestTrailsBytes: Uint8Array | undefined

/** Keep a worker on the same land as the page. Returns it. */
export function enlist(worker: Worker) {
  workers.add(worker)
  if (sharing && region) worker.postMessage({ land: held(), trailsBytes: latestTrailsBytes } satisfies LandMove)
  else if (latestTrailsBytes) worker.postMessage({ trailsBytes: latestTrailsBytes } satisfies LandMove)
  return worker
}
/** Forget a worker that is about to stop. Returns it. */
export function discharge<W extends Worker | undefined>(worker: W) {
  if (worker) workers.delete(worker)
  return worker
}

/** Called when other land has come in, before the next frame is built. */
export const landMoved = new Set<() => void>()
/** Called with the maps that colour and shade the new land. They follow the ground by a second or two. */
export const landPainted = new Set<(maps: Painted) => void>()

/** Share raw decompressed trails bytes with all active workers once background trails finish loading. */
export function broadcastTrails(bytes: Uint8Array) {
  latestTrailsBytes = bytes
  for (const worker of workers) worker.postMessage({ trailsBytes: bytes } satisfies LandMove)
}

/** The first square of the land that lies best about a place. */
export function squaresAbout(x: number, z: number) {
  const first = (n: number) => Math.round(n / squareSize)
  return [first(z), first(x)] as const
}

const middle = (n: number) => n * squareSize
/** Whether a place has come too far from the middle of the land held. */
export function strayed(x: number, z: number, row = region?.row ?? 0, col = region?.col ?? 0) {
  return Math.max(Math.abs(x - middle(col)), Math.abs(z - middle(row))) > drift
}

const tellAll = (move: LandMove) => { for (const worker of workers) worker.postMessage(move) }

// When background Stage 1 boot streams in chart, rings, towns, and full cover/relief maps,
// propagate the upgraded land to all enlisted workers and tile/field listeners seamlessly.
worldUpgraded.add(() => {
  if (sharing && region) tellAll({ land: held() })
  for (const tell of landMoved) tell()
})
bootPainted.add((maps) => {
  for (const show of landPainted) show(maps)
})

/** One worker lays out the land, if it can be shared, and paints its maps. */
function prepare(order: Order, ready: () => void) {
  return new Promise<Painted>((done, fail) => {
    const [row, col] = order.goal
    const worker = new Worker(new URL('./env/fields.worker.ts', import.meta.url), { type: 'module', name: sharing ? 'world-sim-shared' : `world-sim-colour ${row} ${col}` })
    worker.onmessage = ({ data }: MessageEvent<Painted | 'laid'>) => {
      if (data === 'laid') return ready()
      worker.terminate()
      done(data)
    }
    worker.onerror = event => {
      worker.terminate()
      fail(event)
    }
    worker.postMessage(order)
  })
}

let moving: Promise<void> | undefined, retry = 0
// Where the player last was, and where they stood when `settle` brought land somewhere else.
let last = { x: 0, z: 0 }, leaving: typeof last | undefined
async function move(row: number, col: number, rest: boolean) {
  if (worldComplete) {
    startWorldStreaming()
    await worldComplete
  }
  let painting: Promise<Painted>
  if (sharing) {
    const atHome = homeRegion!.row === row && homeRegion!.col === col, planes = atHome ? undefined : spareLand()
    await new Promise<void>((ready, fail) => {
      painting = prepare({ goal: [row, col], from: held(atHome ? homeRegion : region), home: homeRegion!.ways ?? homeWays!, planes }, ready)
      painting.catch(fail)
    })
    if (planes) takeLand(row, col, planes)
    else returnHome()
    tellAll({ land: held() })
  } else {
    tellAll({ land: [row, col] })
    painting = prepare({ goal: [row, col] }, () => {})
    painting.catch(() => {})
    await moveRegion(readPlane, row, col, rest)
  }
  for (const tell of landMoved) tell()
  const painted = await painting!
  for (const show of landPainted) show(painted)
}

/** Whether other land is on its way. */
export const roaming = () => !!moving

/** Call every frame. Does nothing until the player nears the end of the detailed land. */
export function roam({ x, z }: Pick<T.Vector3, 'x' | 'z'>) {
  last = { x, z }
  // Someone about to be put elsewhere must not call their old land back first.
  if (leaving && Math.hypot(x - leaving.x, z - leaving.z) < 300) return
  leaving = undefined
  if (!worldReady || moving || !region || !region.complete || !strayed(x, z) || performance.now() < retry) return
  const [row, col] = squaresAbout(x, z)
  moving = move(row, col, true).catch(error => {
    console.error('Could not load the land ahead', error)
    retry = performance.now() + 5000
  }).finally(() => { moving = undefined })
}

/** Bring the detailed land to a place before anyone stands there. */
export async function settle({ x, z }: Pick<T.Vector3, 'x' | 'z'>) {
  if (!worldReady) return
  await worldReady
  if (worldComplete) {
    startWorldStreaming()
    await worldComplete
  }
  await moving
  if (!strayed(x, z)) return
  leaving = last
  await move(...squaresAbout(x, z), false)
}
