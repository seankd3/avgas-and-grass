import * as T from 'three'
import { casterLayer } from '../render/shadows'

// The fixed skin is already merged by paint. Moving hardware can share a
// multi-draw too, without merging pivots, control targets or highlight shells.
export function batchMovingParts(root: T.Group, fixed: T.Group) {
  const hardware = new Map<T.Material | string, { material: T.Material; set: T.Mesh[]; colored: boolean }>()
  function solidGroupKey(m: T.Material): string | null {
    if (
      !(m instanceof T.MeshStandardMaterial) ||
      m.emissiveMap ||
      m.alphaMap ||
      m.vertexColors ||
      m.emissive.getHex() !== 0 ||
      m.name === 'Instrument cover'
    )
      return null
    const cacheKey = m.customProgramCacheKey()
    if (m.onBeforeCompile !== T.Material.prototype.onBeforeCompile && !cacheKey) return null
    let phys = ''
    if (m instanceof T.MeshPhysicalMaterial) {
      if (
        m.transmission > 0 ||
        m.sheen > 0 ||
        m.iridescence > 0 ||
        m.clearcoatMap ||
        m.clearcoatNormalMap ||
        m.clearcoatRoughnessMap
      )
        return null
      phys = `:p:${Math.round(m.clearcoat * 50)}:${Math.round(m.clearcoatRoughness * 50)}:${Math.round(m.ior * 100)}:${Math.round(m.reflectivity * 100)}`
    }
    return [
      cacheKey,
      m.fog ? 1 : 0,
      m.side,
      m.map?.uuid ?? '',
      m.normalMap?.uuid ?? '',
      m.normalMap ? `${Math.round(m.normalScale.x * 100)},${Math.round(m.normalScale.y * 100)}` : '',
      m.roughnessMap?.uuid ?? '',
      m.metalnessMap?.uuid ?? '',
      m.bumpMap?.uuid ?? '',
      m.bumpMap ? Math.round(m.bumpScale * 1000) : '',
      m.aoMap?.uuid ?? '',
      m.aoMap ? Math.round(m.aoMapIntensity * 100) : '',
      m.envMap?.uuid ?? '',
      Math.round(m.envMapIntensity * 100),
      Math.round(m.roughness * 20),
      Math.round(m.metalness * 20),
      m.flatShading ? 1 : 0,
    ].join(':') + phys
  }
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
    const key = solidGroupKey(o.material) ?? o.material
    let entry = hardware.get(key)
    if (!entry) {
      entry = { material: o.material, set: [], colored: false }
      hardware.set(key, entry)
    } else if (typeof key === 'string' && !entry.colored) {
      const a = (entry.material as T.MeshStandardMaterial).color
      const b = (o.material as T.MeshStandardMaterial).color
      if (!a.equals(b)) entry.colored = true
    }
    entry.set.push(o)
  })
  const parts: {
    batch: T.BatchedMesh
    id: number
    geometryId: number
    geometry: T.BufferGeometry
    source: T.Mesh
    parent: T.Object3D
    interior: boolean
    fixed: boolean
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
  function build(material: T.Material, set: T.Mesh[], cast: boolean, depth = false, colored = false) {
    const anyIndexed = set.some((o) => o.geometry.index !== null)
    const vertCount = set.reduce((sum, o) => sum + o.geometry.attributes.position.count, 0)
    const indexCount = anyIndexed
      ? set.reduce((sum, o) => sum + (o.geometry.index?.count ?? o.geometry.attributes.position.count), 0)
      : 0
    // Own material clone so BatchedMesh never flips materialProperties.batching on shared static paints.
    const ownMaterial = depth ? material : material.clone()
    if (!depth && colored && ownMaterial instanceof T.MeshStandardMaterial) {
      ownMaterial.color.setHex(0xffffff)
    }
    const batch = new T.BatchedMesh(set.length, vertCount, indexCount, ownMaterial)
    batch.frustumCulled = false
    if (!depth) batch.renderOrder = set.some(isInterior) ? 0 : 0.5
    // The cockpit sees only part of the Cub. Cull by the current pass's
    // camera so a part behind the pilot can still cast onto the panel.
    // Dedicated shadow batches already fit the aircraft shadow volume.
    batch.perObjectFrustumCulled = !depth
    batch.sortObjects = false
    batch.castShadow = cast
    batch.receiveShadow = !depth
    if (!depth) {
      // Three's BatchedMesh unconditionally marks _indirectTexture.needsUpdate
      // on every render pass when perObjectFrustumCulled is true, triggering
      // ~26+ redundant texSubImage2D uploads per frame even when the visible
      // instance set is unchanged. Restore the texture version when identical.
      type InternalBatch = T.BatchedMesh & {
        _multiDrawCount: number
        _indirectTexture?: T.DataTexture | null
      }
      const b = batch as InternalBatch
      let lastCount = -1
      const lastIds = new Uint32Array(set.length)
      const wrapRender = <TArgs extends unknown[]>(fn: (...args: TArgs) => void) =>
        function (this: T.BatchedMesh, ...args: TArgs) {
          const tex = b._indirectTexture
          const prevVersion = tex ? tex.version : 0
          fn.apply(this, args)
          if (!tex || prevVersion === 0) {
            const count = b._multiDrawCount
            const data = b._indirectTexture?.image?.data as ArrayLike<number> | undefined
            if (data) {
              lastCount = count
              for (let k = 0; k < count; k++) lastIds[k] = data[k]
            }
            return
          }
          const count = b._multiDrawCount
          const data = tex.image.data as ArrayLike<number>
          let same = count === lastCount
          if (same) {
            for (let k = 0; k < count; k++) {
              if (data[k] !== lastIds[k]) {
                same = false
                break
              }
            }
          }
          if (same) {
            tex.version = prevVersion
          } else {
            lastCount = count
            for (let k = 0; k < count; k++) lastIds[k] = data[k]
          }
        }
      batch.onBeforeRender = wrapRender(batch.onBeforeRender)
      batch.onBeforeShadow = wrapRender(batch.onBeforeShadow)
    }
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
      let g = source.geometry
      if (anyIndexed && !g.index) {
        // Shallow wrapper sharing live attribute buffers so in-place reshapes
        // (dents, bent blades) remain reflected in part.geometry without cloning arrays.
        const wrapped = new T.BufferGeometry()
        for (const name of Object.keys(g.attributes)) wrapped.setAttribute(name, g.attributes[name])
        const n = g.attributes.position.count
        const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n)
        for (let i = 0; i < n; i++) idx[i] = i
        wrapped.setIndex(new T.BufferAttribute(idx, 1))
        g = wrapped
      }
      const geometry = depth
        ? (() => {
            const dg = new T.BufferGeometry().setAttribute('position', g.attributes.position)
            if (g.index) dg.setIndex(g.index)
            return dg
          })()
        : g
      const geometryId = batch.addGeometry(geometry)
      const id = batch.addInstance(geometryId)
      if (!depth && colored && source.material instanceof T.MeshStandardMaterial) {
        batch.setColorAt(id, source.material.color)
      }
      parts.push({
        batch,
        id,
        geometryId,
        geometry,
        source,
        parent: source.parent!,
        interior: isInterior(source),
        fixed: source.parent === fixed,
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
  for (const { material, set, colored } of hardware.values()) {
    if (set.length < 2) continue
    const casters = set.filter((m) => m.castShadow)
    const all = casters.length === set.length
    build(material, set, all, false, colored)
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
      if (part.fixed && part.hasMatrix) continue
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
  // A part's vertices changed in place (a dent, a bent blade): copy them into its batch again.
  return Object.assign(update, {
    reshape(source: T.Mesh) {
      for (const part of parts) {
        if (part.source !== source) continue
        part.geometry.boundingBox = null
        part.geometry.boundingSphere = null
        part.batch.setGeometryAt(part.geometryId, part.geometry)
      }
    },
  })
}
