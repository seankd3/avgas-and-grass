// The trees that have been broken: a short list, oldest forgotten first, plain enough to save. The
// forest and the airplane's collisions ask it which stems no longer stand. No imports, so anything can
// use it without a cycle.

export type Stem = {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly h: number
  /** Crown diameter, prototype and turn, as the forest drew it (src/env/plant.ts). */
  readonly width: number
  readonly id: number
  readonly angle: number
}
export type BrokenStem = Stem & {
  /** Where along its height the two halves part, 0 to 1. */
  readonly at: number
  /** Direction it fell, as atan2(dx, dz), rad. */
  readonly heading: number
}

/** Broken trees remembered at once. The oldest grows back, far behind by then. */
export const MOST_BROKEN = 256

// Two centimetres tells any two stems apart; 25 bits a side reaches 670 km either way.
const key = (x: number, z: number) => (Math.round(x * 50) + 2 ** 25) * 2 ** 26 + Math.round(z * 50) + 2 ** 25

export function brokenList() {
  const stems = new Map<number, BrokenStem>()
  let version = 0
  function add(s: BrokenStem) {
    const k = key(s.x, s.z)
    if (stems.has(k)) return false
    stems.set(k, s)
    if (stems.size > MOST_BROKEN) stems.delete(stems.keys().next().value!)
    version++
    return true
  }
  return {
    /** Whether the stem rooted here is broken. Cheap enough to ask of every stem in a frame. */
    has: (x: number, z: number) => stems.size > 0 && stems.has(key(x, z)),
    add,
    all: () => stems.values(),
    get size() {
      return stems.size
    },
    /** Goes up with every change, so drawn stands know when to leave a stem out. */
    get version() {
      return version
    },
    /** Plain rows for a save. */
    save: (): number[][] => [...stems.values()].map((s) => [s.x, s.y, s.z, s.h, s.width, s.id, s.angle, s.at, s.heading]),
    /** Read a save back, or clear the list. Rows that make no sense are dropped. */
    restore(rows?: unknown) {
      stems.clear()
      version++
      if (!Array.isArray(rows)) return
      for (const r of rows.slice(-MOST_BROKEN)) {
        if (!Array.isArray(r) || r.length !== 9 || !r.every(Number.isFinite)) continue
        const [x, y, z, h, width, id, angle, at, heading] = r as number[]
        if (h > 0 && h < 100 && width > 0 && id >= 0 && Number.isInteger(id) && at >= 0 && at < 1) add({ x, y, z, h, width, id, angle, at, heading })
      }
    },
  }
}
export type BrokenList = ReturnType<typeof brokenList>

/** This world's broken trees. */
export const brokenStems = brokenList()
