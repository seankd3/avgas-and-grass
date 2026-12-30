import * as T from 'three'
import { offsetAllocator } from './offsetAllocator'
import { drawParts, emptyBox, fitBox, type Part, type Reach } from './parts'

/** `short` keeps numbers from -1 to 1 in half the room. */
export type AttrSpec = readonly [name: string, itemSize: number, short?: boolean]

export type FixedTileHandle = Part & {
  slot: number
  localIndices: T.TypedArray
}

function attribute(itemSize: number, array: T.TypedArray, old?: T.BufferAttribute, short = false) {
  if (old) array.set(old.array)
  const attr = new T.BufferAttribute(array, itemSize, short)
  // The first upload sends everything, so ranges only matter after it.
  let uploaded = false
  attr.onUpload(() => { uploaded = true })
  function touch(at: number, count: number) {
    if (!uploaded || !count) return
    attr.addUpdateRange(at * itemSize, count * itemSize)
    attr.needsUpdate = true
  }
  return {
    attr,
    touch,
    write(source: ArrayLike<number>, at: number) {
      attr.array.set(source, at * itemSize)
      touch(at, source.length / itemSize)
    },
  }
}
type Stream = ReturnType<typeof attribute>
type Slab = { geometry: T.BufferGeometry; streams: Record<string, Stream>; index?: Stream }

/** Buffers on the graphics card that receive only the stretches that changed. */
function slab(attrs: readonly AttrSpec[], vertices: number, indices: number, previous?: Slab) {
  const geometry = new T.BufferGeometry()
  const streams: Record<string, Stream> = {}
  for (const [name, itemSize, short] of attrs) {
    streams[name] = attribute(itemSize, new (short ? Int16Array : Float32Array)(vertices * itemSize), previous?.streams[name].attr, short)
    geometry.setAttribute(name, streams[name].attr)
  }
  const index = indices ? attribute(1, new Uint32Array(indices), previous?.index?.attr) : undefined
  if (index) geometry.setIndex(index.attr)
  // Nothing is drawn until a camera has chosen its parts.
  geometry.setDrawRange(0, 0)
  // Without this three.js measures every vertex, only to sort one draw.
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), Infinity)
  previous?.geometry.dispose()
  return {
    geometry, streams, index, vertices, indices,
    writeIndex(source: ArrayLike<number>, at: number, base: number) {
      const { array } = index!.attr
      for (let k = 0; k < source.length; k++) array[at + k] = source[k] + base
      index!.touch(at, source.length)
    },
  }
}

// Fixed-size slot pool for identical-topology world-space tiles (e.g. terrain).
// A tile uploads its own slot once. Showing, hiding and culling it only
// changes which slots are drawn.
export function fixedTilePool(
  material: T.Material,
  slotVerts: number,
  slotIndices: number,
  attrs: readonly AttrSpec[],
  initialCapacity: number,
  reach: Reach,
) {
  let capacity = initialCapacity
  let data = slab(attrs, capacity * slotVerts, capacity * slotIndices)
  const slots: (FixedTileHandle | undefined)[] = []
  const freeSlots: number[] = []
  let residentCount = 0
  const sphere = new T.Sphere(), low = new T.Vector3(), high = new T.Vector3()
  const mesh = new T.Mesh(data.geometry, material)
  data.geometry.boundingSphere = sphere
  mesh.matrixAutoUpdate = false
  mesh.matrixWorldAutoUpdate = false
  mesh.visible = false
  drawParts(mesh, slots, reach, true)

  function add(arrays: Record<string, Float32Array>, localIndices: T.TypedArray, visible = true): FixedTileHandle {
    const slot = freeSlots.pop() ?? slots.length
    if (slot >= capacity) {
      capacity *= 2
      data = slab(attrs, capacity * slotVerts, capacity * slotIndices, data)
      data.geometry.boundingSphere = sphere
      mesh.geometry = data.geometry
    }
    for (const [name] of attrs) data.streams[name].write(arrays[name], slot * slotVerts)
    data.writeIndex(localIndices, slot * slotIndices, slot * slotVerts)
    const handle: FixedTileHandle = {
      slot, localIndices, visible, box: emptyBox(), start: slot * slotIndices, count: slotIndices, first: 0,
    }
    fitBox(handle.box, arrays.position)
    slots[slot] = handle
    residentCount++
    return handle
  }

  function setVisible(handle: FixedTileHandle, visible: boolean) {
    handle.visible = visible
  }

  function remove(handle: FixedTileHandle) {
    handle.visible = false
    slots[handle.slot] = undefined
    freeSlots.push(handle.slot)
    residentCount--
  }

  /** Settle the bounds after tiles were added, moved, shown or hidden. */
  function flush() {
    low.setScalar(Infinity)
    high.setScalar(-Infinity)
    mesh.visible = false
    for (const tile of slots) {
      if (!tile?.visible) continue
      const { x0, y0, z0, x1, y1, z1 } = tile.box
      low.set(Math.min(low.x, x0), Math.min(low.y, y0), Math.min(low.z, z0))
      high.set(Math.max(high.x, x1), Math.max(high.y, y1), Math.max(high.z, z1))
      mesh.visible = true
    }
    if (!mesh.visible) return
    sphere.center.addVectors(low, high).multiplyScalar(0.5)
    sphere.radius = high.distanceTo(sphere.center) + Math.hypot(reach.out, Math.max(reach.up, reach.down), reach.out)
  }

  function dispose() {
    mesh.removeFromParent()
    data.geometry.dispose()
    freeSlots.length = slots.length = 0
    residentCount = 0
  }

  function readAttr(handle: FixedTileHandle, name: string) {
    const { itemSize, array } = data.streams[name].attr
    const offset = handle.slot * slotVerts * itemSize
    return (array as Float32Array).subarray(offset, offset + slotVerts * itemSize)
  }

  function writeAttr(handle: FixedTileHandle, name: string, src: Float32Array) {
    data.streams[name].write(src, handle.slot * slotVerts)
    if (name === 'position') fitBox(handle.box, src)
  }

  return {
    mesh,
    slots: slots as readonly (FixedTileHandle | undefined)[],
    get resident() {
      return residentCount
    },
    add,
    setVisible,
    remove,
    readAttr,
    writeAttr,
    flush,
    dispose,
  }
}

