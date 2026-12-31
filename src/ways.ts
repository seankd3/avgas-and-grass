export const roadHalf = 2.6
/**
 * Draw roads into a map of the nearest way: which side and how far, then how
 * wide its bed is. `side` nodes a way, `cell` metres apart, from `left`, `top`.
 * tools/alaska/ways.py writes the same. Each road is a list of x, z, x, z.
 */
export function pave(ways: Uint8Array, side: number, cell: number, left: number, top: number, roads: readonly (readonly number[])[]) {
  const reach = 62, span = (side - 1) * cell
  for (const road of roads) {
    const near = new Map<number, number>()
    for (let i = 2; i < road.length; i += 2) {
      const ax = road[i - 2] - left, az = road[i - 1] - top, bx = road[i] - left, bz = road[i + 1] - top
      if (Math.max(ax, bx) < -reach || Math.max(az, bz) < -reach || Math.min(ax, bx) > span + reach || Math.min(az, bz) > span + reach) continue
      const dx = bx - ax, dz = bz - az, run = dx * dx + dz * dz
      for (let r = Math.max(0, Math.ceil((Math.min(az, bz) - reach) / cell)); r < side && r * cell <= Math.max(az, bz) + reach; r++)
        for (let c = Math.max(0, Math.ceil((Math.min(ax, bx) - reach) / cell)); c < side && c * cell <= Math.max(ax, bx) + reach; c++) {
          const x = c * cell - ax, z = r * cell - az, t = Math.max(0, Math.min(1, (x * dx + z * dz) / run))
          const d = Math.hypot(x - t * dx, z - t * dz), k = r * side + c
          if (d < reach && d < Math.abs(near.get(k) ?? Infinity)) near.set(k, (z * dx - x * dz < 0 ? -1 : 1) * Math.max(d, 1e-6))
        }
    }
    for (const [k, d] of near) {
      if (ways[k] !== 255 && Math.abs(ways[k] - 128) / 2 < Math.abs(d)) continue
      ways[k] = Math.max(1, Math.min(254, Math.round(128 + 2 * d)))
      ways[side * side + k] = Math.round(roadHalf * 50)
    }
  }
}
