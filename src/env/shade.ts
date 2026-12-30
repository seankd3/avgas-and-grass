import * as T from 'three'
import { plotSize } from './stands'
import { STEM_STRIDE } from './plant'
import { sunlight } from './weather'

type Crown = { x: number; z: number; h: number; width: number }
type Visit = (tree: Crown) => void
const pixels = 128
const side = 8
const width = pixels * side
export const shadeSpan = plotSize * side
/** Metres a texel covers. */
const STEP = plotSize / pixels
/** Milliseconds of a frame to spend drawing shade: in passing, and on ground that has none yet. */
const calm = 1.5, bare = 6
/** The least part of the time to spend on it, so that shade keeps up with the eye when frames are few and long. */
const share = 0.1
const wrap = (n: number) => n & (side - 1)

/** An upright box on the ground: a building, or something the pilot has built. Turned by `yaw` about +Y if given. */
export type Block = { readonly x: number; readonly z: number; readonly w: number; readonly d: number; readonly h: number; readonly yaw?: number }
const blocks = new Map<string, readonly Block[]>()
let revision = 0
/** Have these boxes shade the ground along with the trees, in place of the last ones `from` the same source. */
export function castShade(from: string, boxes: readonly Block[]) {
  blocks.set(from, boxes)
  revision++
}

/** Loose stones by source, then by plot, then by the small square of ground they lie in. */
const piles = new Map<string, { x: number; z: number; plots: Map<number, Map<number, readonly Block[]>> }>()
const stale = new Set<number>()
const plotOf = (i: number, j: number) => i * 1024 + j
const patch = 16, patches = plotSize / patch
/**
 * Have loose stones shade the ground too. They must be all there are within
 * `known` metres of the eye, however small a part of a plot that is. Only plots
 * where they have changed are drawn again, and only every so far along the way.
 */
export function castStones(from: string, eye: { x: number; z: number }, stones: Iterable<Block>, known: number) {
  let pile = piles.get(from)
  if (pile && Math.hypot(eye.x - pile.x, eye.z - pile.z) < 48) return
  if (!pile) piles.set(from, (pile = { x: 0, z: 0, plots: new Map() }))
  pile.x = eye.x
  pile.z = eye.z
  const here = new Map<string, Block[]>()
  for (const stone of stones) {
    const key = `${Math.floor(stone.x / patch)} ${Math.floor(stone.z / patch)}`, list = here.get(key)
    if (list) list.push(stone)
    else here.set(key, [stone])
  }
  const u = Math.floor(eye.x / patch), v = Math.floor(eye.z / patch), n = Math.floor(known / patch)
  for (let i = u - n; i <= u + n; i++) for (let j = v - n; j <= v + n; j++) {
    if (Math.hypot(Math.abs(i - u) + 1, Math.abs(j - v) + 1) * patch > known) continue
    const a = Math.floor(i / patches), b = Math.floor(j / patches), key = plotOf(a, b), at = (i - a * patches) * patches + j - b * patches
    let plot = pile.plots.get(key)
    const now = here.get(`${i} ${j}`) ?? [], was = plot?.get(at) ?? []
    if (now.length === was.length && now.every((o, k) => o.x === was[k].x && o.z === was[k].z)) continue
    if (!plot) pile.plots.set(key, (plot = new Map()))
    plot.set(at, now)
    stale.add(key)
  }
  if (pile.plots.size > 200) for (const key of pile.plots.keys()) if (!stale.has(key)) pile.plots.delete(key)
}

