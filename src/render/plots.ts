// Fixed-size, direct-mapped cache for the square of procedural 8 m plots
// around the camera. The same seed always yields the same world transforms.
// A one-cell move replaces a strip, never the entire understory.
// Returns whether every plot was ready. A budget spreads the first fill of a
// wide field over several calls instead of stalling the frame that needs it.
export function plotCache<T>(radius: number, build: (x: number, z: number) => T, budget = Infinity) {
  const width = radius * 2 + 1
  const slots: { x: number; z: number; value: T }[] = []
  const wrap = (i: number) => ((i % width) + width) % width
  return (x: number, z: number, visit: (value: T) => void) => {
    let left = budget, complete = true
    for (let i = x - radius; i <= x + radius; i++)
      for (let j = z - radius; j <= z + radius; j++) {
        const slot = wrap(i) * width + wrap(j)
        const old = slots[slot]
        if (!old || old.x !== i || old.z !== j) {
          if (left-- <= 0) {
            complete = false
            continue
          }
          slots[slot] = { x: i, z: j, value: build(i, j) }
        }
        visit(slots[slot].value)
      }
    return complete
  }
}

// The 600 m stand batches are useful for distant draw calls but too
// expensive to search when refreshing nearby individual trees.
export function treeIndex<T extends { x: number; z: number }>(stands: { trees: T[] }[]) {
  const cells = new Map<number, T[]>()
  const cell = (v: number) => Math.floor(v / 32)
  for (const stand of stands) for (const tree of stand.trees) {
    const key = cell(tree.x) * 65536 + cell(tree.z)
    const list = cells.get(key)
    if (list) list.push(tree)
    else cells.set(key, [tree])
  }
  return (x: number, z: number, radius: number, visit: (tree: T) => void) => {
    for (let i = cell(x - radius); i <= cell(x + radius); i++)
      for (let j = cell(z - radius); j <= cell(z + radius); j++)
        cells.get(i * 65536 + j)?.forEach(visit)
  }
}
