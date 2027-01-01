import * as T from 'three'
import { landPainted } from '../roam'
import type { pourer } from '../render/pour'
import { coverWidth, heldSize, region, surveyWidth } from '../worldsim'
import type { Painted } from './fields.worker'
import { coverBytes } from './cover'
import { loadOf, setLoad } from './alpine/flow'
import { buildReliefBytes } from './relief'

// Maps of the detailed land, with v increasing south. From its middle, sample
// the 20 m cover at (xz + 22010.) / 44020. and the 10 m relief at (xz + 22005.)
// / 44010. They are linear data. Only the terrain material owns their lifetime.
function dress(map: T.DataTexture | T.DataArrayTexture) {
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
const reliefMap = (bytes: Uint8Array | null, size = surveyWidth) => dress(new T.DataTexture(bytes as Uint8Array<ArrayBuffer>, size, size)) as T.DataTexture
/** Water, ground cover, roads and glacier flow, in that order. */
const coverMap = (bytes: Uint8Array | null, size = coverWidth) => dress(new T.DataArrayTexture(bytes as Uint8Array<ArrayBuffer>, size, size, 4)) as T.DataArrayTexture

// Neutral 1x1x4 cover placeholder used during Stage 0 boot while the background
// worker streams & computes full cover + relief maps (poured smoothly at 1 strip/frame).
function placeholderCover() {
  // Layer 0: flow=0, moisture=90, soil=180, gravel=0
  // Layer 1: snow=0, glacier=0, scree=0, burn=0
  // Layer 2: waySide=255 (no road), wayHalf=0, permafrost=0, wetByte=0
  // Layer 3: glacier flow=0
  return coverMap(new Uint8Array([
    0, 90, 180, 0,
    0, 0, 0, 0,
    255, 0, 0, 0,
    0, 0, 0, 0,
  ]), 1)
}

// Twenty million normals take a good part of a second, so the page works them out
// beside the rest of the loading. Until then the ground reads as level.
function firstRelief(uniform: T.IUniform<T.DataTexture>, head: Uint16Array, water: Uint8Array) {
  if (typeof Worker === 'undefined') {
    uniform.value = reliefMap(buildReliefBytes(head, water))
    return
  }
  const blank = uniform.value
  const worker = new Worker(new URL('./relief.worker.ts', import.meta.url), { type: 'module' })
  const show = (bytes: Uint8Array) => {
    worker.terminate()
    // The player may already have moved on to other land.
    if (uniform.value !== blank) return
    uniform.value = reliefMap(bytes)
    blank.dispose()
  }
  worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => show(data)
  worker.onerror = () => show(buildReliefBytes(head, water))
  worker.postMessage({ head, water })
}

export function createTerrainFields(pour?: ReturnType<typeof pourer>['pour']) {
  if (!region?.surface) return
  const { head, water, left, top } = region
  const middle = { value: new T.Vector2(left + heldSize / 2, top + heldSize / 2) }
  const relief = { value: reliefMap(new Uint8Array([128, 128, 128, 255]), 1) }
  let cover: { value: T.DataArrayTexture }
  if (region.complete || !pour) {
    const painted = coverBytes(region)
    cover = { value: coverMap(painted) }
    setLoad(loadOf(painted, left, top))
    firstRelief(relief, head, water)
  } else {
    // Stage 0 streaming boot: start with 1x1x4 placeholder (0 ms, 0 MB upload stall).
    // Stage 1 worldsim.worker sends the full cover + relief + load via landPainted -> pour().
    cover = { value: placeholderCover() }
  }
  function repaint(maps: Painted) {
    const next = { cover: coverMap(null), relief: reliefMap(null) }
    pour!({
      maps: [{ texture: next.cover, data: maps.cover }, { texture: next.relief, data: maps.relief }],
      done() {
        cover.value.dispose()
        relief.value.dispose()
        cover.value = next.cover
        relief.value = next.relief
        setLoad(maps.load)
        middle.value.set(maps.x + heldSize / 2, maps.z + heldSize / 2)
      },
    })
  }
  if (pour) landPainted.add(repaint)
  return {
    cover, relief, middle,
    dispose() {
      landPainted.delete(repaint)
      cover.value.dispose()
      relief.value.dispose()
    },
  }
}
