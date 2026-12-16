import * as T from 'three'
import { random } from '../land'

// A tile of combed underfur. Colour, slope and roughness come from the
// same fibres so a glint moves across the light tips as the head turns.
export function undercoat() {
  const size = 128, rng = random(928)
  const height = new Float32Array(size * size)
  for (let i = 0; i < height.length; i++) height[i] = rng()
  const at = (x: number, y: number) => height[(x & 127) + (y & 127) * size]
  for (let i = 0; i < 3; i++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        height[y * size + x] = (at(x, y - 1) + at(x, y) + at(x, y + 1)) / 3

  function texture(kind: 'colour' | 'normal' | 'roughness') {
    const data = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = (x + y * size) * 4
        const value = kind === 'roughness' ? 250 - 65 * at(x, y) : 98 + 217 * at(x, y)
        data[i] = data[i + 1] = data[i + 2] = value
        if (kind === 'normal') {
          data[i] = 128 + (at(x - 1, y) - at(x + 1, y)) * 141
          data[i + 1] = 128 + (at(x, y - 1) - at(x, y + 1)) * 141
          data[i + 2] = 250
        }
        data[i + 3] = 255
      }
    const map = new T.DataTexture(new Uint8Array(data.buffer), size, size)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.needsUpdate = true
    return map
  }

  const map = texture('colour'), normalMap = texture('normal'), roughnessMap = texture('roughness')
  const material = new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, map, normalMap, roughnessMap,
    normalScale: new T.Vector2(0.52, 0.52),
  })
  const exposure = new T.Vector2()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dogWeather = { value: exposure }
    const gloss = 'varying float dogGloss;\n'
    shader.vertexShader = gloss + 'attribute vec2 surface;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n dogGloss=surface.x;')
    shader.fragmentShader = gloss + 'uniform vec2 dogWeather;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float fur=1.-smoothstep(.03,.26,dogGloss);
        float top=inverseTransformDirection(normalize(vNormal),viewMatrix).y;
        float dust=dogWeather.y*fur*smoothstep(.38,.94,top)*smoothstep(.66,.99,sampledDiffuseColor.r);
        diffuseColor.rgb *= 1.-.52*dogWeather.x*fur;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.81,.86,.92),dust*.78);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,.11,max(dogGloss,dogWeather.x*fur*.53));
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        normal=normalize(mix(normal,normalize(vNormal),dogGloss));
      `)
  }
  return {
    material, exposure,
    dispose() {
      material.dispose()
      map.dispose()
      normalMap.dispose()
      roughnessMap.dispose()
    },
  }
}