export type MergedChunk = Part & {
  arrays: Record<string, Float32Array>
  vertCount: number
  vOffset: number
  index?: ArrayLike<number>
}

// Merged pool for variable-sized static world-space chunks (brush, water,
// treeline). Each chunk uploads once, into the tightest free stretch. Only a
// pool that has truly run out of room sends everything again. That takes a tenth
// of a second and more, so start a pool at the size the densest land needs.
export function mergedGeometryPool(
  attrs: readonly AttrSpec[],
  indexed: boolean,
  initialVerts: number,
  initialIndices = 0,
  reach: Reach = { up: 0, down: 0, out: 0 },
) {
  let data = slab(attrs, Math.max(16, initialVerts), indexed ? Math.max(16, initialIndices) : 0)
  let vertices = offsetAllocator(data.vertices), indices = offsetAllocator(data.indices)
  const chunks = new Set<MergedChunk>()
  let pending: MergedChunk[] = []
  let shown = 0
  let sent = false
  const objects = new WeakSet<T.Object3D>()

  /** `splitAt` indices come first and draw before any chunk's remainder, keeping gravel under water. */
  function add(arrays: Record<string, Float32Array>, index?: ArrayLike<number>, visible = true, splitAt = 0): MergedChunk {
    const vertCount = arrays[attrs[0][0]].length / attrs[0][1]
    const chunk: MergedChunk = {
      arrays, vertCount, vOffset: -1, index, visible, box: emptyBox(), start: -1, count: indexed ? index!.length : vertCount, first: splitAt,
    }
    chunks.add(chunk)
    if (vertCount) pending.push(chunk)
    if (visible && chunk.count) shown++
    return chunk
  }

  function setVisible(chunk: MergedChunk, visible: boolean) {
    if (chunk.visible === visible) return
    chunk.visible = visible
    if (chunk.count && chunks.has(chunk)) shown += visible ? 1 : -1
  }

  function remove(chunk: MergedChunk) {
    if (!chunks.delete(chunk)) return
    if (chunk.visible && chunk.count) shown--
    if (chunk.vOffset < 0) return
    vertices.give(chunk.vOffset, chunk.vertCount)
    if (indexed && chunk.count) indices.give(chunk.start, chunk.count)
    chunk.vOffset = chunk.start = -1
  }

  function write(chunk: MergedChunk) {
    for (const [name] of attrs) data.streams[name].write(chunk.arrays[name], chunk.vOffset)
    fitBox(chunk.box, chunk.arrays.position)
  }

  function place(chunk: MergedChunk) {
    const v = vertices.take(chunk.vertCount)
    if (v < 0) return false
    const i = !indexed ? v : chunk.count ? indices.take(chunk.count) : 0
    if (i < 0) {
      vertices.give(v, chunk.vertCount)
      return false
    }
    chunk.vOffset = v
    chunk.start = i
    write(chunk)
    if (indexed) data.writeIndex(chunk.index!, i, v)
    return true
  }

  /** Out of room: pack everything again, with at least a quarter to spare. */
  function repack() {
    let v = 0, i = 0
    for (const chunk of chunks) {
      v += chunk.vertCount
      if (indexed) i += chunk.count
    }
    let vCap = data.vertices, iCap = data.indices
    while (v > vCap * 0.75) vCap *= 2
    while (i > iCap * 0.75) iCap *= 2
    if (vCap > data.vertices || iCap > data.indices) {
      data.geometry.dispose()
      data = slab(attrs, vCap, iCap)
    }
    vertices = offsetAllocator(vCap)
    indices = offsetAllocator(iCap)
    for (const chunk of chunks) if (chunk.vertCount) place(chunk)
  }

  function flush(object: T.Mesh | T.Points) {
    if (!objects.has(object)) {
      objects.add(object)
      drawParts(object, chunks, reach)
      const { onAfterRender } = object
      object.onAfterRender = (...args) => {
        sent = true
        onAfterRender.apply(object, args)
      }
    }
    for (const chunk of pending)
      if (chunks.has(chunk) && !place(chunk)) {
        repack()
        break
      }
    pending.length = 0
    object.geometry = data.geometry
    // The first draw sends the whole empty buffer. Let that happen while the game loads, not on
    // the first flight that brings a chunk near.
    object.visible = shown > 0 || !sent
  }

  /** The chunk's arrays were changed in place. */
  function update(chunk: MergedChunk) {
    if (chunks.has(chunk) && chunk.vOffset >= 0) write(chunk)
  }

  function dispose(object: T.Mesh | T.Points) {
    chunks.clear()
    pending = []
    shown = 0
    object.removeFromParent()
    data.geometry.dispose()
  }

  return {
    get geometry() {
      return data.geometry
    },
    chunks: chunks as ReadonlySet<MergedChunk>,
    add,
    setVisible,
    update,
    remove,
    flush,
    dispose,
  }
}
