import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/** Something a pass would have drawn, and all that its shader depends on. */
type Part = {
  readonly object: T.Object3D
  readonly material: T.Material
  readonly side: T.Side
  readonly lights: readonly T.Light[]
  readonly target: T.WebGLRenderTarget | null
}
type Drawn = T.Object3D & {
  isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean
  isInstancedMesh?: boolean; isBatchedMesh?: boolean; isSkinnedMesh?: boolean
  instanceColor?: unknown; morphTexture?: unknown; _colorsTexture?: unknown
  geometry: T.BufferGeometry
}

/** Two parts with the same material and kind always share a shader. */
function kindOf(o: Drawn, geometry: T.BufferGeometry) {
  const { attributes, morphAttributes } = geometry
  return [
    o.isPoints, o.isLine, o.isSprite, o.isInstancedMesh, o.isBatchedMesh, o.isSkinnedMesh, o.receiveShadow,
    !!o.instanceColor, !!o.morphTexture, !!o._colorsTexture, attributes.color?.itemSize,
    ...Object.keys(attributes), ...Object.keys(morphAttributes), morphAttributes.position?.length,
  ].join()
}

const helpers = new Set<T.Mesh>()
/** Have the shader of a full-screen helper built with the rest, if it first draws only once something comes into view. */
export function enrol(quad: FullScreenQuad) {
  const { _mesh: mesh } = quad as unknown as { _mesh: T.Mesh }
  helpers.add(mesh)
  return () => void helpers.delete(mesh)
}
/** Stands for any texture they draw into. */
const offscreen = new T.WebGLRenderTarget(1, 1)

/**
 * Run the game's own passes with the whole cast on stage, and note every part they would
 * draw instead of drawing it: what is behind the camera, too far off or not yet brought
 * out, in the world, in the sun's shadow maps and in the water's mirror. Going through the
 * real passes is what makes each shader the very one that will be used. Helpers with a
 * stage of their own draw as usual, since some of them draw a map once and keep it.
 * Those who `know` their part sit this one out.
 */
export function rehearse(renderer: T.WebGLRenderer, scene: T.Scene, pass: () => void, know?: ReadonlySet<T.Object3D>): Part[] {
  const parts = new Map<string, Part>()
  const { render, renderBufferDirect } = renderer
  let lights: T.Light[] = []
  renderer.render = (stage, camera) => {
    const outer = lights
    lights = []
    stage.traverseVisible(o => {
      if ((o as T.Light).isLight && o.layers.test(camera.layers)) lights.push(o as T.Light)
    })
    try {
      render.call(renderer, stage, camera)
    } finally {
      lights = outer
    }
  }
  renderer.renderBufferDirect = (camera, stage, geometry, material, object, group) => {
    // The sun's shadow maps are drawn with no scene at all.
    if (stage && stage !== scene) return renderBufferDirect.call(renderer, camera, stage, geometry, material, object, group)
    const target = renderer.getRenderTarget(), drawn = object as Drawn & T.InstancedMesh
    const note = (o: T.Object3D) => {
      const key = [material.uuid, material.side, !stage, !target, lights.map(l => l.type + l.castShadow).join(), kindOf(o as Drawn, geometry)].join(' ')
      if (!parts.has(key)) parts.set(key, { object: o, material, side: material.side, lights, target })
    }
    note(object)
    // Empty so far. Its plants or stones may come with colours of their own.
    if (drawn.isInstancedMesh && !drawn.count && !drawn.instanceColor) note(Object.create(object, { instanceColor: { value: true } }))
  }
  const restore = bringOut(scene), away: { o: T.Object3D; mask: number }[] = []
  for (const o of know ?? []) {
    if ((o as T.Light).isLight) continue
    away.push({ o, mask: o.layers.mask })
    o.layers.disableAll()
  }
  try {
    pass()
  } finally {
    restore()
    for (const { o, mask } of away) o.layers.mask = mask
    renderer.render = render
    renderer.renderBufferDirect = renderBufferDirect
  }
  for (const object of helpers) {
    const material = object.material as T.Material
    parts.set(material.uuid, { object, material, side: material.side, lights: [], target: offscreen })
  }
  return [...parts.values()]
}

