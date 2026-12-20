import * as T from 'three'
import { altitude, localPoint, random, type Strip } from '../land'
import { batch, silhouette } from '../wildlife/distance'

// Drives the shoulder grass material's native TSL propwash uniforms directly —
// zero material cloning, zero onBeforeCompile chaining, zero shader recompilation!
export function grass(scene: T.Scene) {
  const plot = scene.children.find(
    (o): o is T.Mesh => o instanceof T.Mesh && o.userData.shoulderGrass === true,
  )
  const mat = plot?.material as T.Material | undefined
  const propwash = mat?.userData?.propwash as
    | { wash: { value: T.Vector4 }; aft: { value: T.Vector2 } }
    | undefined
  if (!propwash) return
  return {
    update(position: T.Vector3, aft: T.Vector3, power: number, time: number) {
      propwash.wash.value.set(position.x, position.z, power, time)
      propwash.aft.value.set(aft.x, aft.z)
    },
    dispose() {
      propwash.wash.value.set(0, 0, 0, 0)
    },
  }
}

export function flush(scene: T.Scene) {
  const shape = silhouette('raven')
  shape.g.setAttribute('motion', new T.BufferAttribute(shape.motion, 1))
  const flock = batch(scene, 'raven', 7, shape.g)
  const birds: { origin: T.Vector3; yaw: number; lag: number; rate: number }[] = []
  const position = new T.Vector3()
  let armed = true
  let elapsed = 0
  function reset() {
    birds.length = 0
    armed = true
  }
  function update(dt: number, strip: Strip | undefined, root: T.Group, speed: number, power: number) {
    if (speed < 3) armed = true
    if (
      armed &&
      strip &&
      (strip.surface === 'grass' || strip.surface === 'gravel') &&
      speed > 11 &&
      power > 0.53
    ) {
      armed = false
      elapsed = 0
      birds.length = 0
      const rng = random(Math.floor(root.position.z))
      const sign = strip.x === 0 ? 1 : rng() > 0.5 ? 1 : -1
      const { x, z } = root.position
      const along = (z - strip.z) * strip.cos - (x - strip.x) * strip.sin
      const heading = Math.sign(position.set(0, 0, -1).applyQuaternion(root.quaternion).z)
      for (let i = 0; i < 7; i++) {
        const at = localPoint(
          strip,
          sign * (strip.width * 0.5 + 1 + rng() * 5),
          along + heading * (34 + rng() * 16),
        )
        const h = altitude(at.x, at.z)
        if (h <= 0) continue
        const yaw = Math.atan2(sign * (0.4 + rng()), heading)
        birds.push({
          origin: new T.Vector3(at.x, h + 0.28, at.z),
          yaw,
          lag: rng() * 0.58,
          rate: 8 + rng() * 5,
        })
      }
    }
    elapsed += dt
    if (elapsed > 11) birds.length = 0
    flock.mesh.count = 0
    for (const b of birds) {
      const t = elapsed - b.lag
      if (t < 0) continue
      const d = b.rate * (t - 0.45 * (1 - Math.exp(-t / 0.45)))
      position.copy(b.origin)
      position.x += Math.sin(b.yaw) * d
      position.z += Math.cos(b.yaw) * d
      position.y += 5 * (1 - Math.exp(-t)) + t * (b.rate - 6) * 0.62
      flock.add(position, b.yaw, 0.9, Math.sin(t * b.rate * 2.8) * 0.69, false, 0, b)
    }
    flock.finish()
  }
  return {
    update,
    reset,
    dispose() {
      flock.mesh.removeFromParent()
      flock.dispose()
    },
  }
}
