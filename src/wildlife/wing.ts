// Tip stations run from the inner trailing edge to the leading finger.
// Keep both meshes on the same planform as they switch at 32 metres.
const eagleTips = [
  [2.14, -0.72], [2.36, -0.69], [2.61, -0.64], [2.89, -0.56], [3.16, -0.43],
  [3.36, -0.258], [3.49, -0.048], [3.45, 0.165], [3.31, 0.373], [3.04, 0.534],
]
const ravenTips = [
  [2.13, -0.67], [2.32, -0.629], [2.51, -0.556], [2.74, -0.472], [2.94, -0.364],
  [3.13, -0.249], [3.29, -0.09], [3.34, 0.075], [3.24, 0.218], [3.01, 0.346],
]

export function primaries(eagle: boolean) {
  return eagle ? eagleTips : ravenTips
}

export function tailEdge(eagle: boolean, x: number) {
  return eagle ? -1.46 + 0.4 * x * x : -1.79 + 0.91 * Math.abs(x)
}
