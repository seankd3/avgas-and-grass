import * as T from 'three'
import { random } from '../land'

// A tile of combed underfur. Colour, slope and roughness come from the
// same fibres so a glint moves across the light tips as the head turns.
export function undercoat() {
  const size = 128, rng = random(928)
  const height = new Float32Array(size * size)
  const index = (x: number, y: number) => (x & (size - 1)) + (y & (size - 1)) * size
  const at = (x: number, y: number) => height[index(x, y)]
  // Overlap tapered fibres in loose locks. Wrap both ends, including the
  // subpixel width, so the mip chain has no seam when it repeats on the back.
  height.fill(0.5)
  for (let i = 0; i < 4800; i++) {
    const x = rng() * size, y = Math.floor(rng() * size)
    const length = 5 + Math.floor(14 * rng()), value = rng() - 0.5
    const slope = 0.18 * Math.sin(8 * Math.PI * x / size) + 0.17 * (rng() - 0.5)
    for (let j = 0; j < length; j++) {
      const u = x + slope * j, k = Math.floor(u), f = u - k
      const v = value * Math.sin(Math.PI * j / length) * 0.5
      height[index(k, y + j)] += v * (1 - f)
      height[index(k + 1, y + j)] += v * f
    }
  }

  function texture(kind: 'colour' | 'normal' | 'roughness') {
    const data = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = (x + y * size) * 4
        const value = kind === 'roughness' ? 250 - 65 * at(x, y) : 132 + 158 * at(x, y)
        data[i] = data[i + 1] = data[i + 2] = value
        if (kind === 'colour') data[i + 1] = rng() * 255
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
      .replace('#include <map_fragment>', `
        vec2 dogGrain=texture2D(map,vMapUv).rg;
        float fur=1.-smoothstep(.03,.22,dogGloss);
        float cornea=smoothstep(.87,.99,dogGloss);
        // Leather and nose pores have no hair direction. Leave the iris
        // completely clear so it reflects the sky as the head rotates.
        float pores=1.+(dogGrain.g-.5)*.23*(1.-cornea);
        diffuseColor.rgb*=mix(pores,dogGrain.r,fur);
      `)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float top=inverseTransformDirection(normalize(vNormal),viewMatrix).y;
        float dust=dogWeather.y*fur*smoothstep(.38,.94,top)*smoothstep(.66,.99,dogGrain.r);
        diffuseColor.rgb *= 1.-.52*dogWeather.x*fur;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.81,.86,.92),dust*.78);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float hide=mix(.83,.085,dogGloss)*pores;
        roughnessFactor=mix(hide,roughnessFactor*(1.-.47*dogWeather.x),fur);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        // Each two-sided guard hair inherits the outward skin normal.
        normal=normalize(mix(normalize(vNormal),normal*faceDirection,fur));
      `)
      .replace('#include <opaque_fragment>', `
        float edge=1.-saturate(dot(normal,geometryViewDir));
        float fuzz=fur*edge*edge*(1.-.8*dogWeather.x);
        outgoingLight+=totalDiffuse*fuzz*(.24+.36*dogGrain.r);
        #include <opaque_fragment>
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
