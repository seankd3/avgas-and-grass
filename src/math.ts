// Scalar helpers shared by the simulation, the world and the renderer.

export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi))
export const blend = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
