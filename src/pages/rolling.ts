/** A rectangle of texels in world numbering, `x1` and `z1` not included. */
export interface Rect { x0: number; z0: number; x1: number; z1: number }

/** Texels to work out and where they go in the texture. Never crosses its edge. */
export interface Patch extends Rect { level: number; u: number; v: number }

const area = (r: Rect) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.z1 - r.z0)
const wrap = (n: number, side: number) => ((n % side) + side) % side

interface Level { cell: number; x: number; z: number; placed: boolean; pending: Rect[] }

/**
 * Square maps centred on the player, each level coarser than the last. World
 * texel (i, j) of a level always lies at (i mod side, j mod side) in its
 * texture, so moving on only means filling the strips that came into view.
 * This is the arithmetic alone. The caller fills the texels.
 */
export class RollingMaps {
  readonly levels: Level[]
  constructor(readonly side: number, cells: number[], readonly snap = 16) {
    if (side % snap) throw Error('The snap must divide the side')
    this.levels = cells.map(cell => ({ cell, x: 0, z: 0, placed: false, pending: [] }))
  }

  move(x: number, z: number) {
    const { side, snap } = this
    for (const l of this.levels) {
      const left = Math.round((x / l.cell - side / 2) / snap) * snap
      const top = Math.round((z / l.cell - side / 2) / snap) * snap
      if (l.placed && left === l.x && top === l.z) continue
      const dx = left - l.x, dz = top - l.z
      const now: Rect = { x0: left, z0: top, x1: left + side, z1: top + side }
      if (!l.placed || Math.abs(dx) >= side || Math.abs(dz) >= side) l.pending = [now]
      else {
        // Forget strips that went out of view before they were filled.
        l.pending = l.pending.map(r => ({
          x0: Math.max(r.x0, now.x0), z0: Math.max(r.z0, now.z0), x1: Math.min(r.x1, now.x1), z1: Math.min(r.z1, now.z1),
        })).filter(r => r.x1 > r.x0 && r.z1 > r.z0)
        if (dz) l.pending.push(dz > 0 ? { ...now, z0: now.z1 - dz } : { ...now, z1: now.z0 - dz })
        // The corner already belongs to the strip above.
        const z0 = now.z0 + Math.max(0, -dz), z1 = now.z1 - Math.max(0, dz)
        if (dx) l.pending.push(dx > 0 ? { x0: now.x1 - dx, x1: now.x1, z0, z1 } : { x0: now.x0, x1: now.x0 - dx, z0, z1 })
        // A long stall must not grow the list for ever.
        if (l.pending.length > 32) l.pending = [l.pending.reduce((a, b) => ({
          x0: Math.min(a.x0, b.x0), z0: Math.min(a.z0, b.z0), x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1),
        }))]
      }
      l.x = left
      l.z = top
      l.placed = true
    }
  }

  /** Ask for part of the map again, in metres, when a finer page has arrived under it. */
  refresh(minX: number, minZ: number, maxX: number, maxZ: number) {
    for (const l of this.levels) {
      if (!l.placed) continue
      const r = {
        x0: Math.max(l.x, Math.floor(minX / l.cell)), z0: Math.max(l.z, Math.floor(minZ / l.cell)),
        x1: Math.min(l.x + this.side, Math.ceil(maxX / l.cell) + 1), z1: Math.min(l.z + this.side, Math.ceil(maxZ / l.cell) + 1),
      }
      if (r.x1 > r.x0 && r.z1 > r.z0) l.pending.push(r)
    }
  }

  /** Take up to `texels` of work, coarsest level first, and count it as filled. */
  take(texels: number, fill: (patch: Patch) => void) {
    const { side } = this
    for (let level = this.levels.length - 1; level >= 0; level--) {
      const { pending } = this.levels[level]
      while (pending.length) {
        const r = pending[0], u = wrap(r.x0, side), v = wrap(r.z0, side)
        // Stop at the edge of the texture, and at a whole number of rows.
        const cols = Math.min(r.x1 - r.x0, side - u, texels)
        const rows = Math.min(r.z1 - r.z0, side - v, Math.floor(texels / cols))
        if (!(cols > 0 && rows > 0)) return
        const patch = { level, u, v, x0: r.x0, z0: r.z0, x1: r.x0 + cols, z1: r.z0 + rows }
        pending.shift()
        if (patch.z1 < r.z1) pending.unshift({ ...r, z0: patch.z1 })
        if (patch.x1 < r.x1) pending.unshift({ ...r, x0: patch.x1, z1: patch.z1 })
        texels -= cols * rows
        fill(patch)
      }
    }
  }
  get waiting() {
    return this.levels.reduce((n, l) => n + l.pending.reduce((sum, r) => sum + area(r), 0), 0)
  }

  /**
   * The part of a level that is safe to read, in metres between the centres
   * of its outer texels. Outside it, and while it is undefined, read the next
   * level.
   */
  valid(level: number) {
    const l = this.levels[level]
    if (!l.placed) return
    const box = { x0: l.x, z0: l.z, x1: l.x + this.side, z1: l.z + this.side }
    for (const r of l.pending) {
      if (r.x0 >= box.x1 || r.x1 <= box.x0 || r.z0 >= box.z1 || r.z1 <= box.z0) continue
      // Give up whichever side costs least.
      const cuts: Rect[] = [{ ...box, x0: r.x1 }, { ...box, x1: r.x0 }, { ...box, z0: r.z1 }, { ...box, z1: r.z0 }]
      Object.assign(box, cuts.reduce((a, b) => (area(b) > area(a) ? b : a)))
    }
    if (box.x1 - box.x0 < 2 || box.z1 - box.z0 < 2) return
    return { minX: box.x0 * l.cell, minZ: box.z0 * l.cell, maxX: (box.x1 - 1) * l.cell, maxZ: (box.z1 - 1) * l.cell }
  }

  /**
   * Texture coordinate of a local point p is p / (cell * side) + this. Worked
   * out in doubles, so a shader keeps its precision at the edge of the map.
   */
  offset(level: number, originX: number, originZ: number) {
    const { side } = this, { cell } = this.levels[level]
    return { u: wrap(originX / cell + 0.5, side) / side, v: wrap(originZ / cell + 0.5, side) / side }
  }
}
