import * as T from 'three'

export type AttrSpec = readonly [name: string, itemSize: number]

export type FixedTileHandle = {
  slot: number
  bounds: T.Box3
  activePos: number
  localIndices: T.TypedArray
  visible: boolean
}

// Fixed-size slot pool for identical-topology world-space tiles (e.g. terrain).
// Vertex attributes upload only the newly filled slot; visibility toggles do
// O(1) swap-remove in the active index buffer with zero per-frame work when idle.
export function fixedTilePool(
  material: T.Material,
  slotVerts: number,
  slotIndices: number,
  attrs: readonly AttrSpec[],
  initialCapacity = 64,
  maxLift = 0,
) {
  const boundingSphere = new T.Sphere()
  const activeBounds = new T.Box3()
  let boundsDirty = false
  let capacity = initialCapacity
  let arrays: Record<string, Float32Array> = {}
  let indexArray = new Uint32Array(capacity * slotIndices)
  let attrObjs: Record<string, T.BufferAttribute> = {}
  let attrUploaded: Record<string, boolean> = {}
  let indexAttr: T.BufferAttribute
  let indexUploaded = false
  let geometry: T.BufferGeometry

  function buildGeometry(fresh: boolean) {
    const g = new T.BufferGeometry()
    attrObjs = {}
    attrUploaded = {}
    indexUploaded = false
    for (const [name, itemSize] of attrs) {
      const a = new T.BufferAttribute(arrays[name], itemSize)
      attrUploaded[name] = false
      a.onUpload(() => {
        attrUploaded[name] = true
      })
      attrObjs[name] = a
      g.setAttribute(name, a)
    }
    indexAttr = new T.BufferAttribute(indexArray, 1)
    indexAttr.onUpload(() => {
      indexUploaded = true
    })
    g.setIndex(indexAttr)
    g.setDrawRange(0, activeCount * slotIndices)
    g.boundingSphere = boundingSphere
    if (!fresh && geometry) geometry.dispose()
    geometry = g
  }

  for (const [name, itemSize] of attrs) {
    arrays[name] = new Float32Array(capacity * slotVerts * itemSize)
  }
  let activeCount = 0
  let residentCount = 0
  let nextSlot = 0
  const freeSlots: number[] = []
  const activeHandles: (FixedTileHandle | null)[] = new Array(capacity).fill(null)

  buildGeometry(true)
  const mesh = new T.Mesh(geometry!, material)
  mesh.matrixAutoUpdate = false
  mesh.matrixWorldAutoUpdate = false
  mesh.visible = false

  let dirtyMin = Infinity
  let dirtyMax = -1

  function markIndexDirty(pos: number) {
    if (pos < dirtyMin) dirtyMin = pos
    if (pos > dirtyMax) dirtyMax = pos
  }

  function grow() {
    const nextCap = capacity * 2
    for (const [name, itemSize] of attrs) {
      const next = new Float32Array(nextCap * slotVerts * itemSize)
      next.set(arrays[name])
      arrays[name] = next
    }
    const nextIdx = new Uint32Array(nextCap * slotIndices)
    nextIdx.set(indexArray)
    indexArray = nextIdx
    activeHandles.length = nextCap
    activeHandles.fill(null, capacity)
    capacity = nextCap
    buildGeometry(false)
    mesh.geometry = geometry
  }

  function add(
    data: Record<string, Float32Array>,
    localIndices: T.TypedArray,
    visible = true,
  ): FixedTileHandle {
    let slot: number
    if (freeSlots.length) {
      slot = freeSlots.pop()!
    } else {
      if (nextSlot >= capacity) grow()
      slot = nextSlot++
    }
    residentCount++
    for (const [name, itemSize] of attrs) {
      const dst = arrays[name]
      const offset = slot * slotVerts * itemSize
      dst.set(data[name], offset)
      if (attrUploaded[name]) {
        const a = attrObjs[name]
        a.addUpdateRange(offset, slotVerts * itemSize)
        a.needsUpdate = true
      }
    }
    const bounds = new T.Box3().setFromArray(data.position)
    const handle: FixedTileHandle = { slot, bounds, activePos: -1, localIndices, visible: false }
    if (visible) setVisible(handle, true)
    return handle
  }

  function setVisible(handle: FixedTileHandle, visible: boolean) {
    if (handle.visible === visible) return
    handle.visible = visible
    boundsDirty = true
    if (visible) {
      const pos = activeCount++
      activeHandles[pos] = handle
      handle.activePos = pos
      const base = handle.slot * slotVerts
      const dst = pos * slotIndices
      const src = handle.localIndices
      for (let k = 0; k < slotIndices; k++) indexArray[dst + k] = src[k] + base
      markIndexDirty(pos)
    } else {
      const pos = handle.activePos
      const last = --activeCount
      if (pos !== last) {
        const moved = activeHandles[last]!
        activeHandles[pos] = moved
        moved.activePos = pos
        indexArray.copyWithin(pos * slotIndices, last * slotIndices, (last + 1) * slotIndices)
        markIndexDirty(pos)
      }
      activeHandles[last] = null
      handle.activePos = -1
      if (dirtyMin === Infinity) {
        dirtyMin = activeCount
        dirtyMax = activeCount - 1
      }
    }
  }

  function remove(handle: FixedTileHandle) {
    if (handle.visible) setVisible(handle, false)
    freeSlots.push(handle.slot)
    residentCount--
  }

  function flush() {
    // Bound only the submitted slots. Cached parent tiles and empty capacity
    // must not keep an entire valley in the camera and reflection frusta.
    if (boundsDirty) {
      activeBounds.makeEmpty()
      for (let i = 0; i < activeCount; i++) activeBounds.union(activeHandles[i]!.bounds)
      activeBounds.max.y += maxLift
      activeBounds.getBoundingSphere(boundingSphere)
      boundsDirty = false
    }
    if (dirtyMin === Infinity) {
      geometry.setDrawRange(0, activeCount * slotIndices)
      mesh.visible = activeCount > 0
      return
    }
    geometry.setDrawRange(0, activeCount * slotIndices)
    mesh.visible = activeCount > 0
    if (indexUploaded) {
      const endPos = Math.min(dirtyMax, activeCount - 1)
      if (dirtyMin <= endPos) {
        indexAttr.addUpdateRange(dirtyMin * slotIndices, (endPos - dirtyMin + 1) * slotIndices)
        indexAttr.needsUpdate = true
      }
    }
    dirtyMin = Infinity
    dirtyMax = -1
  }

  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    freeSlots.length = 0
    activeHandles.fill(null)
    activeCount = 0
    residentCount = 0
    nextSlot = 0
  }

  function readAttr(handle: FixedTileHandle, name: string) {
    const itemSize = attrObjs[name].itemSize
    const offset = handle.slot * slotVerts * itemSize
    return arrays[name].subarray(offset, offset + slotVerts * itemSize)
  }

  function writeAttr(handle: FixedTileHandle, name: string, src: Float32Array) {
    const itemSize = attrObjs[name].itemSize
    const offset = handle.slot * slotVerts * itemSize
    arrays[name].set(src, offset)
    if (name === 'position') {
      handle.bounds.setFromArray(src)
      if (handle.visible) boundsDirty = true
    }
    if (attrUploaded[name]) {
      const a = attrObjs[name]
      a.addUpdateRange(offset, slotVerts * itemSize)
      a.needsUpdate = true
    }
  }

  return {
    mesh,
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

export type MergedChunk = {
  arrays: Record<string, Float32Array>
  vertCount: number
  vOffset: number
  index?: ArrayLike<number>
  // Optional split index: indices [0..splitAt) emit across all visible chunks
  // before [splitAt..length), preserving gravel-before-water draw ordering.
  splitAt?: number
  visible: boolean
}

// Persistent-slab merged pool for variable-sized static world-space chunks
// (brush, water, treeline).
// - Indexed pools keep chunk vertices resident in a vertex slab and upload
//   each chunk ONCE on add(); visibility toggles only rebuild the active index
//   buffer (1 tiny upload, zero vertex copies or vertex bufferSubData calls).
// - Non-indexed pools append directly on add() and compact only on remove().
export function mergedGeometryPool(
  attrs: readonly AttrSpec[],
  indexed: boolean,
  initialVerts: number,
  initialIndices = 0,
) {
  let vCap = Math.max(16, initialVerts)
  let iCap = indexed ? Math.max(16, initialIndices) : 0
  let arrays: Record<string, Float32Array> = {}
  let indexArray = indexed ? new Uint32Array(iCap) : null
  let attrObjs: Record<string, T.BufferAttribute> = {}
  let attrUploaded: Record<string, boolean> = {}
  let indexAttr: T.BufferAttribute | null = null
  let indexUploaded = false
  let geometry: T.BufferGeometry

  function allocate(fresh: boolean, preserveVerts = 0) {
    const g = new T.BufferGeometry()
    const nextArrays: Record<string, Float32Array> = {}
    attrObjs = {}
    attrUploaded = {}
    indexUploaded = false
    for (let i = 0; i < attrs.length; i++) {
      const [name, itemSize] = attrs[i]
      const buf = new Float32Array(vCap * itemSize)
      if (preserveVerts > 0 && arrays[name]) {
        buf.set(arrays[name].subarray(0, preserveVerts * itemSize))
      }
      nextArrays[name] = buf
      const a = new T.BufferAttribute(buf, itemSize)
      attrUploaded[name] = false
      a.onUpload(() => {
        attrUploaded[name] = true
      })
      attrObjs[name] = a
      g.setAttribute(name, a)
    }
    arrays = nextArrays
    if (indexed) {
      indexArray = new Uint32Array(iCap)
      indexAttr = new T.BufferAttribute(indexArray, 1)
      indexAttr.onUpload(() => {
        indexUploaded = true
      })
      g.setIndex(indexAttr)
    }
    g.setDrawRange(0, 0)
    if (!fresh && geometry) geometry.dispose()
    geometry = g
  }

  allocate(true)
  const chunks = new Set<MergedChunk>()
  let vUsed = 0
  let vLive = 0
  let indexDirty = false
  let needsCompact = false
  let pendingAdd: MergedChunk[] = []
  let drawCount = 0

  function add(
    data: Record<string, Float32Array>,
    index?: ArrayLike<number>,
    visible = true,
    splitAt?: number,
  ): MergedChunk {
    const first = attrs[0]
    const vertCount = data[first[0]].length / first[1]
    const chunk: MergedChunk = { arrays: data, vertCount, vOffset: -1, index, splitAt, visible }
    chunks.add(chunk)
    if (vertCount > 0) {
      vLive += vertCount
      pendingAdd.push(chunk)
      if (visible) indexDirty = true
    }
    return chunk
  }

  function setVisible(chunk: MergedChunk, visible: boolean) {
    if (chunk.visible === visible) return
    chunk.visible = visible
    if (chunk.vertCount > 0) {
      if (indexed) indexDirty = true
      else needsCompact = true
    }
  }

  function remove(chunk: MergedChunk) {
    if (!chunks.delete(chunk)) return
    if (chunk.vertCount > 0) {
      vLive -= chunk.vertCount
      if (indexed) {
        if (chunk.visible) indexDirty = true
        // Reclaim dead vertex slab space only when fragmentation gets high.
        if (vUsed > initialVerts && vLive * 2 < vUsed) needsCompact = true
      } else {
        needsCompact = true
      }
    }
  }

  function flush(object: T.Mesh | T.Points) {
    if (!pendingAdd.length && !indexDirty && !needsCompact) return

    let recreated = false

    // Compute whether pending additions fit in the tail without compacting/growing.
    let addVerts = 0
    for (let k = 0; k < pendingAdd.length; k++) {
      const c = pendingAdd[k]
      if (chunks.has(c) && c.vOffset < 0) addVerts += c.vertCount
    }

    if (needsCompact || vUsed + addVerts > vCap) {
      // Compact all live chunks (indexed: all resident chunks; non-indexed: all visible chunks).
      let needed = 0
      for (const c of chunks) {
        if (c.vertCount === 0) continue
        if (!indexed && !c.visible) continue
        needed += c.vertCount
      }
      if (needed > vCap) {
        while (vCap < needed) vCap *= 2
        allocate(false, 0)
        object.geometry = geometry
        recreated = true
      }
      let vOff = 0
      for (const c of chunks) {
        if (c.vertCount === 0 || (!indexed && !c.visible)) {
          c.vOffset = -1
          continue
        }
        c.vOffset = vOff
        for (const [name, itemSize] of attrs) {
          arrays[name].set(c.arrays[name], vOff * itemSize)
        }
        vOff += c.vertCount
      }
      vUsed = vOff
      pendingAdd.length = 0
      needsCompact = false
      if (indexed) indexDirty = true
      if (!recreated && vUsed > 0) {
        for (const [name, itemSize] of attrs) {
          if (!attrUploaded[name]) continue
          const a = attrObjs[name]
          a.clearUpdateRanges()
          a.addUpdateRange(0, vUsed * itemSize)
          a.needsUpdate = true
        }
      }
    } else if (pendingAdd.length) {
      const startVert = vUsed
      for (let k = 0; k < pendingAdd.length; k++) {
        const c = pendingAdd[k]
        if (!chunks.has(c) || c.vOffset >= 0 || c.vertCount === 0) continue
        if (!indexed && !c.visible) continue
        c.vOffset = vUsed
        for (const [name, itemSize] of attrs) {
          arrays[name].set(c.arrays[name], vUsed * itemSize)
        }
        vUsed += c.vertCount
      }
      pendingAdd.length = 0
      const added = vUsed - startVert
      if (added > 0) {
        for (const [name, itemSize] of attrs) {
          if (!attrUploaded[name]) continue
          const a = attrObjs[name]
          a.addUpdateRange(startVert * itemSize, added * itemSize)
          a.needsUpdate = true
        }
      }
    }

    if (!indexed) {
      indexDirty = false
      drawCount = vUsed
      geometry.setDrawRange(0, drawCount)
      object.visible = drawCount > 0
      return
    }

    if (!indexDirty && !recreated) return
    indexDirty = false

    let iTotal = 0
    let hasSplit = false
    for (const c of chunks) {
      if (!c.visible || c.vertCount === 0 || c.vOffset < 0 || !c.index) continue
      iTotal += c.index.length
      if (c.splitAt !== undefined && c.splitAt > 0) hasSplit = true
    }
    if (iTotal === 0) {
      drawCount = 0
      geometry.setDrawRange(0, 0)
      object.visible = false
      return
    }
    if (iTotal > iCap) {
      while (iCap < iTotal) iCap *= 2
      indexArray = new Uint32Array(iCap)
      indexAttr = new T.BufferAttribute(indexArray, 1)
      indexUploaded = false
      indexAttr.onUpload(() => {
        indexUploaded = true
      })
      geometry.setIndex(indexAttr)
    }

    let iOff = 0
    if (hasSplit) {
      for (const c of chunks) {
        if (!c.visible || c.vertCount === 0 || c.vOffset < 0 || !c.index) continue
        const base = c.vOffset
        const end = c.splitAt ?? 0
        const idx = c.index
        for (let k = 0; k < end; k++) indexArray![iOff++] = idx[k] + base
      }
      for (const c of chunks) {
        if (!c.visible || c.vertCount === 0 || c.vOffset < 0 || !c.index) continue
        const base = c.vOffset
        const start = c.splitAt ?? 0
        const idx = c.index
        for (let k = start, len = idx.length; k < len; k++) indexArray![iOff++] = idx[k] + base
      }
    } else {
      for (const c of chunks) {
        if (!c.visible || c.vertCount === 0 || c.vOffset < 0 || !c.index) continue
        const base = c.vOffset
        const idx = c.index
        for (let k = 0, len = idx.length; k < len; k++) indexArray![iOff++] = idx[k] + base
      }
    }

    drawCount = iTotal
    geometry.setDrawRange(0, iTotal)
    if (indexUploaded && indexAttr) {
      indexAttr.clearUpdateRanges()
      indexAttr.addUpdateRange(0, iTotal)
      indexAttr.needsUpdate = true
    }
    object.visible = true
  }

  function update(chunk: MergedChunk) {
    if (!chunks.has(chunk) || chunk.vOffset < 0 || chunk.vertCount === 0) return
    for (const [name, itemSize] of attrs) {
      const offset = chunk.vOffset * itemSize
      arrays[name].set(chunk.arrays[name], offset)
      if (attrUploaded[name]) {
        const a = attrObjs[name]
        a.addUpdateRange(offset, chunk.vertCount * itemSize)
        a.needsUpdate = true
      }
    }
  }

  function dispose(object: T.Mesh | T.Points) {
    chunks.clear()
    pendingAdd.length = 0
    vUsed = 0
    vLive = 0
    indexDirty = false
    needsCompact = false
    object.removeFromParent()
    geometry.dispose()
  }

  return {
    get geometry() {
      return geometry
    },
    add,
    setVisible,
    update,
    remove,
    flush,
    dispose,
  }
}
