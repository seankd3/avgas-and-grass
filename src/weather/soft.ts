import * as T from 'three'

// Air with something in it, drawn over the finished picture: falling snow, blowing snow, the
// propeller's powder. The scene's own depth hides what is behind things and softens what meets them.
// Where there is no depth to read, the same mesh is drawn with the world instead.
export const depthUniforms = () => ({
  useSceneDepth: { value: 0 },
  sceneDepth: { value: null as T.DepthTexture | null },
  clipPlanes: { value: new T.Vector2(0.45, 17000) },
  invRes: { value: new T.Vector2(1, 1) },
})
export const sceneZ = /* glsl */ `
  uniform float useSceneDepth;
  uniform sampler2D sceneDepth;
  uniform vec2 clipPlanes, invRes;
  // Metres along the view axis to whatever is drawn at this pixel.
  float sceneZ(){
    float d=texture2D(sceneDepth,gl_FragCoord.xy*invRes).r;
    return clipPlanes.x/mix(1.,clipPlanes.x/clipPlanes.y,d);
  }
`

/** `mesh.visible` stays the caller's: whether there is anything to draw. */
export function softLayers(scene: T.Scene) {
  const over = new T.Scene(), size = new T.Vector2()
  over.matrixWorldAutoUpdate = false
  const layers: { mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>; twin: T.Mesh }[] = []
  let deferred = false
  return {
    /** The mesh must hold world or eye coordinates: its own place in the scene is not read. */
    add(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
      const twin = new T.Mesh(mesh.geometry, mesh.material)
      twin.frustumCulled = false
      twin.renderOrder = mesh.renderOrder
      const layer = { mesh, twin }
      layers.push(layer)
      if (mesh.parent !== scene) scene.add(mesh)
      over.add(twin)
      return () => {
        twin.removeFromParent()
        layers.splice(layers.indexOf(layer), 1)
      }
    },
    setDeferred(next: boolean) {
      if (next === deferred) return
      deferred = next
      for (const { mesh } of layers) {
        if (next) mesh.layers.disableAll()
        else mesh.layers.set(0)
      }
    },
    renderDeferred(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depth: T.DepthTexture) {
      let any = false
      for (const { mesh, twin } of layers) {
        twin.visible = mesh.visible
        any ||= mesh.visible
      }
      if (!any) return
      renderer.getDrawingBufferSize(size)
      for (const { mesh: { visible, material } } of layers) {
        if (!visible) continue
        const { useSceneDepth, sceneDepth, clipPlanes, invRes } = material.uniforms
        useSceneDepth.value = 1
        sceneDepth.value = depth
        clipPlanes.value.set(camera.near, camera.far)
        invRes.value.set(1 / Math.max(1, size.x), 1 / Math.max(1, size.y))
        material.depthTest = false
      }
      const clear = renderer.autoClear
      renderer.autoClear = false
      try {
        renderer.render(over, camera)
      } finally {
        renderer.autoClear = clear
        for (const { mesh: { material } } of layers) {
          material.depthTest = true
          material.uniforms.useSceneDepth.value = 0
        }
      }
    },
    /** Warm deferred overlay shaders against the default framebuffer during startup precompile. */
    async precompile(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
      if (!renderer.compileAsync || !layers.length) return
      const prevTarget = renderer.getRenderTarget?.() ?? null
      try {
        renderer.setRenderTarget(null)
        await renderer.compileAsync(over, camera)
      } finally {
        renderer.setRenderTarget(prevTarget)
      }
    },
  }
}
export type SoftLayers = ReturnType<typeof softLayers>