/** Show everything but the lights that are out, wherever the camera looks. */
export function bringOut(scene: T.Object3D) {
  const lit = new Set<T.Object3D>(), hidden: T.Object3D[] = [], culled: T.Object3D[] = []
  scene.traverseVisible(o => (o as T.Light).isLight && lit.add(o))
  const dark: T.Object3D[] = []
  scene.traverse(o => {
    if ((o as T.Light).isLight) {
      if (o.visible && !lit.has(o)) dark.push(o)
      return
    }
    if (!o.visible) hidden.push(o)
    if (o.frustumCulled) culled.push(o)
  })
  for (const o of hidden) o.visible = true
  for (const o of culled) o.frustumCulled = false
  for (const o of dark) o.visible = false
  return () => {
    for (const o of hidden) o.visible = false
    for (const o of culled) o.frustumCulled = true
    for (const o of dark) o.visible = true
  }
}

const task = () => new Promise<void>(done => {
  // A timer would be held to once a second in a tab that is loading in the background.
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    done()
  }
  port2.postMessage(0)
})
/** Await it between small steps: it lets the page breathe whenever `ms` have been spent. */
export function breather(ms = 12, clock = () => performance.now()) {
  let start = clock()
  return async () => {
    if (clock() - start < ms) return
    await task()
    start = clock()
  }
}

/** Have the driver build the shaders of all these parts, all at once on its own threads. */
export async function buildShaders(renderer: T.WebGLRenderer, scene: T.Scene, parts: readonly Part[]) {
  const breathe = breather(), camera = new T.Camera()
  camera.layers.enableAll()
  const before = renderer.getRenderTarget()
  for (const { object, material, side, lights, target } of parts) {
    const alone = Object.create(object, {
      material: { value: material },
      traverseVisible: { value: () => {} },
      traverse: { value: (f: (o: T.Object3D) => void) => f(alone) },
    })
    const own = material.side
    material.side = side
    renderer.setRenderTarget(target)
    // Compiling would walk the whole scene each time to find the lights we already know.
    scene.traverseVisible = f => lights.forEach(f)
    try {
      renderer.compile(alone, camera, scene)
    } finally {
      Reflect.deleteProperty(scene, 'traverseVisible')
      material.side = own
      renderer.setRenderTarget(before)
    }
    await breathe()
  }
}

/**
 * Wait until every shader is ready to draw with, and at least so many milliseconds.
 * `share` hears, again and again, how much of it is done.
 */
export async function shadersReady(renderer: T.WebGLRenderer, atLeast = 0, share?: (done: number) => void) {
  const breathe = breather(), until = performance.now() + atLeast
  const waiting = new Set((renderer.info.programs ?? []) as unknown as { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown }[])
  const all = Math.max(1, waiting.size)
  do {
    for (const program of waiting) {
      if (!program.isReady()) continue
      waiting.delete(program)
      // Reading back its inputs is the last thing the first draw would wait for.
      program.getUniforms()
      program.getAttributes()
      await breathe()
    }
    share?.(1 - waiting.size / all)
    if (waiting.size || performance.now() < until) await new Promise(done => setTimeout(done, 10))
  } while (waiting.size || performance.now() < until)
}

/** Every texture a material draws with. */
export function* texturesOf(material: T.Material) {
  for (const value of Object.values(material)) if ((value as T.Texture | null)?.isTexture) yield value as T.Texture
  for (const { value } of Object.values((material as T.ShaderMaterial).uniforms ?? {}))
    if ((value as T.Texture | null)?.isTexture) yield value as T.Texture
}

/** Send the pictures on these things to the graphics card, a few at a time. */
export async function sendTextures(renderer: T.WebGLRenderer, roots: readonly T.Object3D[]) {
  const breathe = breather(), textures = new Set<T.Texture>()
  for (const root of roots) root.traverse(o => {
    for (const material of [(o as T.Mesh).material ?? []].flat())
      for (const texture of texturesOf(material)) if (texture.version && !texture.isRenderTargetTexture) textures.add(texture)
  })
  for (const texture of textures) {
    renderer.initTexture(texture)
    await breathe()
  }
}
