import type { BufferGeometry } from 'three'
import { smooth } from '../../land'
import { cells, count, edgeNodes, row } from '../patch'

export function transitionWeight(distance: number, altitude: number, size: number) {
  return smooth(0.93, 1.28, Math.max(distance, altitude * 0.5) / size)
}

// Fast pre-check sharing the exact 70 m lowland floor of transition().
// Returns false whenever fade === 0 for every vertex, letting callers avoid
// allocating temporary geometries and array copies on lowland tiles.
export function needsTransition(childPos: Float32Array, parentPos: Float32Array, step: number) {
  const rim = row * row
  const skirt = step * 2.5
  let childHigh = false
  for (let k = 0; k < count; k++) {
    if (childPos[k * 3 + 1] + (k < rim ? 0 : skirt) > 70) {
      childHigh = true
      break
    }
  }
  if (!childHigh) return false
  for (let k = 0; k < rim; k++) {
    if (parentPos[k * 3 + 1] > 70) return true
  }
  return false
}

// Each fine vertex is either a parent sample or the midpoint of one
// parent edge. Keep the original height and normal for exact restoration.
// The skirt shares the same x,z and follows its corresponding rim height.
export function transition(parent: BufferGeometry, child: BufferGeometry, of?: { size: number; left: 0 | 1; top: 0 | 1 }) {
  const pos = child.getAttribute('position')
  const normal = child.getAttribute('normal')
  const coarse = parent.getAttribute('position')
  const face = parent.getAttribute('normal')
  const indices = parent.getIndex()!
  // Cliff faces lean off the sample grid, on small tiles those of the parent too. So whoever knows
  // where the two lie should tell. Measured, it only holds for a parent on the grid.
  const step = of ? of.size / cells / 2 : (coarse.getX(1) - coarse.getX(0)) / 2
  const left = cells * (of ? of.left : Math.round((pos.getX(0) - coarse.getX(0)) / (step * cells)))
  const top = cells * (of ? of.top : Math.round((pos.getZ(0) - coarse.getZ(0)) / (step * cells)))
  // Bound both endpoints so a moving crest cannot be culled while the
  // worker-supplied bounding sphere still reflects the fine mesh alone.
  if (!child.boundingSphere) child.computeBoundingSphere()
  const bounds = child.boundingSphere!
  let radius2 = bounds.radius ** 2
  const source = new Float32Array(count * 6)
  const target = new Float32Array(count * 6)
  let active = false
  for (let k = 0; k < count; k++) {
    const node = k < row * row ? k : edgeNodes[k - row * row]
    const x = left + (node % row)
    const z = top + Math.floor(node / row)
    const i = x >> 1, j = z >> 1
    const a = j * row + i
    let lo = a, hi = a + (x & 1) + (z & 1) * row
    // connectCrests can flip the diagonal across an arête.
    if ((x & 1) && (z & 1) && indices.getX((j * cells + i) * 6 + 2) === a + 1) {
      lo = a + 1
      hi = a + row
    }
    const skirt = k < row * row ? 0 : step * 2.5
    const height = (coarse.getY(lo) + coarse.getY(hi)) * 0.5
    // Keep water beds, bank geometry and lowland vegetation anchored.
    const fade = smooth(70, 260, Math.min(pos.getY(k) + skirt, height))
    const base = 6 * k
    source[base] = pos.getY(k)
    target[base] = source[base] + fade * (height - skirt - source[base])
    source[base + 4] = pos.getX(k)
    source[base + 5] = pos.getZ(k)
    target[base + 4] = source[base + 4] + fade * ((coarse.getX(lo) + coarse.getX(hi)) / 2 - source[base + 4])
    target[base + 5] = source[base + 5] + fade * ((coarse.getZ(lo) + coarse.getZ(hi)) / 2 - source[base + 5])
    if (fade > 0 && target[base] !== source[base]) active = true
    radius2 = Math.max(radius2,
      (pos.getX(k) - bounds.center.x) ** 2 +
      (target[base] - bounds.center.y) ** 2 +
      (pos.getZ(k) - bounds.center.z) ** 2)
    for (let c = 0; c < 3; ++c) {
      const t = base + c + 1
      source[t] = normal.getComponent(k, c)
      const average = (face.getComponent(lo, c) + face.getComponent(hi, c)) * 0.5
      target[t] = source[t] + fade * (average - source[t])
      if (fade > 0 && target[t] !== source[t]) active = true
    }
  }
  bounds.radius = Math.sqrt(radius2)
  if (!active) return () => {}
  const posArr = pos.array as Float32Array
  const normArr = normal.array as Float32Array
  let previous = 0
  return (amount: number) => {
    const q = Math.round(amount * 50) / 50
    if (q === previous) return
    previous = q
    for (let k = 0; k < count; k++) {
      const b = k * 6
      const v = k * 3
      posArr[v] = source[b + 4] + q * (target[b + 4] - source[b + 4])
      posArr[v + 2] = source[b + 5] + q * (target[b + 5] - source[b + 5])
      posArr[v + 1] = source[b] + q * (target[b] - source[b])
      normArr[v] = source[b + 1] + q * (target[b + 1] - source[b + 1])
      normArr[v + 1] = source[b + 2] + q * (target[b + 2] - source[b + 2])
      normArr[v + 2] = source[b + 3] + q * (target[b + 3] - source[b + 3])
    }
    pos.needsUpdate = normal.needsUpdate = true
  }
}

