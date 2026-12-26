import * as T from 'three'
import { altitude, setCloseRelief } from '../../land'
import { workerName } from '../../worldsim'
import { discharge, enlist } from '../../roam'
import { core, fine } from './erode'
import { span, type Finished } from './finish'
import { across, rings, type Ring } from './rings'
import { closeUniforms } from './seat'

const size = across * span
type Job = { ring: number; i: number; j: number }
type Reply = Job & { tile?: Finished }

/** Every ring in one texture, a layer each. */
function ringMap() {
  const map = new T.DataArrayTexture(new Uint16Array(4 * size * size * rings.length), size, size, rings.length)
  map.type = T.HalfFloatType
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

function ring({ scale, ceiling }: Ring, layer: number, map: T.DataArrayTexture, renderer: T.WebGLRenderer) {
  const blank = new Uint16Array(4 * span * span)
  const patch = new T.DataTexture(blank, span, span, T.RGBAFormat, T.HalfFloatType)
  let amount = 0
  const square = core * scale, cell = fine * scale
  /** Squares by index, for everything that stands or rolls on them. */
  const loaded = new Map<string, Finished>()
  /** Squares with nothing to simulate: open water, runways. */
  const empty = new Set<string>()
  const slots = Array<string | undefined>(across * across)
  const wrap = (n: number) => ((n % across) + across) % across
  const at = new T.Vector3()
  let ci = 0, cj = 0, x = 0, z = 0, active = false

  const missing = (busy: readonly (Job | undefined)[], id: number) => {
    const list: { i: number; j: number; d: number }[] = []
    if (active) for (let j = cj - 1; j <= cj + 1; j++)
      for (let i = ci - 1; i <= ci + 1; i++) {
        const key = i + ',' + j
        if (loaded.has(key) || empty.has(key) || busy.some(b => b && b.ring === id && b.i === i && b.j === j)) continue
        list.push({ i, j, d: Math.hypot((i + 0.5) * square - x, (j + 0.5) * square - z) })
      }
    return list.sort((a, b) => a.d - b.d)
  }
  return {
    missing,
    amount: () => amount,
    relief(u: number, v: number) {
      const i = Math.floor(u / square), j = Math.floor(v / square)
      const tile = loaded.get(i + ',' + j)
      if (!tile) return 0
      const p = (u - i * square) / cell, q = (v - j * square) / cell
      const a = Math.min(span - 1, Math.floor(p)), b = Math.min(span - 1, Math.floor(q)), tx = p - a, tz = q - b
      const h = tile.heights, c = b * (span + 1) + a
      return scale * ((1 - tz) * ((1 - tx) * h[c] + tx * h[c + 1]) + tz * ((1 - tx) * h[c + span + 1] + tx * h[c + span + 2])) / 1000
    },
    receive({ i, j, tile }: Reply) {
      const key = i + ',' + j
      if (tile) loaded.set(key, tile)
      else empty.add(key)
      while (loaded.size > 25) loaded.delete(loaded.keys().next().value!)
    },
    move(eye: T.Vector3, above: number) {
      x = eye.x
      z = eye.z
      active = above < ceiling
      ci = Math.floor(x / square)
      cj = Math.floor(z / square)
      amount = 1 - T.MathUtils.smoothstep(above, 0.6 * ceiling, ceiling)
      if (!active) return
      let sent = false
      for (let j = cj - 1; j <= cj + 1; j++)
        for (let i = ci - 1; i <= ci + 1; i++) {
          const slot = wrap(j) * across + wrap(i), key = i + ',' + j, tile = loaded.get(key)
          const holds = tile ? key : ''
          // One square a frame. Clear what another place left behind at once.
          if (slots[slot] === holds || (tile && sent)) continue
          patch.image.data = tile?.texels ?? blank
          patch.needsUpdate = true
          renderer.copyTextureToTexture(patch, map, null, at.set(wrap(i) * span, wrap(j) * span, layer))
          slots[slot] = holds
          if (tile) sent = true
        }
    },
    dispose() {
      patch.dispose()
    },
  }
}

/** Keeps the ground around the eye simulated in every ring. */
export function closeGround(renderer: T.WebGLRenderer) {
  const map = ringMap()
  const near = rings.map((r, k) => ring(r, k, map, renderer))
  const cores = typeof Worker === 'undefined' ? 0 : navigator.hardwareConcurrency || 4
  const workers = Array.from({ length: cores && Math.max(1, Math.min(4, Math.floor(cores / 3))) }, () =>
    enlist(new Worker(new URL('./close.worker.ts', import.meta.url), { type: 'module', name: workerName() })))
  const busy = workers.map(() => undefined as Job | undefined)
  let disposed = false
  workers.forEach((worker, k) => {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      busy[k] = undefined
      if (disposed) return
      near[data.ring].receive(data)
      ask()
    }
    // Without its worker the ground here stays as smooth as the survey.
    worker.onerror = () => {
      discharge(worker).terminate()
      busy[k] = { ring: -1, i: 0, j: 0 }
    }
  })
  function ask() {
    if (disposed) return
    workers.forEach((worker, k) => {
      if (busy[k]) return
      // The wide ring first: it is seen from further away. Neighbouring
      // squares share work, so a worker prefers its own rows.
      for (let id = near.length - 1; id >= 0; id--) {
        const list = near[id].missing(busy, id)
        const next = list.find(w => ((w.j % workers.length) + workers.length) % workers.length === k) ?? list[0]
        if (!next) continue
        busy[k] = { ring: id, i: next.i, j: next.j }
        worker.postMessage(busy[k])
        return
      }
    })
  }

  closeUniforms.closeMap.value = map
  setCloseRelief((x, z) => near[0].relief(x, z) + near[1].relief(x, z) + near[2].relief(x, z))
  return {
    pending: () => workers.length
      ? near.reduce((sum, r, id) => sum + r.missing(busy, id).length, 0) + busy.filter(b => b && b.ring >= 0).length : 0,
    update(camera: T.Vector3) {
      const above = camera.y - altitude(camera.x, camera.z)
      for (const r of near) r.move(camera, above)
      closeUniforms.closeAmount.value = near.map(r => r.amount())
      closeUniforms.closeEye.value.copy(camera)
      ask()
    },
    dispose() {
      disposed = true
      for (const w of workers) discharge(w).terminate()
      for (const r of near) r.dispose()
      map.dispose()
      // A replacement may already have taken over.
      if (closeUniforms.closeMap.value !== map) return
      closeUniforms.closeMap.value = null
      setCloseRelief(undefined)
    },
  }
}
export type CloseGround = ReturnType<typeof closeGround>
