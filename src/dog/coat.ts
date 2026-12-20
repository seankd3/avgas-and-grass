import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import {
  attribute,
  float,
  Fn,
  max,
  mix,
  normalWorld,
  normalize,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec3,
  vertexColor,
} from 'three/tsl'
import { random } from '../land'

// Combed underfur tile: colour, slope, and roughness share the same fibres.
export function undercoat() {
  const size = 128
  const rng = random(928)
  const height = new Float32Array(size * size)
  for (let i = 0; i < height.length; i++) height[i] = rng()
  const at = (x: number, y: number) => height[(x & 127) + (y & 127) * size]
  for (let i = 0; i < 3; i++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        height[y * size + x] = (at(x, y - 1) + at(x, y) + at(x, y + 1)) / 3
      }
    }
  }

  function makeTex(kind: 'colour' | 'normal' | 'roughness') {
    const data = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) {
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
    }
    const map = new T.DataTexture(new Uint8Array(data.buffer), size, size)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.needsUpdate = true
    return map
  }

  const map = makeTex('colour')
  const normalMap = makeTex('normal')
  const roughnessMap = makeTex('roughness')
  const exposure = new T.Vector2()
  const uDogWeather = uniform(exposure)

  const vGloss = varying(float(0), 'vDogGloss')
  const mapTex = texture(map)
  const roughTex = texture(roughnessMap)

  const material = new MeshStandardNodeMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    map,
    normalMap,
    roughnessMap,
    normalScale: new T.Vector2(0.52, 0.52),
    fog: true,
  })

  material.positionNode = Fn(() => {
    vGloss.assign(attribute('surface', 'vec2').x)
    return positionLocal
  })()

  material.colorNode = Fn(() => {
    const sampled = mapTex.sample(uv())
    const col = vertexColor().rgb.mul(sampled.rgb)
    const fur = float(1).sub(smoothstep(float(0.03), float(0.26), vGloss))
    const top = normalize(normalWorld).y
    const dust = uDogWeather.y.mul(fur).mul(smoothstep(float(0.38), float(0.94), top)).mul(smoothstep(float(0.66), float(0.99), sampled.r))
    const wetCol = col.mul(float(1).sub(uDogWeather.x.mul(fur).mul(0.52)))
    return mix(wetCol, vec3(0.81, 0.86, 0.92), dust.mul(0.78))
  })()

  material.roughnessNode = Fn(() => {
    const baseR = roughTex.sample(uv()).g
    const fur = float(1).sub(smoothstep(float(0.03), float(0.26), vGloss))
    return mix(baseR, float(0.11), max(vGloss, uDogWeather.x.mul(fur).mul(0.53)))
  })()

  return {
    material,
    exposure,
    dispose() {
      material.dispose()
      map.dispose()
      normalMap.dispose()
      roughnessMap.dispose()
    },
  }
}