/** What stands and lies on a tile: its attributes of four numbers to a vertex. */
export type Dress = Record<'biome' | 'grove' | 'lie', ArrayLike<number>>
const worn = ['biome', 'grove', 'lie'] as const
/**
 * Lets the plants, snow and water of a fine tile grow out of its parent's, the way transition()
 * does its shape. Otherwise a wood or a bare patch would change all at once where a tile splits.
 * `left` and `top` tell which quarter of the parent this is. Gives nothing where the two agree.
 */
export function dressing(parent: Dress, child: Dress, left: 0 | 1, top: 0 | 1, indices: ArrayLike<number>) {
  const source = worn.map(name => new Float32Array(child[name]))
  const target = source.map(a => new Float32Array(a.length))
  // Metres to water, metres to a yard, and the rest run 0 to 1. Snow and wet lie as shorts.
  const least = [[2, 4, 0.02, 0.02], [0.02, 0.02, 0.1, 0.02], [300, 300, 300, 300]]
  const los = new Int32Array(count), his = new Int32Array(count)
  let apart = false
  for (let k = 0; k < count; k++) {
    const node = k < row * row ? k : edgeNodes[k - row * row]
    const x = left * cells + (node % row), z = top * cells + Math.floor(node / row)
    const i = x >> 1, j = z >> 1
    let lo = j * row + i, hi = lo + (x & 1) + (z & 1) * row
    if ((x & 1) && (z & 1) && indices[(j * cells + i) * 6 + 2] === lo + 1) hi = lo + row, lo++
    los[k] = 4 * lo
    his[k] = 4 * hi
  }
  for (let a = 0; a < worn.length; a++) {
    const from = parent[worn[a]], fine = source[a], out = target[a], most = least[a]
    for (let k = 0; k < count; k++) for (let c = 0; c < 4; c++) {
      const was = (from[los[k] + c] + from[his[k] + c]) / 2
      out[4 * k + c] = was
      if (!apart && Math.abs(was - fine[4 * k + c]) > most[c]) apart = true
    }
  }
  if (!apart) return
  const now = source.map(a => a.slice())
  let previous = 0
  /** Blends to `amount` of the parent and hands back what to draw, or nothing if that has not changed. */
  return (amount: number): Record<keyof Dress, Float32Array> | undefined => {
    const q = Math.round(amount * 16) / 16
    if (q === previous) return
    previous = q
    for (let a = 0; a < now.length; a++) for (let k = 0; k < now[a].length; k++) now[a][k] = source[a][k] + q * (target[a][k] - source[a][k])
    return { biome: now[0], grove: now[1], lie: now[2] }
  }
}
