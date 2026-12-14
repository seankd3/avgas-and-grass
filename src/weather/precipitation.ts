import * as T from 'three'
import { weatherBlend } from './glass'
import { random } from '../land'
import type { Atmosphere } from './atmosphere'

// Wrap a world-locked volume around the observer. Only the origin and
// shutter displacement change on the CPU, even in a full snow squall.
export function precipitation(scene: T.Scene, weather: Atmosphere) {
  const count = 28000,
    size = 37
  const rng = random(481)
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const seeds = Float32Array.from({ length: count * 4 }, rng)
  geometry.setAttribute('seed', new T.InstancedBufferAttribute(seeds, 4))
  const center = new T.Vector3(),
    travel = new T.Vector3(),
    velocity = new T.Vector3()
  const relativeOrigin = new T.Vector3()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: {
      offset: { value: travel },
      relative: { value: velocity },
      seconds: { value: 0 },
      frozen: { value: 0 },
      density: { value: 0 },
      useSceneDepth: { value: 0 },
      sceneDepth: { value: null as T.DepthTexture | null },
      clipPlanes: { value: new T.Vector2(0.45, 17000) },
      invRes: { value: new T.Vector2(1, 1) },
    },
    vertexShader: `
      attribute vec4 seed;
      uniform vec3 offset, relative;
      uniform float seconds, frozen, density;
      varying vec2 xy;
      varying float opacity, vDepth;
      void main(){
        const float span=${size}.;
        vec3 p=mod(seed.xyz*span+offset,span)-.5*span;
        p.xz+=frozen*.32*sin(seconds*vec2(2.1,1.6)+seed.xz*423.);
        float r=length(p);
        float scale=.48+seed.w*.85;
        opacity=density*smoothstep(1.15,2.,r)*(1.-smoothstep(11.,18.,r));
        vec3 eye=mat3(viewMatrix)*p;
        vec3 motion=mat3(viewMatrix)*relative;
        vec2 trail=(motion.xy-motion.z*eye.xy/min(-.1,eye.z))*mix(.014,.005,frozen);
        float width=scale*mix(.004,.018,frozen);
        vec2 along=normalize(trail+vec2(.00001,0.));
        eye.xy+=along*position.y*(length(trail)*.5+width)+vec2(-along.y,along.x)*position.x*width;
        xy=position.xy;
        vDepth=-eye.z;
        gl_Position=projectionMatrix*vec4(eye,1.);
        if(eye.z>-.25 || opacity<=.001) gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: `
      varying vec2 xy;
      varying float opacity, vDepth;
      uniform float frozen, useSceneDepth;
      uniform sampler2D sceneDepth;
      uniform vec2 clipPlanes, invRes;
      void main(){
        if(useSceneDepth>.5){
          float d=texture2D(sceneDepth,gl_FragCoord.xy*invRes).r;
          float z=clipPlanes.x/mix(1.,clipPlanes.x/clipPlanes.y,d);
          if(vDepth>z+.05) discard;
        }
        float a=1.-smoothstep(.04,1.,dot(xy,xy));
        gl_FragColor=vec4(.88,.94,1.,a*opacity*mix(.47,.96,frozen));
      }`,
  })
  const particles = new T.Mesh(geometry, material)
  particles.frustumCulled = false
  particles.renderOrder = 6
  scene.add(particles)
  const deferredScene = new T.Scene()
  const deferredMesh = new T.Mesh(geometry, material)
  deferredMesh.frustumCulled = false
  deferredScene.add(deferredMesh)
  const drawBuf = new T.Vector2()
  let last = -1,
    active = false,
    deferred = false
  const update = (camera: T.Camera) => {
    const { rain, snow } = weather.sample(camera.position)
    const amount = rain + snow
    active = amount > 0.002
    particles.visible = active && !deferred
    const dt = last < 0 ? 0 : weather.time - last
    last = weather.time
    const frozen = snow / Math.max(0.001, amount)
    velocity.copy(weather.wind)
    velocity.y -= 9 - 7.6 * frozen
    travel.addScaledVector(velocity, dt)
    for (const k of ['x', 'y', 'z'] as const) travel[k] %= size
    if (dt > 0 && center.distanceTo(camera.position) < dt * 120)
      velocity.addScaledVector(center.sub(camera.position), 1 / dt)
    center.copy(camera.position)
    material.uniforms.offset.value = relativeOrigin.copy(travel).sub(center)
    material.uniforms.seconds.value = weather.time
    material.uniforms.frozen.value = frozen
    material.uniforms.density.value = Math.min(1, amount * 4)
    geometry.instanceCount = Math.min(count, Math.ceil(count * amount))
  }
  function setDeferred(next: boolean) {
    deferred = next
    particles.visible = active && !deferred
  }
  function renderDeferred(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depthTex: T.DepthTexture) {
    if (!active) return
    renderer.getDrawingBufferSize(drawBuf)
    material.uniforms.useSceneDepth.value = 1
    material.uniforms.sceneDepth.value = depthTex
    material.uniforms.clipPlanes.value.set(camera.near, camera.far)
    material.uniforms.invRes.value.set(1 / Math.max(1, drawBuf.x), 1 / Math.max(1, drawBuf.y))
    material.depthTest = false
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.render(deferredScene, camera)
    } finally {
      renderer.autoClear = prevClear
      material.depthTest = true
      material.uniforms.useSceneDepth.value = 0
    }
  }
  return Object.assign(update, { setDeferred, renderDeferred })
}
