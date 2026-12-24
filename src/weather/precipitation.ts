import * as T from 'three'
import { weatherBlend } from './glass'
import { random } from '../land'
import type { Atmosphere } from './atmosphere'
import { rainMapLib } from './rainMap'
import { splashes } from './splashes'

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
  // Seconds spent falling as rain and as snow. Each drop's drift is a blend
  // of its rain and snow speeds, so a front that changes type mid-session
  // moves drops by the time spent in each, never by session age.
  const fallen = new T.Vector2()
  // The sky light the airframe sees. The world builder attaches it to the weather system.
  const incident = (weather as Atmosphere & { incident?: T.Color }).incident ?? new T.Color(1, 1, 1)
  const land = { ...weather.shelters.uniforms, ...weather.landing }
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: {
      ...land,
      offset: { value: travel },
      relative: { value: velocity },
      seconds: { value: 0 },
      fallen: { value: fallen },
      frozen: { value: 0 },
      density: { value: 0 },
      light: { value: incident },
      useSceneDepth: { value: 0 },
      sceneDepth: { value: null as T.DepthTexture | null },
      clipPlanes: { value: new T.Vector2(0.45, 17000) },
      invRes: { value: new T.Vector2(1, 1) },
    },
    vertexShader: `
      attribute vec4 seed;
      uniform vec3 offset, relative, light;
      uniform vec2 fallen;
      uniform float seconds, frozen, density;
      varying vec2 xy;
      varying float opacity, vDepth;
      varying vec3 shade;
      ${rainMapLib}
      void main(){
        const float span=${size}.;
        // Large drops fall faster than small ones and each wanders in the gusts,
        // so neighbouring streaks never run in parallel lines.
        vec3 own=fract(seed.yzx*vec3(7.31,5.17,3.93));
        vec3 rain=vec3((own.x-.5)*.9,(.5-seed.w)*3.4,(own.z-.5)*.9);
        vec3 snow=vec3((own.x-.5)*1.5,(.5-seed.w)*.7,(own.z-.5)*1.5);
        vec3 drift=mix(rain,snow,frozen);
        vec3 p=mod(seed.xyz*span+offset+rain*fallen.x+snow*fallen.y,span)-.5*span;
        p.xz+=frozen*.32*sin(seconds*vec2(2.1,1.6)+seed.xz*423.);
        float r=length(p);
        float scale=.48+seed.w*.85;
        vec3 eye=mat3(viewMatrix)*p;
        vec3 motion=mat3(viewMatrix)*(relative+drift);
        vec2 trail=(motion.xy-motion.z*eye.xy/min(-.1,eye.z))*mix(.011,.005,frozen)*(.75+.5*own.y);
        float width=scale*mix(.004,.018,frozen);
        float reach=length(trail)*.5;
        // A drop smeared along a long path covers each point for less of the
        // exposure, so fast streaks thin out instead of drawing bright lines.
        float smear=min(1.,sqrt((width+.05)/(width+reach)));
        float open=smoothstep(-.12,.2,p.y/max(r,.001));
        opacity=density*smoothstep(1.15,2.,r)*(1.-smoothstep(11.,18.,r))*smear*mix(mix(.72,1.,open),1.,frozen);
        // Lit by the same sky as the airframe: dim under cloud, at dusk and at night.
        shade=sqrt(clamp(light,vec3(0.),vec3(1.)))*vec3(.88,.94,1.);
        vec2 along=normalize(trail+vec2(.00001,0.));
        eye.xy+=along*position.y*(reach+width)+vec2(-along.y,along.x)*position.x*width;
        xy=position.xy;
        vDepth=-eye.z;
        gl_Position=projectionMatrix*vec4(eye,1.);
        // Drops end on whatever they meet, and none are ever inside a room.
        if(eye.z>-.25 || opacity<=.001 || wxBlocked(cameraPosition+p)>.5) gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: `
      varying vec2 xy;
      varying float opacity, vDepth;
      varying vec3 shade;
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
        gl_FragColor=vec4(shade,a*opacity*mix(.47,.96,frozen));
      }`,
  })
  const particles = new T.Mesh(geometry, material)
  particles.frustumCulled = false
  particles.renderOrder = 6
  scene.add(particles)
  const splash = splashes(scene, land, incident)
  const deferredScene = new T.Scene()
  const deferredMesh = new T.Mesh(geometry, material)
  deferredMesh.frustumCulled = false
  deferredScene.add(deferredMesh)
  const drawBuf = new T.Vector2()
  let last = -1,
    active = false,
    deferred = false
  const update = (camera: T.Camera) => {
    weather.shelters.update(camera.position)
    const { rain, snow } = weather.sample(camera.position)
    const amount = rain + snow
    active = amount > 0.002
    splash(camera, weather.time, rain)
    particles.visible = active && !deferred
    const dt = last < 0 ? 0 : weather.time - last
    last = weather.time
    const frozen = snow / Math.max(0.001, amount)
    fallen.x += dt * (1 - frozen)
    fallen.y += dt * frozen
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
