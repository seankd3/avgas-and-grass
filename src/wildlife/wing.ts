// Tip stations run from the inner trailing edge to the leading finger.
// Both meshes keep to the same planform, so nothing jumps as one takes over from the other.
export type Tips = readonly (readonly [x: number, z: number])[]
/** Broad wings with parted fingers, for soaring. */
export const fingered: Tips = [
  [2.14, -0.72], [2.36, -0.69], [2.61, -0.64], [2.89, -0.56], [3.16, -0.43],
  [3.36, -0.258], [3.49, -0.048], [3.45, 0.165], [3.31, 0.373], [3.04, 0.534],
]
export const corvid: Tips = [
  [2.13, -0.67], [2.32, -0.629], [2.51, -0.556], [2.74, -0.472], [2.94, -0.364],
  [3.13, -0.249], [3.29, -0.09], [3.34, 0.075], [3.24, 0.218], [3.01, 0.346],
]
/** Narrow pointed wings, for getting there. */
export const pointed: Tips = [
  [2.05, -0.55], [2.27, -0.54], [2.49, -0.5], [2.7, -0.45], [2.9, -0.39],
  [3.08, -0.32], [3.23, -0.25], [3.35, -0.18], [3.43, -0.11], [3.42, -0.03],
]
