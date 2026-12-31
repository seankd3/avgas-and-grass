import * as T from 'three'
import { weatherBlend } from './glass'
import { airplaneSnow } from '../env/snowCover'
import { random } from '../land'
import type { Atmosphere } from './atmosphere'
import { rainMapLib } from './rainMap'
import { depthUniforms, sceneZ, softLayers } from './soft'
import { splashes } from './splashes'

// Wrap a world-locked volume around the observer. Only the origin and
// shutter displacement change on the CPU, even in a full snow squall.
export function precipitation(scene: T.Scene, weather: Atmosphere) {
  // Two drops in five fill a small box close round the eye. The rest are spread through a wide one,
  // each standing for a handful, so the fall thickens with distance until the fog takes over.
  const count = 80000,
    size = 90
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
  // The colour of the air, which fog takes too (skyDome). Falling snow and rain are lit by it from all round.
  const air = scene.background instanceof T.Color ? scene.background : new T.Color(1, 1, 1)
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
      air: { value: air },
      flash: { value: 0 },
      ...depthUniforms(),
    },
    vertexShader: `
      attribute vec4 seed;
      uniform vec3 offset, relative, light, air;
      uniform vec2 fallen, invRes;
      uniform float seconds, frozen, density, flash;
      varying vec2 xy;
      varying float opacity, vDepth;
      varying vec3 shade;
      flat varying vec4 lumps;
      ${rainMapLib}
      void main(){
        bool far=gl_InstanceID%5>1;
        vec3 span=far ? vec3(${size}.,${size / 2}.,${size}.) : vec3(${size / 3}.);
        // Large drops fall faster than small ones and each wanders in the gusts,
        // so neighbouring streaks never run in parallel lines.
        vec3 own=fract(seed.yzx*vec3(7.31,5.17,3.93));
        vec3 rain=vec3((own.x-.5)*.9,(.5-seed.w)*3.4,(own.z-.5)*.9);
        vec3 snow=vec3((own.x-.5)*1.5,(.5-seed.w)*.7,(own.z-.5)*1.5);
        vec3 drift=mix(rain,snow,frozen);
        vec3 p=mod(seed.xyz*span+offset+rain*fallen.x+snow*fallen.y,span)-.5*span;
        p.xz+=frozen*.32*sin(seconds*vec2(2.1,1.6)+seed.xz*423.);
        float r=length(p), out_=length(2.*p/span);
        vec3 eye=mat3(viewMatrix)*p;
        gl_Position=vec4(2.,2.,2.,1.);
        opacity=density*(far ? smoothstep(9.,17.,r) : smoothstep(1.15,2.,r))*(1.-smoothstep(.7,1.,out_));
        if(eye.z>-.25 || opacity<=.001) return;
        // Mostly fine, with a few big ones.
        float scale=.5+.9*seed.w*seed.w;
        vec3 motion=mat3(viewMatrix)*(relative+drift);
        // What a sixtieth of a second smears.
        vec2 trail=(motion.xy-motion.z*eye.xy/eye.z)*mix(.016,.012,frozen)*(.75+.5*own.y);
        float width=scale*mix(.003,.0125,frozen)*(far ? mix(3.2,4.4,frozen) : 1.);
        float reach=length(trail)*.5;
        // A drop smeared along a long path covers each point for less of the
        // exposure, so fast streaks thin out instead of drawing bright lines.
        float smear=sqrt((width+.05)/(width+max(.05,reach)));
        // Never thinner than a pixel, which would flicker. What is lost in width comes off the strength.
        float pixel=-eye.z*(invRes.y<.5 ? invRes.y : .001)/projectionMatrix[1][1];
        float drawn=max(width,1.2*pixel);
        opacity*=smear*pow(width/drawn,mix(.5,.25,frozen));
        // Showers hang in sheets that travel with the wind.
        float sheet=sin(6.2832*(2.*seed.x+seed.y+.35*sin(18.85*seed.z)));
        if(far) opacity*=1.+.45*sheet;
        // Against the sky a flake is a grey speck, for it is lit less than the cloud behind it. Lower
        // down it is lit from all sides, and stands out white on the trees. Rain gathers the sky.
        float up=smoothstep(-.05,.65,p.y/r);
        vec3 fog=light*air;
        fog=mix(fog,vec3(dot(fog,vec3(.3,.55,.15))),.6);
        shade=(fog+flash*vec3(.36,.41,.5))*mix(2.3,mix(1.45,.5,up)*(.76+.48*own.z),frozen);
        vec2 along=normalize(trail+vec2(.00001,0.));
        eye.xy+=along*position.y*(reach+drawn)+vec2(-along.y,along.x)*position.x*drawn;
        xy=position.xy;
        lumps=(vec4(own,fract(seed.w*61.7))-.5)*.3;
        vDepth=-eye.z;
        // Drops end on whatever they meet, and none are ever inside a room.
        if(wxBlocked(cameraPosition+p)<.5) gl_Position=projectionMatrix*vec4(eye,1.);
      }`,
    fragmentShader: `
      varying vec2 xy;
      varying float opacity, vDepth;
      varying vec3 shade;
      flat varying vec4 lumps;
      uniform float frozen;
      ${sceneZ}
      void main(){
        if(useSceneDepth>.5 && vDepth>sceneZ()+.05) discard;
        float line=(1.-xy.x*xy.x)*(1.-smoothstep(.35,1.,abs(xy.y)));
        // A flake is a clump of crystals: two and three lobes, each clump its own, some out of focus.
        float r=length(xy);
        vec2 n=xy/max(r,.001), two=vec2(n.x*n.x-n.y*n.y,2.*n.x*n.y);
        float rim=.72+dot(lumps.xy,two)+dot(lumps.zw,vec2(n.x*two.x-n.y*two.y,n.x*two.y+n.y*two.x));
        float clump=1.-smoothstep(rim*(.3+1.4*abs(lumps.x)),rim,r);
        gl_FragColor=vec4(shade,opacity*mix(.8*line,.95*clump,frozen));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const particles = new T.Mesh(geometry, material)
  particles.frustumCulled = false
  particles.renderOrder = 6
  scene.add(particles)
  const splash = splashes(scene, land, incident)
  const layers = softLayers(scene)
  layers.add(particles)
  let last = -1, airplane: T.Object3D | undefined
  const update = (camera: T.Camera) => {
    weather.shelters.update(camera.position)
    const { rain, snow } = weather.sample(camera.position)
    const amount = rain + snow
    splash(camera, weather.time, rain)
    particles.visible = amount > 0.002
    const dt = last < 0 ? 0 : weather.time - last
    last = weather.time
    airplane ??= scene.children.find(o => o.userData.aircraft)
    if (airplane) airplaneSnow.update(weather, !!weather.shelters.at(airplane.position), dt)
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
    material.uniforms.flash.value = weather.lightning.flash
    material.uniforms.density.value = Math.min(1, amount * 4)
    geometry.instanceCount = Math.min(count, Math.ceil(count * amount))
  }
  return Object.assign(update, { layers })
}
