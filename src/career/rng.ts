// Small deterministic random source so a career seed always produces the same jobs.
export type Rng = () => number

export function rng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function mix(...parts: (number | string)[]) {
  let h = 2166136261
  for (const part of parts) {
    const s = String(part)
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
    h = Math.imul(h ^ 0x9e37, 16777619)
  }
  return h >>> 0
}

export const between = (r: Rng, lo: number, hi: number) => lo + (hi - lo) * r()
export const int = (r: Rng, lo: number, hi: number) => Math.floor(between(r, lo, hi + 1))
export const pick = <T>(r: Rng, list: readonly T[]) => list[Math.floor(r() * list.length)]
export function weighted<T>(r: Rng, list: readonly (readonly [T, number])[]) {
  const total = list.reduce((s, [, w]) => s + w, 0)
  let x = r() * total
  for (const [item, w] of list) if ((x -= w) < 0) return item
  return list[list.length - 1][0]
}
