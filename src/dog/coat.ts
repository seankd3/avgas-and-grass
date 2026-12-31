import * as T from 'three'
import { random } from '../land'

// A tile of combed underfur. Colour and roughness come from the same fibres.
export function undercoat() {
  const size = 128, rng = random(928)
  const height = new Float32Array(size * size)
  const index = (x: number, y: number) => (x & (size - 1)) + (y & (size - 1)) * size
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

  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.max(0, Math.min(255, 132 + 158 * height[i]))
    data[i * 4 + 1] = rng() * 255
    data[i * 4 + 3] = 255
  }
  const grain = new T.DataTexture(data, size, size)
  grain.wrapS = grain.wrapT = T.RepeatWrapping
  grain.generateMipmaps = true
  grain.minFilter = T.LinearMipmapLinearFilter
  grain.magFilter = T.LinearFilter
  grain.anisotropy = 4
  grain.needsUpdate = true

  const material = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide })
  const exposure = new T.Vector2()
  material.customProgramCacheKey = () => 'dog-coat'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dogWeather = { value: exposure }
    shader.uniforms.dogFibres = { value: grain }
    const varyings = 'varying vec2 dogGloss; varying vec3 dogAt; varying vec3 dogOut;\n'
    shader.vertexShader = varyings + 'attribute vec2 surface;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n dogGloss=surface; dogAt=position; dogOut=normal;')
    shader.fragmentShader = varyings + 'uniform vec2 dogWeather; uniform sampler2D dogFibres;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
        // Fibres run down and back over every part. Look at them from the side, from above and
        // along their length, and take whichever faces this bit of skin, so none is ever stretched.
        vec3 lie=vec3(dogAt.x,dot(dogAt.yz,vec2(.79,-.61)),dot(dogAt.yz,vec2(.61,.79)));
        vec3 facing=vec3(dogOut.x,dot(dogOut.yz,vec2(.79,-.61)),dot(dogOut.yz,vec2(.61,.79)));
        facing=pow(abs(facing),vec3(5.));
        facing/=facing.x+facing.y+facing.z+1.e-4;
        const vec2 fine=vec2(11.,4.6);
        vec2 dogGrain=facing.x*texture2D(dogFibres,lie.yz*fine).rg+facing.y*texture2D(dogFibres,lie.xz*fine).rg
          +facing.z*texture2D(dogFibres,lie.xy*fine).rg;
        float fur=1.-smoothstep(.03,.22,dogGloss.x);
        float cornea=smoothstep(.87,.99,dogGloss.x);
        // Leather and nose pores have no hair direction. Leave the iris
        // completely clear so it reflects the sky as the head rotates.
        float pores=1.+(dogGrain.g-.5)*.23*(1.-cornea);
        // A hair standing clear of the coat is a fibre itself, and has no others across it.
        dogGrain.r=mix(dogGrain.r,.74,smoothstep(0.,.05,dogGloss.y));
        diffuseColor.rgb*=mix(pores,.12+.95*dogGrain.r,fur);
      `)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float top=inverseTransformDirection(normalize(vNormal),viewMatrix).y;
        float dust=dogWeather.y*fur*smoothstep(.38,.94,top)*smoothstep(.66,.99,dogGrain.r);
        diffuseColor.rgb *= 1.-.52*dogWeather.x*fur;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.81,.86,.92),dust*.78);
      `)
      .replace('#include <roughnessmap_fragment>', `
        float hide=mix(.83,.085,dogGloss.x)*pores;
        float roughnessFactor=mix(hide,(1.05-.28*dogGrain.r)*(1.-.47*dogWeather.x),fur);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        // Each two-sided guard hair inherits the outward skin normal.
        normal=normalize(vNormal);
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
      grain.dispose()
    },
  }
}
