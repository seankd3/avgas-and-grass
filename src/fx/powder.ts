import * as T from 'three'
import type { Plane } from '../flight'
import { clamp, random, smooth } from '../land'
import type { Atmosphere } from '../weather/atmosphere'
import { loosened } from '../weather/blowing'
import { sceneZ } from '../weather/soft'
import { air, airLib, airMaterial, airUniforms, developed } from './air'
import { pool } from './particles'

/** Puffs alive at once. Each is large, so a whiteout is a dozen of them deep, not hundreds. */
const count = 150
const white = new T.Color(0.82, 0.89, 0.97)

/** How much powder the propeller can lift from the ground around it, 0 to 1. Wet snow stays put. */
export const powdery = (fresh: number, temp: number) => smooth(0.008, 0.06, fresh) * (1 - smooth(-4, 1, temp))

/**
 * The white cloud a propeller blows out of loose snow. It rolls back past the tail. Standing at high
 * power it also climbs forward round the nose until nothing can be seen, and clears as the airplane
 * rolls out of it.
 */
export function powder(scene: T.Scene, weather: Atmosphere, field: T.Texture) {
  const drift = new T.Vector3(), heart = new T.Vector3()
  const material = new T.ShaderMaterial({
    ...airMaterial,
    uniforms: { ...airUniforms(), now: { value: 0 }, field: { value: field }, drift: { value: drift }, /** The middle of the cloud. */ heart: { value: heart } },
    vertexShader: /* glsl */ `
      attribute vec4 birth, motion, tint, shape;
      uniform float now;
      uniform vec3 drift, heart;
      varying vec2 xy;
      varying vec4 from;
      varying float opacity, size, vDepth, vHigh;
      varying vec3 toward;
      ${airLib}
      void main(){
        float t=max(0.,now-birth.w), age=t/motion.w;
        vec4 mvPosition=vec4(0.,0.,1.,1.);
        gl_Position=vec4(2.,2.,2.,1.);
        opacity=0.;
        if(age>=1.) return;
        float seed=fract(float(gl_InstanceID)*.618034+birth.w);
        // The blast dies off with distance and the wind takes over.
        float travel=(1.-exp(-1.15*t))/1.15;
        vec3 p=birth.xyz+motion.xyz*travel;
        p.xz+=drift.xz*.8*(t-travel);
        size=shape.x+shape.y*(1.-exp(-1.7*t));
        // Each puff turns over as it goes, up the front and down the back.
        float turn=6.283*seed+2.6*travel;
        p.y+=.22*size*sin(turn);
        p.y=max(p.y,shape.w+.34*size);
        mvPosition=viewMatrix*vec4(p,1.);
        xy=position.xy;
        float a=6.283*seed+(seed-.5)*2.4*t;
        vec2 at=mat2(cos(a),sin(a),-sin(a),cos(a))*xy;
        from=vec4(vec2(seed,seed*7.)+.17*at,vec2(seed*5.,seed)+.47*at+vec2(.07,.12)*t);
        // Fast powder is drawn out along the blast.
        vec2 v=(mat3(viewMatrix)*motion.xyz).xy*exp(-1.15*t);
        float pace=length(v);
        vec2 along=pace>.2 ? v/pace : vec2(0.,1.), across=vec2(along.y,-along.x);
        vec2 out_=(across*xy.x+along*xy.y*(1.+min(1.2,.1*pace)))*size;
        mvPosition.xy+=out_;
        // How far above the ground this corner stands.
        vHigh=p.y-shape.w+dot(viewMatrix[1].xy,out_);
        vDepth=-mvPosition.z;
        // One that would cover the whole view hands over to the ones behind it.
        opacity=tint.a*smoothstep(0.,.12,age)*(1.-smoothstep(.45,1.,age))*smoothstep(.25,1.,vDepth/size);
        if(opacity<=.004) return;
        vec3 beam=mat3(viewMatrix)*airDir;
        toward=vec3(dot(beam.xy,across),dot(beam.xy,along),beam.z);
        airLight(p,1.6);
        // The side towards the sun shades the rest of the cloud, and its own shadow is blue with sky.
        vSun*=mix(.25,1.,smoothstep(-4.,3.,dot(p-heart,airDir)));
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D field;
      varying vec2 xy;
      varying vec4 from, vHaze;
      varying float opacity, size, vDepth, vHigh;
      varying vec3 toward, vSun, vAbove, vBelow;
      ${sceneZ}
      ${developed}
      void main(){
        float d=dot(xy,xy);
        if(d>1.) discard;
        float n=texture2D(field,from.xy).r, fine=texture2D(field,from.zw).r;
        float a=opacity*smoothstep(0.,.8,1.1*(1.-d)+1.1*(n-.5)+.5*(fine-.5)-.1)*(1.-smoothstep(.6,1.,d))*(.5+.8*n);
        // Thin where it meets the ground and the airplane.
        if(useSceneDepth>.5) a*=smoothstep(0.,.45*size,sceneZ()-vDepth);
        // Seen along flat ground that is a hard line, so it thins with its height as well.
        a*=smoothstep(0.,.34*size,vHigh);
        if(a<.004) discard;
        // Snow sends on nearly all the light it gets, so even the shaded side of the cloud is pale.
        float sun=clamp(.42+.28*dot(xy,toward.xy)+.12*toward.z+1.6*(n-texture2D(field,from.xy+.04*toward.xy).r),.08,1.);
        vec3 lit=${`vec3(${white.toArray().join(',')})`}*(vSun*sun+mix(vBelow,vAbove,.62+.22*xy.y+.3*(fine-.5)));
        gl_FragColor=develop(lit*vHaze.a+vHaze.rgb,min(a,1.));
        #include <colorspace_fragment>
      }`,
  })
  const puffs = pool(scene, count, material)
  const release = air.join(puffs.mesh)
  const rng = random(6217), at = new T.Vector3()
  const cloud = { /** How far the cloud has climbed round a standing airplane, 0 to 1. */ hang: 0 }
  let owed = 0
  function update(time: number, dt: number, p: Plane, root: T.Object3D, aft: T.Vector3, right: T.Vector3, thrust: number) {
    if (!(dt > 0)) return puffs.update(time)
    const height = root.position.y - (p.ground ? p.clearance : 0)
    let force = 0
    if (thrust > 0.05 && weather.lying.x > 0.008 && (p.ground || p.agl < 4)) {
      // The blast reaches metres around, far past the spot a standing wheel has packed for itself.
      const fresh = p.ground ? p.going[0].fresh : weather.lying.x
      const temp = weather.conditions.temp - 0.0065 * Math.max(0, root.position.y)
      force = powdery(fresh, temp) * loosened(weather.lain) * thrust ** 1.5 * (p.ground ? 1 : 1 - smooth(1.4, 4, p.agl))
    }
    // It takes a few seconds of standing still for the blast to stir up everything around.
    const fed = force * (1 - smooth(1.5, 7, p.groundSpeed)) * smooth(0.35, 0.8, thrust)
    cloud.hang += (fed - cloud.hang) * (1 - Math.exp(-dt / (fed > cloud.hang ? 3.2 : 1.3)))
    if (force > 0.02) {
      if (owed === 0) drift.copy(weather.wind)
      drift.lerp(weather.wind, 1 - Math.exp(-dt / 1.2))
      // It trails back with the blast, and gathers round the nose while the airplane stands.
      heart.copy(root.position).addScaledVector(aft, 1 + 6 * (1 - cloud.hang)).y += 0.4
      const ground = p.ground ? height : root.position.y - Math.max(0, p.agl)
      for (owed += dt * (10 + 30 * force); owed >= 1; owed--) {
        const around = rng() < 0.7 * cloud.hang, side = rng() * 2 - 1, back = rng()
        if (around) {
          // Rolls up off the ground ahead and to the sides, and hangs.
          at.copy(root.position).addScaledVector(aft, -6.5 + 7 * back).addScaledVector(right, side * 3.4)
          at.y = ground + 0.3
          puffs.add(at, time - rng() * dt, right.x * side * 1.6 - aft.x * 1.3 * (1 - back), 1 + 2 * rng(), right.z * side * 1.6 - aft.z * 1.3 * (1 - back),
            2.6 + 1.7 * rng(), white, 0.26 + 0.16 * cloud.hang, 0.6, 1.9 + 1.5 * rng(), 0, ground)
          continue
        }
        const speed = thrust * (5 + 9 * rng()) - p.groundSpeed * 0.12, out = side * (1.2 + 2.4 * rng())
        at.copy(root.position).addScaledVector(aft, -1 + 2.6 * back).addScaledVector(right, side * 1.1)
        at.y = ground + 0.12
        puffs.add(at, time - rng() * dt, aft.x * speed + right.x * out, (0.7 + 2.5 * rng()) * thrust, aft.z * speed + right.z * out,
          1.7 + 1.8 * rng(), white, 0.2 + 0.22 * force, 0.3, 1.3 + 2.2 * rng() * (0.5 + 0.5 * force), 0, ground)
      }
    } else owed = 0
    puffs.update(time)
  }
  function reset() {
    puffs.reset()
    cloud.hang = owed = 0
  }
  function dispose() {
    release?.()
    puffs.dispose()
  }
  return { update, reset, dispose, cloud, mesh: puffs.mesh }
}
