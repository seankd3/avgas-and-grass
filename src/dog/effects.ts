import * as T from 'three'
import { clamp } from '../land'

const capacity = 96

// One transparent draw for all four paws. Each instance is stamped once on
// touchdown, with the same tangent frame as the foot that made it.
export function tracks(scene: T.Scene) {
  const vertices: number[] = []
  function pad(x: number, z: number, w: number, d: number) {
    for (let i = 0; i < 12; i++) {
      vertices.push(x, 0, z)
      for (let j = i; j <= i + 1; j++)
        vertices.push(x + w * Math.sin(j * Math.PI / 6), 0, z + d * Math.cos(j * Math.PI / 6))
    }
  }
  pad(0, 0.009, 0.026, 0.019)
  for (let j = -1.5; j < 2; j++) pad(j * 0.019, 0.048 - 0.006 * j * j, 0.008, 0.012)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  const mat = new T.MeshBasicMaterial({
    color: 0x322b28, transparent: true, opacity: 0.36, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  })
  const mesh = new T.InstancedMesh(g, mat, capacity)
  mesh.name = 'Paw prints'
  mesh.count = 0
  mesh.visible = false
  mesh.frustumCulled = false
  // Warm the material once. A print never moves after landing, so use
  // versioned uploads and leave the empty pool out of flight draws.
  mesh.userData.precompile = 'exterior'
  scene.add(mesh)
  let next = 0
  const stamp = new T.Matrix4(), p = new T.Vector3()
  return {
    mesh,
    mark(dog: T.Object3D, paw: T.Vector3, height: (x: number, z: number) => number) {
      p.set(paw.x, 0, paw.z).applyMatrix4(dog.matrixWorld)
      p.y = height(p.x, p.z) + 0.009
      stamp.copy(dog.matrixWorld).setPosition(p)
      mesh.setMatrixAt(next, stamp)
      mesh.count = Math.min(mesh.count + 1, capacity)
      mesh.visible = true
      mesh.instanceMatrix.needsUpdate = true
      next = (next + 1) % capacity
    },
    clear() {
      mesh.count = next = 0
      mesh.visible = false
    },
    dispose() {
      mesh.removeFromParent()
      mesh.dispose()
      g.dispose()
      mat.dispose()
    },
  }
}

export function breath(scene: T.Scene) {
  const rgba = new Uint8Array(64 * 64 * 4).fill(255)
  for (let i = 0; i < 4096; i++) {
    const x = (i % 64 - 32) / 32, y = (Math.floor(i / 64) - 32) / 32
    rgba[i * 4 + 3] = 255 * Math.max(0, 1 - x * x - y * y) ** 3
  }
  const map = new T.DataTexture(rgba, 64, 64)
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  const puff = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false }))
  puff.visible = false
  scene.add(puff)
  return {
    update(dog: T.Object3D, muzzle: T.Vector3, t: number, temp: number) {
      const phase = (t * 2.6 / (Math.PI * 2)) % 1
      puff.visible = temp < 4 && phase < 0.49
      if (!puff.visible) return
      puff.position.copy(muzzle)
      puff.position.z += 0.05 + phase * 0.45
      puff.position.y += 0.23 * phase
      puff.position.applyMatrix4(dog.matrixWorld)
      puff.scale.setScalar(0.09 + phase * 0.7)
      puff.material.opacity = 0.22 * clamp((4 - temp) / 9) * Math.sin(Math.PI * phase / 0.49)
    },
    dispose() {
      puff.removeFromParent()
      puff.material.dispose()
      map.dispose()
    },
  }
}
