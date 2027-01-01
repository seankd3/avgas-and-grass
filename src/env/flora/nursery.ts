import { stripDistance, strips } from '../../land'
import { discharge, enlist } from '../../roam'
import { workerName } from '../../worldsim'
import { lanes } from '../lanes'

// Every plot of plants is laid out by one worker, the nearest first. The page
// only copies what comes back. Until then a plot stands empty.

export type Kind = 'scrub' | 'grass' | 'cover'
export type Request = { kind: Kind; i: number; j: number; layer: number }
type Order = Request & {
  pitch: number
  /** How far from the eye anyone still wants it. */
  reach: number
  settle: (result: object) => void
  drop: () => void
  /** The worker could not lay it out. */
  fail: () => void
}

let worker: Worker | undefined, jobs: ReturnType<typeof lanes<Order>> | undefined, broken = false
const clients = new Set<() => void>(), orders = new Set<Order>(), sent = new Set<Order>()
let first: object | undefined
/** Plots at the worker at a time, and where the eye last was. */
const most = 12, eye = { x: NaN, z: NaN }

function open() {
  if (worker || broken || typeof Worker === 'undefined') return worker
  worker = enlist(new Worker(new URL('./nursery.worker.ts', import.meta.url), { type: 'module', name: workerName() }))
  jobs = lanes<Order>(worker, most)
  if (first) worker.postMessage(first)
  worker.onmessage = ({ data }: MessageEvent<{ id: number; failed?: boolean }>) => {
    jobs!.settle(data)?.settle(data)
    for (const order of sent) if (!jobs!.has(order)) {
      sent.delete(order)
      if (data.failed) order.fail()
    }
    // Keep it at work between frames too.
    dispatch()
  }
  worker.onerror = () => {
    broken = true
    close()
    // Everyone goes back to laying out their own.
    for (const lost of clients) lost()
  }
  return worker
}
function close() {
  discharge(worker)?.terminate()
  worker = jobs = undefined
  orders.clear()
  sent.clear()
}

/** What the plants of the ground cover need to know of their own shapes. */
export function sendFootprints(prints: Float32Array[]) {
  first = { prints }
  worker?.postMessage(first)
}

function dispatch() {
  const { x, z } = eye, near: { order: Order; range: number }[] = [], free = most - jobs!.size
  // Going through what is asked for is worth it for a handful of plots, not for one.
  if (!orders.size || free < most / 2) return
  for (const order of orders) {
    const range = Math.max(Math.abs((order.i + .5) * order.pitch - x), Math.abs((order.j + .5) * order.pitch - z))
    // Passed by since it was asked for.
    if (range > order.reach + 4 * order.pitch) {
      orders.delete(order)
      order.drop()
    } else if (near.length < free || range < near[near.length - 1].range) {
      let at = near.length
      while (at && near[at - 1].range > range) at--
      near.splice(at, 0, { order, range })
      near.length = Math.min(near.length, free)
    }
  }
  for (const { order } of near) {
    const { kind, i, j, layer } = order
    if (jobs!.send(order, { kind, i, j, layer })) {
      orders.delete(order)
      sent.add(order)
    }
  }
}

/**
 * One kind of plant's share of the worker. `lay` gives a plot of its own to
 * fill in later, or a finished one where there are no workers. `fresh` holds
 * the layers that have had plots back since it was last cleared.
 */
export function nursery<R extends object>(kind: Kind, local: (i: number, j: number, layer: number) => R, empty: () => R, { pitch, reach, lost, back }: {
  pitch: (layer: number) => number; reach: (layer: number) => number; lost: () => void; back?: () => void
}) {
  const fresh = new Set<number>(), awaited = new Set<R>()
  // Plots that were left behind before they were laid out.
  const dropped = new WeakSet<R>()
  if (open()) clients.add(lost)
  return {
    get remote() { return !!worker },
    fresh,
    /** Whether it has more to come. */
    get busy() { return awaited.size > 0 },
    /** Whether a plot will stay empty unless it is asked for again. */
    stale: (plot: R) => dropped.has(plot),
    lay(i: number, j: number, layer: number) {
      if (!worker) return local(i, j, layer)
      const plot = empty(), size = pitch(layer)
      awaited.add(plot)
      let tries = 0
      const order: Order = {
        kind, i, j, layer, pitch: size, reach: reach(layer),
        drop() {
          awaited.delete(plot)
          dropped.add(plot)
        },
        fail() {
          if (!awaited.has(plot)) return
          // Once more, and then the ground stays bare until the eye has been elsewhere.
          if (!tries++) return void orders.add(order)
          awaited.delete(plot)
          back?.()
        },
        settle(result) {
          // Not wanted any more.
          if (!awaited.delete(plot)) return
          // The worker does not know of strips the pilot has staked.
          const staked = strips.some(s => s.staked && stripDistance(s, (i + .5) * size, (j + .5) * size) < 60 + size)
          Object.assign(plot, staked ? local(i, j, layer) : result)
          fresh.add(layer)
          back?.()
        },
      }
      orders.add(order)
      return plot
    },
    /** Once a frame: hand over the plots nearest to the eye. */
    send({ x, z }: { x: number; z: number }) {
      Object.assign(eye, { x, z })
      if (worker) dispatch()
    },
    /** Nobody wants what was asked for any more. */
    forget() {
      for (const order of orders) if (order.kind === kind) orders.delete(order)
      awaited.clear()
    },
    close() {
      this.forget()
      clients.delete(lost)
      if (!clients.size) close()
    },
  }
}
