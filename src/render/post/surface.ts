import type * as T from 'three'

// Shared by the main thread and the wildlife batch builder. No renderer
// or DOM dependency in the worker that also imports the silhouette code.
export const temporalAA = typeof location !== 'undefined' && new URLSearchParams(location.search).get('aa') === 'taau'

export type TemporalSurface = {
  /** Fraction of history to reject, before opacity. */
  reactive?: number
  /** Previous local position, including any instance transform (GLSL expression). */
  previousPosition?: string
}
export const surfaces = new WeakMap<T.Material, TemporalSurface>()
export function temporalSurface(material: T.Material, surface: TemporalSurface) {
  surfaces.set(material, surface)
}