// One rolling texture for authored and streamed trees. A plot owns the
// receiving ground, including shadows cast across the border by its neighbours.
export function shadeField(
  nearby: (x: number, z: number, radius: number, visit: Visit) => void,
  stems: (i: number, j: number) => Crown[] | Float32Array | undefined,
  clock = () => performance.now(),
) {
  // R follows the sun. G measures the fraction of sky left visible
  // through the overlapping crowns directly above the forest floor.
  const bytes = new Uint8Array(2 * width * width).fill(255)
  const texture = new T.DataTexture(bytes, width, width, T.RGFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  // A treeless starting plot never stamps a texel. Upload its clear sky too.
  texture.needsUpdate = true
  // Once the whole of it is on the graphics card, each new plot is sent by itself.
  let sent = false
  texture.onUpdate = () => { sent = true }
  // A plot is drawn here over several frames, and shown when it is finished.
  const tile = new Uint8Array(2 * pixels * pixels)
  const shadow = new T.Vector3()
  const bakedSun = new T.Vector3(NaN, NaN, NaN)
  const owners = new Map<number, number>()
  const slotHasShade = new Uint8Array(side * side)
  const offsets: { i: number; j: number; distance: number }[] = []
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) offsets.push({ i, j, distance: i * i + j * j })
  offsets.sort((a, b) => a.distance - b.distance)

  function* bake(i: number, j: number, around: (Crown[] | Float32Array)[]) {
    const left = i * plotSize,
      top = j * plotSize
    tile.fill(255)
    const scale = pixels / plotSize
    // Only this raster divides by elevation. Limit the reach of low-angle
    // stamps without lifting the light used by the terrain horizon.
    shadow.set(sunlight.x, Math.max(0.16, sunlight.y), sunlight.z).normalize()
    // Sweep the long axis of the projected tree. Marching only along X
    // collapses a north/south shadow to a single column at solar noon.
    const alongX = Math.abs(shadow.x) >= Math.abs(shadow.z)
    const du = -(alongX ? shadow.x : shadow.z) / shadow.y
    const dv = -(alongX ? shadow.z : shadow.x) / shadow.y
    const slope = du ? dv / du : 0
    const spread = Math.sqrt(1 + slope * slope)
    const uStride = alongX ? 1 : pixels, vStride = alongX ? pixels : 1
    let stamped = false
    function stamp(tree: Crown) {
      const h = tree.h * scale
      if (h <= 0) return
      const x = (tree.x - left) * scale - .5, z = (tree.z - top) * scale - .5
      const u = alongX ? x : z, v = alongX ? z : x
      const a = du * h, b = dv * h
      const radius = tree.width * scale * .53, fringe = radius + .5
      // Diffuse occlusion spreads past the drip line. Stamp this in
      // fixed XZ order, even when the projection swaps its sweep axis.
      // At a shared border both plots see the same neighbouring trees.
      const reach = radius * 1.6 + .5
      if (x > -reach && z > -reach && x < pixels + reach && z < pixels + reach) {
        const left = Math.max(0, Math.ceil(x - reach))
        const right = Math.min(pixels - 1, Math.floor(x + reach))
        const bottom = Math.min(pixels - 1, Math.floor(z + reach))
        const inv = 1 / (reach * reach)
        for (let j = Math.max(0, Math.ceil(z - reach)); j <= bottom; j++) {
          const row = 2 * j * pixels + 1
          const vz = 1 - (j - z) ** 2 * inv
          for (let i = left; i <= right; i++) {
            const cover = vz - (i - x) ** 2 * inv
            if (cover <= 0) continue
            const k = row + 2 * i
            tile[k] = Math.round(tile[k] * (1 - .69 * cover * cover))
            stamped = true
          }
        }
      }
      const start = Math.max(0, Math.ceil(u + Math.min(0, a) - fringe))
      const end = Math.min(pixels - 1, Math.floor(u + Math.max(0, a) + fringe))
      if (start > end || v + Math.max(0, b) < -fringe || v + Math.min(0, b) > pixels - 1 + fringe) return
      const invLength2 = 1 / Math.max(.00001, a * a + b * b)
      const halfSpan = fringe * spread
      for (let col = start; col <= end; col++) {
        const dx = col - u
        const center = v + dx * slope
        const lo = Math.max(0, Math.ceil(center - halfSpan))
        const hi = Math.min(pixels - 1, Math.floor(center + halfSpan))
        let index = 2 * (col * uStride + lo * vStride)
        for (let row = lo; row <= hi; row++, index += 2 * vStride) {
          // Project the texel centre onto the trunk. The crown tapers
          // towards the tip and leaves a round pool at the base even
          // with the sun overhead. Soften the outer half texel.
          const dz = row - v
          const t = Math.min(1, Math.max(0, (dx * a + dz * b) * invLength2))
          const r = radius * (1 - t * t) + .5
          const d2 = (dx - t * a) ** 2 + (dz - t * b) ** 2
          if (d2 >= r * r) continue
          const coverage = Math.min(1, (r * r - d2) / r)
          const shade = 255 - Math.round((190 - 135 * t) * coverage)
          if (shade < tile[index]) {
            tile[index] = shade
            stamped = true
          }
        }
      }
    }
    // A box shades a texel if the way to the sun passes through it below its roof. Work about the
    // box's own axes, where that is one interval of heights against each pair of walls.
    const perMetreX = -shadow.x / shadow.y, perMetreZ = -shadow.z / shadow.y
    function stampBlock({ x, z, w, d, h, yaw = 0 }: Block) {
      const c = Math.cos(yaw), s = Math.sin(yaw)
      const reach = Math.hypot(w, d) / 2 + 1.5 * STEP
      const x0 = Math.max(0, Math.floor((Math.min(x, x + perMetreX * h) - reach - left) * scale))
      const x1 = Math.min(pixels - 1, Math.ceil((Math.max(x, x + perMetreX * h) + reach - left) * scale))
      const z0 = Math.max(0, Math.floor((Math.min(z, z + perMetreZ * h) - reach - top) * scale))
      const z1 = Math.min(pixels - 1, Math.ceil((Math.max(z, z + perMetreZ * h) + reach - top) * scale))
      const du = c * perMetreX - s * perMetreZ, dv = s * perMetreX + c * perMetreZ
      for (let j = z0; j <= z1; j++)
        for (let i = x0; i <= x1; i++) {
          const dx = left + (i + 0.5) * STEP - x, dz = top + (j + 0.5) * STEP - z
          const u = c * dx - s * dz, v = s * dx + c * dz
          const k = 2 * (j * pixels + i)
          // Soften over a texel: how far past each wall the nearest way through is.
          let near = 0, far = h
          for (const [p, dp, half] of [[u, du, w / 2 + STEP / 2], [v, dv, d / 2 + STEP / 2]]) {
            if (Math.abs(dp) < 1e-6) {
              if (Math.abs(p) > half) far = -1
              continue
            }
            const a = (p - half) / dp, b = (p + half) / dp
            near = Math.max(near, Math.min(a, b))
            far = Math.min(far, Math.max(a, b))
          }
          const cover = Math.min(1, (far - near) * Math.max(Math.abs(du), Math.abs(dv), 1e-6) / STEP)
          if (cover > 0) {
            tile[k] = Math.min(tile[k], 255 - Math.round(217 * cover))
            stamped = true
          }
          // Under its roof the sky is gone; close to a wall, half of it.
          const out = Math.max(Math.abs(u) - w / 2, Math.abs(v) - d / 2)
          if (out < STEP) {
            tile[k + 1] = Math.min(tile[k + 1], out < 0 ? 38 : 38 + Math.round(180 * (out / STEP)))
            stamped = true
          }
        }
    }
    let done = 0
    const lists = [...blocks.values()]
    for (const pile of piles.values())
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) lists.push(...pile.plots.get(plotOf(a, b))?.values() ?? [])
    for (const list of lists)
      for (const block of list) {
        const far = Math.hypot(block.w, block.d) / 2 + block.h * Math.hypot(perMetreX, perMetreZ) + 2 * STEP
        if (block.x + far > left && block.x - far < left + plotSize && block.z + far > top && block.z - far < top + plotSize) stampBlock(block)
        if (++done % 32 === 0) yield
      }
    nearby(left + plotSize / 2, top + plotSize / 2, plotSize, stamp)
    const scratch: Crown = { x: 0, z: 0, h: 0, width: 0 }
    for (const trees of around) {
      if (trees instanceof Float32Array) {
        for (let k = 0; k < trees.length; k += STEM_STRIDE) {
          scratch.x = trees[k]
          scratch.z = trees[k + 2]
          scratch.h = trees[k + 3]
          scratch.width = trees[k + 4]
          stamp(scratch)
          if (++done % 32 === 0) yield
        }
      } else
        for (const tree of trees) {
          stamp(tree)
          if (++done % 32 === 0) yield
        }
    }
    return stamped
  }
  function show(slot: number, i: number, j: number, stamped: boolean) {
    if (!stamped && !slotHasShade[slot]) return
    slotHasShade[slot] = stamped ? 1 : 0
    const base = (wrap(j) * width + wrap(i)) * pixels
    for (let y = 0; y < pixels; y++) {
      const at = base + y * width
      bytes.set(tile.subarray(2 * y * pixels, 2 * (y + 1) * pixels), 2 * at)
      // three.js counts these in fours whatever the format.
      if (sent) texture.addUpdateRange(4 * at, 4 * pixels)
    }
    texture.needsUpdate = true
  }

  // Slots drawn since the eye last jumped to somewhere new.
  const drawn = new Set<number>()
  let lastU = Infinity,
    lastV = Infinity,
    baked = revision,
    cursor = 0,
    before = Infinity
  let job: Generator<void, boolean> | undefined
  function startOver() {
    cursor = 0
    job = undefined
  }
  return {
    texture,
    pending: () => offsets.length - cursor,
    update(p: T.Vector3) {
      const start = clock(), due = share * Math.min(250, start - before)
      before = start
      shadow.set(sunlight.x, Math.max(0.16, sunlight.y), sunlight.z).normalize()
      if (!(bakedSun.dot(shadow) >= 0.999)) {
        bakedSun.copy(shadow)
        owners.clear()
        startOver()
      }
      if (baked !== revision) {
        baked = revision
        owners.clear()
        startOver()
      }
      if (stale.size) {
        for (const [slot, owner] of owners) if (stale.has(owner)) owners.delete(slot)
        stale.clear()
        startOver()
      }
      const u = Math.floor(p.x / plotSize),
        v = Math.floor(p.z / plotSize)
      if (u !== lastU || v !== lastV) {
        if (!(Math.max(Math.abs(u - lastU), Math.abs(v - lastV)) <= 2)) drawn.clear()
        lastU = u
        lastV = v
        startOver()
      }
      for (; cursor < offsets.length; cursor++) {
        const i = u + offsets[cursor].i,
          j = v + offsets[cursor].j
        const slot = wrap(i) * side + wrap(j)
        if (owners.get(slot) === plotOf(i, j)) continue
        if (!job) {
          const around: (Crown[] | Float32Array)[] = []
          for (let a = i - 1; a <= i + 1; a++)
            for (let b = j - 1; b <= j + 1; b++) {
              const trees = stems(a, b)
              if (!trees) return
              around.push(trees)
            }
          job = bake(i, j, around)
        }
        const budget = Math.max(due, drawn.has(slot) ? calm : bare)
        let step = job.next()
        while (!step.done && clock() - start < budget) step = job.next()
        if (!step.done) return
        job = undefined
        show(slot, i, j, step.value)
        owners.set(slot, plotOf(i, j))
        drawn.add(slot)
        // On to the next with what is left of a long frame, or of a plot with little on it.
        if (clock() - start >= Math.max(due, calm)) {
          cursor++
          return
        }
      }
    },
  }
}
