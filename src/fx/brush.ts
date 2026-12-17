import * as T from 'three'
import { setSurfaceMaterial } from '../weather/sky'
import { altitude, localPoint, random, type Strip } from '../land'
import { temporalSurface } from '../render/post/surface'
import { batch } from '../wildlife/distance'
import { silhouette } from '../wildlife/distance'

// The shoulder plots are unindexed, three vertices per blade, in world
// coordinates. Only the third vertex bends. The roots stay fixed.
export function grass(scene: T.Scene) {
  const plots = scene.children.filter(
    (o): o is T.Mesh<T.BufferGeometry, T.MeshLambertMaterial> =>
      o instanceof T.Mesh &&
      o.userData.shoulderGrass === true &&
      o.material instanceof T.MeshLambertMaterial,
  )
  const original = plots[0]?.material
  if (!original) return
  const bent = original.clone()
  const baseCompile = original.userData.baseCompile as ((shader: T.WebGLProgramParametersWithUniforms) => void) | undefined
  const wash = new T.Vector4(),
    direction = new T.Vector2()
  temporalSurface(bent, { reactive: .35 })
  bent.customProgramCacheKey = () => 'shoulder-grass-wash'
  bent.onBeforeCompile = (shader) => {
    baseCompile?.(shader)
    shader.uniforms.wash = { value: wash }
    shader.uniforms.aft = { value: direction }
    shader.vertexShader =
      'uniform vec4 wash; uniform vec2 aft;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        if (wash.z > .001 && gl_VertexID % 3 == 2) {
          vec2 delta = position.xz-wash.xy;
          float d = dot(delta,aft);
          float side = dot(delta,vec2(aft.y,-aft.x));
          float bend = smoothstep(0.,1.6,d)*(1.-smoothstep(4.,16.,d))
            *(1.-smoothstep(.62,1.45+.23*d,abs(side))) * wash.z;
          bend *= .83+.17*sin(3.2*d-wash.w*21.+side*2.);
          transformed.xz += aft*.3*bend;
          transformed.y -= .28*bend;
        }`,
      )
  }
  for (const plot of plots) if (plot.material === original) setSurfaceMaterial(plot, bent)
  return {
    update(position: T.Vector3, aft: T.Vector3, power: number, time: number) {
      wash.set(position.x, position.z, power, time)
      direction.set(aft.x, aft.z)
    },
    dispose() {
      for (const plot of plots) if (plot.material === bent) setSurfaceMaterial(plot, original)
      bent.dispose()
    },
  }
}

export function flush(scene: T.Scene) {
  // Wildlife now builds bird shapes explicitly; flush a small flock of ravens from the brush.
  const shape = silhouette('raven')
  shape.g.setAttribute('motion', new T.BufferAttribute(shape.motion, 1))
  const flock = batch(scene, 'raven', 7, shape.g)
  const birds: { origin: T.Vector3; yaw: number; lag: number; rate: number }[] = []
  const position = new T.Vector3()
  let armed = true,
    elapsed = 0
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
