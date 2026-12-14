import { cascades } from './water/cascades'
import { reflection } from '../render/reflection'
import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { channelGeometry } from './water/channel'
import { vertexShader, fragmentShader } from './water/shader'
import { gravel, waveSlopes } from './water/textures'
import { crestSpray } from './water/spray'
import { waterWind } from './water/wind'
import type { Atmosphere } from '../weather/atmosphere'
import { sunlight } from './weather'

export function glacialRiver(
  scene: T.Scene,
  field: T.Texture,
  surface: (x: number, z: number) => number,
  observeTiles = true,
  reflectionWidth = 768,
) {
  const water = new Reflector(new T.BufferGeometry(), {
    textureWidth: reflectionWidth,
    textureHeight: Math.round(reflectionWidth * 9 / 16),
    multisample: 0,
    shader: {
      name: 'Glacial river',
      uniforms: {
        tDiffuse: { value: null },
        color: { value: null },
        textureMatrix: { value: null },
      },
      vertexShader,
      fragmentShader,
    },
  })
  const target = water.getRenderTarget()
  target.texture.generateMipmaps = true
  target.texture.minFilter = T.LinearMipmapLinearFilter
  water.rotation.x = -Math.PI / 2
  water.updateMatrixWorld()
  const material = water.material as T.ShaderMaterial
  // Blend only the last centimetres into the bed, before cockpit glass and
  // other transparent objects. The gravel decal shares the terrain's depth.
  material.blending = T.CustomBlending
  material.polygonOffset = true
  material.polygonOffsetUnits = -1
  const stones = gravel(),
    waves = waveSlopes()
  material.uniforms.stones = { value: stones }
  material.uniforms.waves = { value: waves }
  material.uniforms.field = { value: field }
  const sun = scene.children.find((o) => o instanceof T.DirectionalLight)
  const clear = sun?.intensity || 1
  material.uniforms.sun = { value: sunlight }
  material.uniforms.direct = { value: 1 }
  material.uniforms.time = { value: 0 }
  const sea = waterWind()
  Object.assign(material.uniforms, sea.uniforms)
  const spray = crestSpray(scene, material)
  cascades(scene, field, material.uniforms.time)
  function dispose() {
    material.removeEventListener('dispose', dispose)
    scene.removeEventListener('childadded', added)
    stones.dispose()
    waves.dispose()
    target.dispose()
  }
  material.addEventListener('dispose', dispose)
  const { reflect, prepare: renderReflection, advance } = reflection(water, !observeTiles)
  const patches = new Set<T.Mesh>()
  const frustum = new T.Frustum()
  const projScreen = new T.Matrix4()
  function hasVisiblePatch(camera: T.Camera) {
    if (!patches.size) return false
    frustum.setFromProjectionMatrix(
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    for (const patch of patches) {
      if (!patch.visible || !patch.parent?.visible) continue
      const sphere = patch.geometry.boundingSphere
      if (!sphere || frustum.intersectsSphere(sphere)) return true
    }
    return false
  }
  // Render at renderStateStack depth 0 before the world pass so the mirror
  // shares renderState[0] (preventing lights.state.version program thrash) and
  // avoids breaking out of the MSAA HDR world render target mid-pass.
  function prepare(renderer: T.WebGLRenderer, targetScene: T.Scene, camera: T.Camera) {
    if (!hasVisiblePatch(camera)) return
    renderReflection(renderer, targetScene, camera)
  }
  // Terrain owns each patch's visibility and lifetime. Existing grids and
  // subsequently streamed tiles both supply indexed, world-space biome data.
  function attach(tile: T.Object3D, prepared?: T.BufferGeometry | null) {
    if (!(tile instanceof T.Mesh) || !tile.geometry.hasAttribute('biome') || !tile.geometry.index)
      return
    if (tile.children.some((child) => child instanceof T.Mesh && child.material === material))
      return
    const geometry = prepared === undefined ? channelGeometry(tile.geometry, surface) : prepared
    if (!geometry) return
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const patch = new T.Mesh(geometry, material)
    patch.renderOrder = 3
    patch.matrixAutoUpdate = false
    patch.matrixWorldAutoUpdate = false
    patch.onBeforeRender = reflect
    patches.add(patch)
    tile.add(patch)
    tile.geometry.addEventListener('dispose', () => {
      patches.delete(patch)
      geometry.dispose()
    })
  }
  function added({ child }: { child: T.Object3D }) {
    attach(child)
  }
  scene.children.forEach(child => attach(child))
  if (observeTiles) scene.addEventListener('childadded', added)
  function update(time: number, eye?: T.Vector3, weather?: Atmosphere) {
    if (eye && weather) {
      sea.update(time, eye, weather)
      spray(eye, sea.wind.some(w => w.lengthSq() > 100))
    }
    advance()
    material.uniforms.time.value = time
    if (sun) material.uniforms.direct.value = sun.intensity / clear
  }
  return Object.assign(update, { attach, prepare })
}
