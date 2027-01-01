import * as T from 'three'
import { smooth } from '../land'
import { casterLayer } from '../render/shadows'

// One small view of the actual airframe from below the local waterline.
// Only the Cub is drawn here. The ground shader supplies sky and distant land.
export function puddleView() {
  const target = new T.WebGLRenderTarget(448, 256)
  const stage = new T.Scene(), camera = new T.PerspectiveCamera()
  stage.matrixWorldAutoUpdate = false
  const beam = new T.DirectionalLight(), clear = new T.Color()
  const frame = new T.Vector4(), projection = new T.Matrix4()
  const bounds = new T.Sphere(new T.Vector3(), 6.5), frustum = new T.Frustum()
  const offset = new T.Vector3(), lastOffset = new T.Vector3()
  const lastPose = new T.Quaternion(), lastView = new T.Quaternion(), lastLens = new T.Matrix4()
  let age = 0
  const doubles = new WeakMap<T.Mesh, T.Mesh>()
  const paints = new Map<T.Material, T.MeshLambertMaterial>()
  const uniforms = { puddleMap: { value: target.texture }, puddleFrame: { value: frame }, puddleView: { value: projection } }

  // Reuse live wheel, control and damage geometry without moving any of it
  // between scenes or running the cockpit and weather shaders a second time.
  function gather(o: T.Object3D) {
    if (!o.visible || o.userData.interior || o.userData.pilot) return
    if (o instanceof T.Mesh && !o.layers.isEnabled(casterLayer)) {
      const m = o.material
      if (m.color && !m.transparent && m.colorWrite && o.geometry.attributes.position.count >= 120) {
        let paint = paints.get(m)
        if (!paint) {
          paint = new T.MeshLambertMaterial({ map: m.map ?? null, side: m.side, vertexColors: m.vertexColors })
          paints.set(m, paint)
        }
        paint.color.copy(m.color)
        let copy = doubles.get(o)
        if (!copy) {
          copy = Object.create(o, {
            children: { value: [] }, layers: { value: new T.Layers() }, material: { value: paint, writable: true },
            onBeforeRender: { value: o instanceof T.BatchedMesh ? o.onBeforeRender.bind(o) : () => {} },
            onAfterRender: { value: () => {} },
          }) as T.Mesh
          doubles.set(o, copy)
        }
        copy.material = paint
        stage.children.push(copy)
      }
    }
    for (const child of o.children) gather(child)
  }

  function prepare(renderer: T.WebGLRenderer, scene: T.Scene, eye: T.PerspectiveCamera, sun: T.DirectionalLight,
    wet: number, height: (x: number, z: number) => number) {
    const valid = frame.w > 0
    frame.w = 0
    if (wet <= .1) return
    const aircraft = scene.children.find(o => o.userData.aircraft)
    if (!aircraft?.visible) return
    const centre = bounds.center.setFromMatrixPosition(aircraft.matrixWorld)
    eye.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale)
    const distance = camera.position.distanceTo(centre)
    if (distance >= 42) return
    const level = height(centre.x, centre.z), clearance = centre.y - level
    if (clearance >= 10 || camera.position.y <= level) return
    // Reflect the eye and forward direction. Flipping camera up too keeps
    // a right-handed view, including when the pilot banks or looks sideways.
    camera.position.y = 2 * level - camera.position.y
    camera.quaternion.x *= -1
    camera.quaternion.z *= -1
    const strength = (1 - smooth(28, 42, distance)) * (1 - smooth(5, 10, clearance))
    // A tracking camera can move with the aircraft. The shader projects
    // directions, so only their relative displacement matters. Refresh
    // moving parts every third frame even with a steady view.
    offset.subVectors(camera.position, centre)
    if (valid && age < 2 && offset.distanceToSquared(lastOffset) < .000004 &&
        Math.abs(lastPose.dot(aircraft.quaternion)) > .99999995 &&
        Math.abs(lastView.dot(camera.quaternion)) > .99999 && lastLens.equals(eye.projectionMatrix)) {
      age++
      frame.set(centre.x, level, centre.z, strength)
      return
    }
    camera.updateMatrixWorld()
    camera.projectionMatrix.copy(eye.projectionMatrix)
    // Leave a margin for ripples to bend rays past the screen edges.
    camera.projectionMatrix.elements[0] *= .9
    camera.projectionMatrix.elements[5] *= .9
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (!frustum.setFromProjectionMatrix(projection).intersectsSphere(bounds)) return

    const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), auto = renderer.autoClear
    renderer.getClearColor(clear)
    try {
      beam.color.copy(sun.color)
      beam.intensity = sun.intensity
      beam.matrixWorld.copy(sun.matrixWorld)
      beam.target = sun.target
      stage.children.push(beam)
      const sky = scene.children.find(o => o instanceof T.HemisphereLight)
      if (sky) stage.children.push(sky)
      gather(aircraft)
      renderer.setRenderTarget(target)
      renderer.autoClear = false
      renderer.setClearColor(0, 0)
      renderer.clear()
      renderer.render(stage, camera)
      lastOffset.copy(offset)
      lastPose.copy(aircraft.quaternion)
      lastView.copy(camera.quaternion)
      lastLens.copy(eye.projectionMatrix)
      age = 0
      frame.set(centre.x, level, centre.z, strength)
    } finally {
      stage.children.length = 0
      renderer.setRenderTarget(before)
      renderer.setClearColor(clear, alpha)
      renderer.autoClear = auto
    }
  }

  function dispose() {
    target.dispose()
    for (const paint of paints.values()) paint.dispose()
    paints.clear()
  }
  return { prepare, uniforms, dispose }
}
