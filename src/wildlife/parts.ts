import * as T from 'three'
import { packPart, unpackPart } from '../render/geometry'

// Extend the renderer's transfer format locally. Surface is two normalized
// bytes per vertex (gloss and tip mobility). Skin is an index count.
export function packCoat(g: T.BufferGeometry, transfer: Transferable[]) {
  const surface = g.getAttribute('surface').array
  transfer.push(surface.buffer)
  return { ...packPart(g, transfer), surface, skin: g.userData.skin as number }
}
export type CoatPart = ReturnType<typeof packCoat>

export function unpackCoat(data: CoatPart) {
  const g = unpackPart(data)
  g.setAttribute('surface', new T.BufferAttribute(data.surface, 2, true))
  g.userData.skin = data.skin
  return g
}
