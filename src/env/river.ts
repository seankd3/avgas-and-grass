import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { channelGeometry } from './water/channel'
import { vertexShader, fragmentShader } from './water/shader'
import { gravel, waveSlopes } from './water/textures'
import { sunlight } from './weather'

export function glacialRiver(
  scene: T.Scene,
  field: T.Texture,
  surface: (x: number, z: number) => number,
  observeTiles = true,
) {
  const water = new Reflector(new T.BufferGeometry(), {
    textureWidth: 768,
    textureHeight: 432,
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
  function dispose() {
    material.removeEventListener('dispose', dispose)
    scene.removeEventListener('childadded', added)
    stones.dispose()
    waves.dispose()
    target.dispose()
  }
  material.addEventListener('dispose', dispose)
  // The projected texture is locked to the world. Reuse it between updates
  // while the view is steady. Ripples and Fresnel still animate every frame.
  const last = new T.Vector3()
  const rotation = new T.Quaternion()
  let renderedAt = -Infinity
  let projectionScale = 0
  const reflect: T.Mesh['onBeforeRender'] = function (renderer, scene, camera, geometry, _, group) {
    const now = performance.now()
    if (
      now - renderedAt < 85 &&
      Math.abs(camera.projectionMatrix.elements[5] - projectionScale) < 0.035 &&
      last.distanceToSquared(camera.position) < 12 &&
      Math.abs(rotation.dot(camera.quaternion)) > 0.9995
    )
      return
    // All patches share this single sea-level mirror. Exclude the entire
    // material from its pass, including tiles outside the pilot's frustum.
    material.visible = false
    try {
      water.onBeforeRender(renderer, scene, camera, geometry, material, group)
    } finally {
      material.visible = true
    }
    last.copy(camera.position)
    rotation.copy(camera.quaternion)
    projectionScale = camera.projectionMatrix.elements[5]
    renderedAt = performance.now()
  }
  // Terrain owns each patch's visibility and lifetime. Existing grids and
  // subsequently streamed tiles both supply indexed, world-space biome data.
  function attach(tile: T.Object3D) {
    if (!(tile instanceof T.Mesh) || !tile.geometry.hasAttribute('biome') || !tile.geometry.index)
      return
    if (tile.children.some((child) => child instanceof T.Mesh && child.material === material))
      return
    const geometry = channelGeometry(tile.geometry, surface)
    if (!geometry) return
    const patch = new T.Mesh(geometry, material)
    patch.renderOrder = 3
    patch.onBeforeRender = reflect
    tile.add(patch)
    tile.geometry.addEventListener('dispose', () => geometry.dispose())
  }
  function added({ child }: { child: T.Object3D }) {
    attach(child)
  }
  scene.children.forEach(attach)
  if (observeTiles) scene.addEventListener('childadded', added)
  function update(time: number) {
    material.uniforms.time.value = time
    if (sun) material.uniforms.direct.value = sun.intensity / clear
  }
  return Object.assign(update, { attach })
}
