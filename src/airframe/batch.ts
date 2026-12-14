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
  const parts: { batch: T.BatchedMesh; id: number; source: T.Mesh; parent: T.Object3D }[] = []
  function build(material: T.Material, set: T.Mesh[], cast: boolean, depth = false) {
    const count = set.reduce(
      (sum, o) => sum + (o.geometry.index?.count ?? o.geometry.attributes.position.count),
      0,
    )
    const batch = new T.BatchedMesh(set.length, count, 0, material)
    batch.frustumCulled = false
    batch.sortObjects = false
    batch.castShadow = cast
    batch.receiveShadow = !depth
    if (depth) batch.layers.set(casterLayer)
    root.add(batch)
    // The game's hot-reload cleanup disposes geometries. Also free the
    // multi-draw matrix and index textures owned by the BatchedMesh.
    function release() {
      batch.geometry.removeEventListener('dispose', release)
      // dispose() also dispatches a geometry event. Let Three finish handling
      // the original event before releasing the remaining resources.
      queueMicrotask(() => batch.dispose())
    }
    batch.geometry.addEventListener('dispose', release)
    for (const source of set) {
      const g = source.geometry.index ? source.geometry.toNonIndexed() : source.geometry
      const geometry = depth
        ? new T.BufferGeometry().setAttribute('position', g.attributes.position)
        : g
      const id = batch.addInstance(batch.addGeometry(geometry))
      parts.push({ batch, id, source, parent: source.parent! })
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
  return () => {
    for (const { batch, id, source, parent } of parts) {
      source.updateMatrix()
      matrix.copy(source.matrix)
      let visible = source.visible
      for (let node = parent; node !== root; node = node.parent!) {
        if (!node.visible) {
          visible = false
          break
        }
        node.updateMatrix()
        matrix.premultiply(node.matrix)
      }
      batch.setVisibleAt(id, visible)
      if (visible) batch.setMatrixAt(id, matrix)
    }
  }
}
