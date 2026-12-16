import type { BufferGeometry } from 'three'
import { smooth } from '../../land'
import { cells, count, row } from '../patch'

export function transitionWeight(distance: number, altitude: number, size: number) {
  return smooth(0.93, 1.28, Math.max(distance, altitude * 0.5) / size)
}

// Each fine vertex is either a parent sample or the midpoint of one
// parent edge. Keep the original height and normal for exact restoration.
// The skirt shares the same x,z and follows its corresponding rim height.
export function transition(parent: BufferGeometry, child: BufferGeometry) {
  const pos = child.getAttribute('position')
  const normal = child.getAttribute('normal')
  const coarse = parent.getAttribute('position')
  const face = parent.getAttribute('normal')
  const indices = parent.getIndex()!
  const step = pos.getX(1) - pos.getX(0)
  // Bound both endpoints so a moving crest cannot be culled while the
  // worker-supplied bounding sphere still reflects the fine mesh alone.
  if (!child.boundingSphere) child.computeBoundingSphere()
  const bounds = child.boundingSphere!
  let radius2 = bounds.radius ** 2
  const source = new Float32Array(count * 4)
  const target = new Float32Array(count * 4)
  let active = false
  for (let k = 0; k < count; k++) {
    const x = (pos.getX(k) - coarse.getX(0)) / step
    const z = (pos.getZ(k) - coarse.getZ(0)) / step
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
    const base = 4 * k
    source[base] = pos.getY(k)
    target[base] = source[base] + fade * (height - skirt - source[base])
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
    if (amount === previous) return
    if (amount > 0 && amount < 1 && Math.abs(amount - previous) < 0.02) return
    previous = amount
    for (let k = 0; k < count; k++) {
      const b = k * 4
      const v = k * 3
      posArr[v + 1] = source[b] + amount * (target[b] - source[b])
      normArr[v] = source[b + 1] + amount * (target[b + 1] - source[b + 1])
      normArr[v + 1] = source[b + 2] + amount * (target[b + 2] - source[b + 2])
      normArr[v + 2] = source[b + 3] + amount * (target[b + 3] - source[b + 3])
    }
    pos.needsUpdate = normal.needsUpdate = true
  }
}
