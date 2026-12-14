import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'

// One periodic, mipmapped field for the sky, water and ground. RG store the
// local gradient, B the fractal height and A the fine grain of the aggregate.
export function surfaceNoise() {
  const size = 512
  const rng = random(4218)
  const field = new Float32Array(size * size)
  const bytes = new Uint8Array(size * size * 4)
  for (let n = 8; n <= size; n *= 2) {
    const grid = Float32Array.from({ length: n * n }, rng)
    const amplitude = 0.41 * (8 / n) ** 0.72
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size,
        row = Math.floor(v)
      const a = row * n,
        b = ((row + 1) % n) * n
      const fy = smooth(0, 1, v - row)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size,
          i = Math.floor(u),
          j = (i + 1) % n
        const fx = smooth(0, 1, u - i)
        const value = blend(
          blend(grid[a + i], grid[a + j], fx),
          blend(grid[b + i], grid[b + j], fx),
          fy,
        )
        field[y * size + x] += (value - 0.5) * amplitude
      }
    }
  }
  const at = (x: number, y: number) => field[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const dx = at(x + 2, y) - at(x - 2, y),
        dz = at(x, y + 2) - at(x, y - 2)
      bytes[i] = 255 * clamp(0.5 + dx * 7)
      bytes[i + 1] = 255 * clamp(0.5 + dz * 7)
      bytes[i + 2] = 255 * clamp(0.5 + field[i / 4])
      bytes[i + 3] = 255 * clamp(0.5 + (rng() - 0.5) * 0.76 + dx * 4 + dz * 2)
    }
  }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

export const sunlight = new T.Vector3(-1, 0.39, -0.58).normalize()

export function weather(scene: T.Scene, field: T.Texture) {
  scene.background = new T.Color(0xffe0bc)
  scene.fog = new T.FogExp2(0xa5bbcd, 0.00028)
  const sun = new T.DirectionalLight(0xffdcaa, 4.1)
  const hemi = new T.HemisphereLight(0xc3deff, 0xc0a591, 1.45)
  scene.add(sun, sun.target, hemi)
  sun.castShadow = true
  sun.shadow.mapSize.set(1536, 1536)
  Object.assign(sun.shadow.camera, {
    left: -43,
    right: 43,
    top: 43,
    bottom: -43,
    near: 1,
    far: 230,
  })
  sun.shadow.bias = -0.00013
  sun.shadow.normalBias = 0.024
  const sky = new T.Mesh(
    new T.SphereGeometry(14000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { sun: { value: sunlight }, field: { value: field } },
      vertexShader: `
      varying vec3 ray;
      void main(){
        ray = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
      }`,
      fragmentShader: `
      uniform vec3 sun;
      uniform sampler2D field;
      varying vec3 ray;
      void main(){
        vec3 d = normalize(ray);
        float h = max(0., d.y);
        float mu = max(0., dot(d, sun));
        vec3 horizon = mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35 + .65*mu);
        vec3 sky = mix(vec3(.036,.145,.34),vec3(.29,.54,.79),exp(-2.9*h));
        sky = mix(sky,horizon,exp(-7.2*h));
        sky += vec3(1.,.65,.32)*(.34*pow(mu,7.) + .64*pow(mu,80.));
        // Two cloud decks projected onto the sphere. Offset samples light
        // the edge facing the sun and leave a cool shadow under the core.
        vec2 uv = d.xz / (h+.046) * vec2(.084,.145) + cameraPosition.xz*.000045;
        float cirrus = texture2D(field,uv*vec2(.78,3.4)).b;
        sky = mix(sky,vec3(.98,.85,.73),.29*smoothstep(.5,.77,cirrus)*smoothstep(.09,.3,h));
        float vapour = texture2D(field,uv).b + .27*texture2D(field,uv*3.3).b;
        float shade = texture2D(field,uv+sun.xz*.014).b;
        vec3 cloud = mix(vec3(.41,.48,.59),vec3(1.15,.93,.71),smoothstep(.43,.74,vapour-shade*.26));
        sky = mix(sky,cloud,smoothstep(.665,.81,vapour)*smoothstep(.06,.21,h)*.91);
        sky += vec3(1.,.77,.46)*(.8*pow(mu,800.) + 2.*smoothstep(.999955,.999981,mu));
        gl_FragColor = vec4(sky,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = 5
  scene.add(sky)
  // main disposes scene materials when live play replaces this world.
  sky.material.addEventListener('dispose', () => {
    field.dispose()
    sun.shadow.dispose()
  })
  return (focus: T.Vector3) => {
    sun.position.copy(focus).addScaledVector(sunlight, 115)
    sun.target.position.copy(focus)
  }
}
