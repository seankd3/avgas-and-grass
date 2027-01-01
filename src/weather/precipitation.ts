import * as T from 'three'
import { weatherBlend } from './glass'
import { random } from '../land'
import type { Atmosphere } from './atmosphere'
import { rainMapLib } from './rainMap'
import { depthUniforms, sceneZ, softLayers } from './soft'
import { splashes } from './splashes'
import { rainSpeed, snowSpeed } from './fall'

const count = 28000, size = 37
// Each phase owns a stable set of drops. Changing the mix admits or
// retires particles at the tail without moving the ones already falling.
function fallLayer(weather: Atmosphere, light: T.Color, frozen: boolean) {
  const rng = random(frozen ? 482 : 481)
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const seeds = Float32Array.from({ length: count * 4 }, rng)
  geometry.setAttribute('seed', new T.InstancedBufferAttribute(seeds, 4))
  const travel = new T.Vector3()
  const offset = new T.Vector3(), relative = new T.Vector3()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: {
      ...weather.shelters.uniforms, ...weather.landing,
      offset: { value: offset },
      relative: { value: relative },
      seconds: { value: 0 },
      frozen: { value: +frozen },
      density: { value: 0 },
      light: { value: light },
      ...depthUniforms(),
    },
    vertexShader: `
      attribute vec4 seed;
      uniform vec3 offset, relative, light;
      uniform vec2 invRes;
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
        // Integer trips around the volume in 1024 s keep the loop
        // continuous without losing fine positions in a long session.
        vec3 drift=round(mix(rain,snow,frozen)*(1024./span))*(span/1024.);
        vec3 p=mod(seed.xyz*span+offset+drift*seconds,span)-.5*span;
        float face=1.;
        if(frozen>.5){
          vec2 rate=6.2831853/1024.*floor(vec2(270.,210.)+own.xy*135.);
          vec2 phase=rate*seconds+seed.xz*423.;
          float flutter=.09+.22*seed.w;
          p.xz+=flutter*sin(phase);
          drift.xz+=flutter*rate*cos(phase);
          face=.52+.48*abs(cos(phase.x+phase.y));
        }
        float r=length(p);
        float scale=.48+seed.w*.85;
        vec3 eye=mat3(viewMatrix)*p;
        vec3 motion=mat3(viewMatrix)*(relative+drift);
        vec2 trail=(motion.xy-motion.z*eye.xy/min(-.1,eye.z))*mix(.011,.005,frozen)*(.75+.5*own.y);
        // Preserve a thin drop's coverage instead of flashing in and out
        // when its projected width falls below a pixel.
        float radius=scale*mix(.004,.018*face,frozen);
        float width=max(radius,-1.25*eye.z*invRes.y/projectionMatrix[1][1]);
        float reach=length(trail)*.5;
        // A drop smeared along a long path covers each point for less of the
        // exposure, so fast streaks thin out instead of drawing bright lines.
        float smear=min(1.,sqrt((width+.05)/(width+reach)));
        float open=smoothstep(-.12,.2,p.y/max(r,.001));
        float coverage=radius/width*(radius+reach)/(width+reach);
        opacity=density*coverage*smoothstep(1.15,2.,r)*(1.-smoothstep(11.,18.,r))*smear*mix(mix(.72,1.,open),1.,frozen);
        // Lit by the same sky as the airframe: dim under cloud, at dusk and at night.
        shade=(.73+.27*face)*sqrt(clamp(light,vec3(0.),vec3(1.)))*vec3(.88,.94,1.);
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
      uniform float frozen;
      ${sceneZ}
      void main(){
        if(useSceneDepth>.5 && vDepth>sceneZ()+.05) discard;
        float a=1.-smoothstep(.04,1.,dot(xy,xy));
        gl_FragColor=vec4(shade,a*opacity*mix(.47,.96,frozen));
      }`,
  })
  const particles = new T.Mesh(geometry, material)
  particles.frustumCulled = false
  particles.renderOrder = 6
  particles.name = frozen ? 'snowflakes' : 'raindrops'
  // The deferred twin gets its pixel size from the depth pass. When
  // drawing directly, use the actual viewport (including offscreen views).
  const viewport = new T.Vector4()
  particles.onBeforeRender = renderer => {
    renderer.getCurrentViewport(viewport)
    material.uniforms.invRes.value.set(1 / Math.max(1, viewport.z), 1 / Math.max(1, viewport.w))
  }
  function step(instances: number, density: number, dt: number, seconds: number, wind: T.Vector3, observer: T.Vector3, eye: T.Vector3) {
    particles.visible = instances > 0
    geometry.instanceCount = instances
    relative.copy(wind)
    relative.y -= frozen ? snowSpeed : rainSpeed
    travel.addScaledVector(relative, dt)
    // Wrap near the origin before uploading. Subtracting a world-scale
    // position in the shader would round away millimetres of motion.
    for (const k of ['x', 'y', 'z'] as const) {
      travel[k] %= size
      offset[k] = (travel[k] - eye[k]) % size
    }
    relative.sub(observer)
    material.uniforms.seconds.value = seconds
    material.uniforms.density.value = density
  }
  return { particles, step }
}

// Wrap a world-locked volume around the observer. Rain and snow share the
// particle budget but retain their own fall speed, shape and shutter trail.
export function precipitation(scene: T.Scene, weather: Atmosphere) {
  const incident = (weather as Atmosphere & { incident?: T.Color }).incident ?? new T.Color(1, 1, 1)
  const layers = softLayers(scene)
  const drops = fallLayer(weather, incident, false), flakes = fallLayer(weather, incident, true)
  layers.add(drops.particles)
  layers.add(flakes.particles)
  const splash = splashes(scene, { ...weather.shelters.uniforms, ...weather.landing }, incident)
  const center = new T.Vector3(), wind = new T.Vector3(), observer = new T.Vector3()
  let last = -1, seconds = 0
  const update = (camera: T.Camera) => {
    const eye = camera.position
    weather.shelters.update(eye)
    const { rain, snow } = weather.sample(eye)
    splash(camera, weather.time, rain)
    const dt = last < 0 ? 0 : Math.max(0, weather.time - last)
    last = weather.time
    seconds = (seconds + dt) % 1024
    observer.set(0, 0, 0)
    if (dt > 0 && center.distanceTo(eye) < dt * 120) observer.subVectors(eye, center).divideScalar(dt)
    center.copy(eye)
    if (rain + snow > .002) weather.windAt(eye.x, eye.y, eye.z, weather.time, wind)
    else wind.set(0, 0, 0)
    const amount = rain + snow
    const total = amount > .002 ? Math.min(count, Math.ceil(count * amount)) : 0
    const wet = total ? Math.round(total * rain / amount) : 0
    const density = Math.min(1, amount * 4)
    drops.step(wet, density, dt, seconds, wind, observer, eye)
    flakes.step(total - wet, density, dt, seconds, wind, observer, eye)
  }
  return Object.assign(update, { layers })
}
