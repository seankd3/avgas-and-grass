import * as T from 'three'
import { clamp } from '../land'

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
