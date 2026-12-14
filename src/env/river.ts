import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { river, waterWidth } from '../land'
import { sunlight } from './weather'

export function glacialRiver(
  scene: T.Scene,
  field: T.Texture,
  surface: (x: number, z: number) => number,
) {
  // Follow the channel instead of shading a valley-wide quad. The bed depth
  // also accounts for the raised approach to Otter Bar and the headwaters.
  const position: number[] = [],
    flow: number[] = [],
    indices: number[] = []
  const cells = 24
  for (let z = -3650; z <= 1250; z += 5) {
    const center = river(z),
      width = waterWidth(z) + 15
    for (let i = 0; i <= cells; i++) {
      const offset = width * ((2 * i) / cells - 1),
        x = center + offset
      const a = position.length / 3,
        b = a - cells - 1
      position.push(x, -z, 0)
      flow.push(offset, -surface(x, z))
      if (i && b > 0) indices.push(a, b, b - 1, a, b - 1, a - 1)
    }
  }
  const bed = new T.BufferGeometry()
  bed.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  bed.setAttribute('flow', new T.Float32BufferAttribute(flow, 2))
  bed.setIndex(indices)
  const water = new Reflector(bed, {
    textureWidth: 512,
    textureHeight: 288,
    multisample: 0,
    shader: {
      name: 'Glacial river',
      uniforms: {
        tDiffuse: { value: null },
        color: { value: null },
        textureMatrix: { value: null },
      },
      vertexShader: `
        uniform mat4 textureMatrix;
        attribute vec2 flow;
        varying vec4 mirror;
        varying vec3 world;
        varying vec2 channel;
        void main(){
          world = (modelMatrix*vec4(position,1.)).xyz;
          mirror = textureMatrix*vec4(position,1.);
          channel = flow;
          gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse, field;
        uniform vec3 sun;
        uniform float time;
        varying vec3 world;
        varying vec4 mirror;
        varying vec2 channel;
        void main(){
          vec3 eye = cameraPosition-world;
          float dist = length(eye);
          vec3 view = normalize(eye);
          vec2 p = vec2(channel.x,world.z-time*1.62);
          vec4 swell = texture2D(field,p*vec2(.011,.008));
          vec4 eddy = texture2D(field,(world.xz+vec2(time*.41,-time*1.17))/26.);
          vec2 ripples = texture2D(field,p*vec2(.09,.16)).rg;
          vec2 tilt = (swell.rg-.5)*.16+(eddy.rg-.5)*.24+(ripples-.5)*.23;
          vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
          float fresnel = .035+.965*pow(1.-clamp(dot(view,n),0.,1.),5.);
          vec2 uv = mirror.xy/mirror.w+tilt*vec2(.115,.27);
          vec3 sky = texture2D(tDiffuse,clamp(uv,.001,.999)).rgb;
          float depth = max(channel.y,0.);
          float current = smoothstep(.25,.76,swell.b+.3*(eddy.b-.5));
          vec3 silt = mix(vec3(.016,.109,.123),vec3(.042,.234,.215),current);
          vec3 bed = mix(vec3(.26,.26,.164),silt,1.-exp(-depth*1.45));
          float foam = (1.-smoothstep(.01,.32,depth))*smoothstep(.47,.68,eddy.b+.19*(swell.a-.5));
          vec3 water = mix(bed,sky,fresnel);
          water = mix(water,vec3(.8,.86,.82),foam*.74);
          float spec = max(0.,dot(reflect(-sun,n),view));
          water += vec3(1.,.74,.41)*(1.8*pow(spec,600.)+.14*pow(spec,60.));
          gl_FragColor=vec4(mix(water,vec3(.4,.52,.62),1.-exp(-.00024*dist)),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  })
  water.renderOrder = 3
  water.rotation.x = -Math.PI / 2
  const material = water.material as T.ShaderMaterial
  material.uniforms.field = { value: field }
  material.uniforms.sun = { value: sunlight }
  material.uniforms.time = { value: 0 }
  material.addEventListener('dispose', () => water.getRenderTarget().dispose())
  // The projected texture is locked to the world. Reuse it between updates
  // while the view is steady. Ripples and Fresnel still animate every frame.
  const renderReflection = water.onBeforeRender
  const last = new T.Vector3()
  const rotation = new T.Quaternion()
  let renderedAt = -Infinity
  water.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
    const now = performance.now()
    if (
      now - renderedAt < 85 &&
      last.distanceToSquared(camera.position) < 12 &&
      Math.abs(rotation.dot(camera.quaternion)) > 0.9995
    )
      return
    renderReflection.call(water, renderer, scene, camera, geometry, material, group)
    last.copy(camera.position)
    rotation.copy(camera.quaternion)
    renderedAt = now
  }
  scene.add(water)
  return (time: number) => {
    material.uniforms.time.value = time
  }
}
