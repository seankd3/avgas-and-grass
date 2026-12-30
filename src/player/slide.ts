/** The ways round something in the way of a step: the part of it that runs along a face turned ever further from it. */
export const turns = [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.4, -1.4].map((a) => {
  const c = Math.cos(a), s = Math.sin(a)
  return [c * c, c * s] as const
})
/** What is left of the step (x, z) going the first of those ways that is `free`, or nothing. */
export function slide(x: number, z: number, free: (x: number, z: number) => boolean): readonly [x: number, z: number] | undefined {
  for (const [along, aside] of turns) {
    const step = [x * along - z * aside, z * along + x * aside] as const
    if (free(...step)) return step
  }
}
