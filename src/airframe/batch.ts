import * as T from 'three'
import { casterLayer } from '../render/shadows'

// The fixed skin is already merged by paint. Moving hardware can share a
// multi-draw too, without merging pivots, control targets or highlight shells.
export function batchMovingParts(root: T.Group, fixed: T.Group) {
  const hardware = new Map<T.Material, T.Mesh[]>()
  root.traverseVisible((o) => {
    if (
      !(o instanceof T.Mesh) ||
      // Static hardware can share the moving paint's colour pass once
      // batchCasters has detached its depth pass. Leave casters in place.
      (o.parent === fixed && o.castShadow) ||
      !o.layers.isEnabled(0) ||
      o.children.length ||
      (o.geometry.attributes.position as T.BufferAttribute).usage === T.DynamicDrawUsage ||
      o instanceof T.InstancedMesh ||
      o.material.alphaTest ||
      o.material.shadowSide !== null ||
      o.material.transparent
    )
      return
    const set = hardware.get(o.material) ?? []
    set.push(o)
    hardware.set(o.material, set)
  })
  const parts: {
    batch: T.BatchedMesh
    id: number
    geometryId: number
    geometry: T.BufferGeometry
    source: T.Mesh
    parent: T.Object3D
    interior: boolean
    lastVisible: boolean | undefined
    hasMatrix: boolean
    lastMatrix: Float32Array
  }[] = []
  function isInterior(source: T.Mesh) {
    for (let node: T.Object3D | null = source; node && node !== root; node = node.parent) {
      if (node.userData?.interior) return true
    }
    return false
  }
  function build(material: T.Material, set: T.Mesh[], cast: boolean, depth = false) {
    const count = set.reduce(
      (sum, o) => sum + (o.geometry.index?.count ?? o.geometry.attributes.position.count),
      0,
    )
    // Own material clone so BatchedMesh never flips materialProperties.batching on shared static paints.
    const ownMaterial = depth ? material : material.clone()
    // A clone leaves its shader edits behind.
    ownMaterial.onBeforeCompile = material.onBeforeCompile
    ownMaterial.customProgramCacheKey = material.customProgramCacheKey
    const batch = new T.BatchedMesh(set.length, count, 0, ownMaterial)
    batch.frustumCulled = false
    batch.perObjectFrustumCulled = false
    batch.sortObjects = false
    batch.castShadow = cast
    batch.receiveShadow = !depth
    // Dedicated depth material avoids flipping WebGLShadowMap's shared _depthMaterial batching flag.
    let depthMaterial: T.MeshDepthMaterial | undefined
    if (cast) {
      depthMaterial = new T.MeshDepthMaterial({
        depthPacking: T.RGBADepthPacking,
        side: material.side,
      })
      batch.customDepthMaterial = depthMaterial
    }
    if (depth) batch.layers.set(casterLayer)
    root.add(batch)
    // Auxiliary materials created for the batch share the BatchedMesh's lifetime.
    // BatchedMesh.dispose() disposes its geometry, which fires this listener once;
    // do not call batch.dispose() again here.
    function release() {
      batch.geometry.removeEventListener('dispose', release)
      depthMaterial?.dispose()
      ownMaterial.dispose()
    }
    batch.geometry.addEventListener('dispose', release)
    for (const source of set) {
      const g = source.geometry.index ? source.geometry.toNonIndexed() : source.geometry
      const geometry = depth
        ? new T.BufferGeometry().setAttribute('position', g.attributes.position)
        : g
      const geometryId = batch.addGeometry(geometry)
      const id = batch.addInstance(geometryId)
      parts.push({
        batch,
        id,
        geometryId,
        geometry,
        source,
        parent: source.parent!,
        interior: isInterior(source),
        lastVisible: undefined,
        hasMatrix: false,
        lastMatrix: new Float32Array(16),
      })
    }
  }
  // One paint can cover both a moving caster and hardware that already
  // has a static depth proxy. Share its colour draw. Only the moving
  // casters need positions in the separate shadow draw for their winding.
  const depthSets = new Map<T.Side, T.Mesh[]>()
  for (const [material, set] of hardware) {
    if (set.length < 2) continue
    const casters = set.filter((m) => m.castShadow)
    const all = casters.length === set.length
    build(material, set, all)
    if (!all && casters.length) {
      const depth = depthSets.get(material.side) ?? []
      depth.push(...casters)
      depthSets.set(material.side, depth)
    }
  }
  for (const [side, set] of depthSets) build(new T.MeshBasicMaterial({ side }), set, true, true)
  for (const { source } of parts) source.removeFromParent()
  const matrix = new T.Matrix4()
  const update = (cockpit = true) => {
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      if (!cockpit && part.interior && part.hasMatrix) continue
      const { batch, id, source, parent } = part
      let visible = source.visible
      if (visible) {
        for (let node = parent; node !== root; node = node.parent!) {
          if (!node.visible) {
            visible = false
            break
          }
        }
      }
      if (visible !== part.lastVisible) {
        part.lastVisible = visible
        batch.setVisibleAt(id, visible)
      }
      if (!visible) continue
      source.updateMatrix()
      matrix.copy(source.matrix)
      for (let node = parent; node !== root; node = node.parent!) {
        node.updateMatrix()
        matrix.premultiply(node.matrix)
      }
      const next = matrix.elements
      const prev = part.lastMatrix
      let changed = !part.hasMatrix
      if (!changed) {
        for (let k = 0; k < 16; k++) {
          if (Math.abs(next[k] - prev[k]) > 1e-4) {
            changed = true
            break
          }
        }
      }
      if (changed) {
        part.hasMatrix = true
        prev.set(next)
        batch.setMatrixAt(id, matrix)
      }
    }
  }
  const copies = new Map<T.Mesh, typeof parts>()
  for (const part of parts) copies.set(part.source, [...(copies.get(part.source) ?? []), part])
  // A part's vertices changed in place (a dent, a bent blade): copy them into its batch again.
  return Object.assign(update, {
    /** The cabin's fittings were moved by something other than their own pose: place them again, even seen from outside. */
    repose() {
      for (const part of parts) if (part.interior) part.hasMatrix = false
    },
    reshape(source: T.Mesh) {
      for (const part of copies.get(source) ?? []) part.batch.setGeometryAt(part.geometryId, part.geometry)
    },
    /** Where the batches keep their copies of a part: the geometry, and its first vertex there. */
    copies(source: T.Mesh) {
      return (copies.get(source) ?? []).map(({ batch, geometryId }) => ({ geometry: batch.geometry as T.BufferGeometry, first: batch.getGeometryRangeAt(geometryId)!.vertexStart }))
    },
  })
}
