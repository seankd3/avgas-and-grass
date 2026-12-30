import * as T from 'three'
import { prepareMotion } from '../render/post/velocity'
import { texturesOf } from '../render/rehearsal'

/** Places come into view at most this far away, in metres. */
const sight = 2600
/** Start this many seconds before a place comes into view. */
const lead = 45
/** With less time than this left, spend more of each frame. */
const urgent = 6
const calm = 2, hurried = 6 // Milliseconds a frame.

/** Seconds until a place comes into view on the present course. Infinity when it is falling behind. */
export function secondsToSight(place: T.Vector3, eye: T.Vector3, course: Course) {
  const dx = place.x - eye.x, dz = place.z - eye.z
  const away = Math.hypot(dx, dz)
  if (away <= sight) return 0
  const closing = (dx * course.vx + dz * course.vz) / away
  return closing > 1 ? (away - sight) / closing : Infinity
}
type Course = { vx: number; vz: number }
type Job = { texture: T.Texture } | { mesh: T.Mesh }

/**
 * Get the next place ready before it is seen. Its shaders compile and its
 * textures upload a few at a time, soonest arrival first, inside the frame's
 * own world pass, so they are built for exactly the lights and target in use.
 */
export function arrivals(scene: T.Scene, view: T.Camera, course: Course, clock = () => performance.now()) {
  // When each place next needs a look: never again once all of it is ready.
  const next = new WeakMap<T.Object3D, number>(), textures = new WeakSet<T.Texture>()
  const programs = new WeakMap<T.Material, Set<string>>()
  const eye = new T.Vector3()
  let place: T.Object3D | undefined, jobs: Job[] = [], waiting = false, nextLook = 0

  function wantTexture(texture: T.Texture) {
    if (textures.has(texture)) return
    // Still downloading. Come back to this place later.
    if (!texture.version && !texture.isRenderTargetTexture) {
      waiting = true
      return
    }
    textures.add(texture)
    if (!texture.isRenderTargetTexture) jobs.push({ texture })
  }
  function gather(root: T.Object3D) {
    jobs = []
    waiting = false
    root.traverse(object => {
      const mesh = object as T.Mesh
      if (!mesh.isMesh && !(object as T.Points).isPoints) return
      if (!object.layers.test(view.layers)) return // only there to cast a shadow
      let fresh = false
      const kind = [object.type, ...Object.keys(mesh.geometry.attributes)].join()
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!material.visible) continue // only there to be bumped into
        const kinds = programs.get(material) ?? new Set()
        programs.set(material, kinds)
        if (!kinds.has(kind)) fresh = true
        kinds.add(kind)
        for (const texture of texturesOf(material)) wantTexture(texture)
      }
      // Compiling walks the children too, and would count their lights twice.
      if (fresh && !object.children.length) jobs.push({ mesh })
    })
  }
  /** The place that will be seen soonest and is not ready. */
  function choose(now: number) {
    place = undefined
    let soonest = lead
    for (const child of scene.children) {
      if (now < (next.get(child) ?? 0) || !child.children.length) continue
      const seconds = secondsToSight(child.position, eye, course)
      if (seconds < soonest) {
        soonest = seconds
        place = child
      }
    }
    if (place) gather(place)
  }
  function run(renderer: T.WebGLRenderer, camera: T.Camera) {
    eye.setFromMatrixPosition(camera.matrixWorld)
    const start = clock()
    if (!jobs.length) {
      if (start < nextLook) return
      choose(start)
      if (!place) {
        nextLook = start + 500
        return
      }
    }
    const budget = secondsToSight(place!.position, eye, course) < urgent ? hurried : calm
    while (jobs.length && clock() - start < budget) {
      const job = jobs.pop()!
      if ('texture' in job) renderer.initTexture(job.texture)
      else {
        for (const material of [job.mesh.material].flat()) prepareMotion(material, job.mesh)
        renderer.compile(job.mesh, camera, scene)
        // three.js has shaders for the shadows of plain things. A thing with its own needs it built.
        const { castShadow, customDepthMaterial: shadow } = job.mesh
        if (castShadow && shadow) {
          const { side, shadowSide } = [job.mesh.material].flat()[0]
          shadow.side = shadowSide ?? (side === T.DoubleSide ? side : side === T.FrontSide ? T.BackSide : T.FrontSide)
          renderer.compile(Object.create(job.mesh, { material: { value: shadow } }), camera, scene)
        }
      }
    }
    if (!jobs.length) next.set(place!, waiting ? start + 3000 : Infinity)
  }
  scene.onBeforeRender = (renderer, _, camera) => {
    // The world pass only. The cabin and mirror passes light things differently.
    if (camera === view && camera.layers.isEnabled(0)) run(renderer, camera)
  }
}
