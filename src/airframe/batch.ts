import * as T from 'three'

// The fixed skin is already merged by paint. Moving hardware can share a
// multi-draw too, without merging pivots, control targets or highlight shells.
export function batchMovingParts(root: T.Group, fixed: T.Group) {
  const casters = new Map<T.Material, T.Mesh[]>()
  const hardware = new Map<T.Material, T.Mesh[]>()
  root.traverseVisible((o) => {
    if (
      !(o instanceof T.Mesh) ||
      o.parent === fixed ||
      o.children.length ||
      o instanceof T.InstancedMesh ||
      o.material.transparent
    )
      return
    const sets = o.castShadow ? casters : hardware
    const set = sets.get(o.material) ?? []
    set.push(o)
    sets.set(o.material, set)
  })
  const parts: { batch: T.BatchedMesh; id: number; source: T.Mesh; parent: T.Object3D }[] = []
  for (const [material, set] of [...casters, ...hardware]) {
    if (set.length < 2) continue
    const count = set.reduce(
      (sum, o) => sum + (o.geometry.index?.count ?? o.geometry.attributes.position.count),
      0,
    )
    const batch = new T.BatchedMesh(set.length, count, 0, material)
    batch.frustumCulled = false
    batch.sortObjects = false
    batch.castShadow = set[0].castShadow
    batch.receiveShadow = true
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
      const id = batch.addInstance(batch.addGeometry(g))
      parts.push({ batch, id, source, parent: source.parent! })
      source.removeFromParent()
    }
  }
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
