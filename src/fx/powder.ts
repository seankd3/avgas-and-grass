import * as T from 'three'
import type { Plane } from '../flight'
import { clamp, random, smooth } from '../land'
import type { Atmosphere } from '../weather/atmosphere'
import { loosened } from '../weather/blowing'
import { weatherBlend } from '../weather/glass'
import { depthUniforms, sceneZ } from '../weather/soft'
import { pool } from './particles'

/** Puffs alive at once. Each is large, so a whiteout is a dozen of them deep, not hundreds. */
const count = 150
const white = new T.Color(0.95, 0.975, 1)

/** How much powder the propeller can lift from the ground around it, 0 to 1. Wet snow stays put. */
export const powdery = (fresh: number, temp: number) => smooth(0.008, 0.06, fresh) * (1 - smooth(-4, 1, temp))

/**
 * The white cloud a propeller blows out of loose snow. It rolls back past the tail. Standing at high
 * power it also climbs forward round the nose until nothing can be seen, and clears as the airplane
 * rolls out of it.
 */
export function powder(scene: T.Scene, weather: Atmosphere & { incident?: T.Color }, field: T.Texture) {
  const drift = new T.Vector3()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    uniforms: { ...depthUniforms(), now: { value: 0 }, field: { value: field }, drift: { value: drift }, light: { value: weather.incident ?? new T.Color(1, 1, 1) } },
    vertexShader: /* glsl */ `
      attribute vec4 birth, motion, tint, shape;
      uniform float now;
      uniform vec3 drift, light;
      varying vec2 xy, from;
      varying float opacity, size, vDepth;
      varying vec3 shade;
      void main(){
        float t=max(0.,now-birth.w), age=t/motion.w;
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
        vec4 eye=viewMatrix*vec4(p,1.);
        xy=position.xy;
        float a=6.283*seed+(seed-.5)*2.4*t;
        from=vec2(seed,seed*7.)+.17*mat2(cos(a),sin(a),-sin(a),cos(a))*xy;
        eye.xy+=xy*size;
        vDepth=-eye.z;
        // One that would cover the whole view hands over to the ones behind it.
        opacity=tint.a*smoothstep(0.,.12,age)*(1.-smoothstep(.45,1.,age))*smoothstep(.25,1.,vDepth/size);
        shade=tint.rgb*sqrt(clamp(light,vec3(0.),vec3(1.)));
        if(opacity>.004) gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D field;
      varying vec2 xy, from;
      varying float opacity, size, vDepth;
      varying vec3 shade;
      ${sceneZ}
      void main(){
        float d=dot(xy,xy);
        if(d>1.) discard;
        float n=texture2D(field,from).r;
        float a=opacity*(1.-smoothstep(.08,.6+.4*n,d))*(.35+1.1*n);
        // Thin where it meets the ground and the airplane, and lit from above.
        if(useSceneDepth>.5) a*=smoothstep(0.,.45*size,sceneZ()-vDepth);
        if(a<.004) discard;
        gl_FragColor=vec4(shade*(.9+.1*xy.y+.12*(n-.5)),min(a,1.));
      }`,
  })
  const puffs = pool(scene, count, material)
  puffs.mesh.renderOrder = 6
  const release = weather.layers?.add(puffs.mesh as T.Mesh<T.BufferGeometry, T.ShaderMaterial>)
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
      const ground = p.ground ? height : root.position.y - Math.max(0, p.agl)
      for (owed += dt * (10 + 30 * force); owed >= 1; owed--) {
        const around = rng() < 0.7 * cloud.hang, side = rng() * 2 - 1, back = rng()
        if (around) {
          // Rolls up off the ground ahead and to the sides, and hangs.
          at.copy(root.position).addScaledVector(aft, -6.5 + 7 * back).addScaledVector(right, side * 3.4)
          at.y = ground + 0.3
          puffs.add(at, time - rng() * dt, right.x * side * 1.6 - aft.x * 1.3 * (1 - back), 1 + 2 * rng(), right.z * side * 1.6 - aft.z * 1.3 * (1 - back),
            2.6 + 1.7 * rng(), white, 0.42 + 0.32 * cloud.hang, 0.6, 1.9 + 1.5 * rng(), 0, ground)
          continue
        }
        const speed = thrust * (5 + 9 * rng()) - p.groundSpeed * 0.12, out = side * (1.2 + 2.4 * rng())
        at.copy(root.position).addScaledVector(aft, -1 + 2.6 * back).addScaledVector(right, side * 1.1)
        at.y = ground + 0.12
        puffs.add(at, time - rng() * dt, aft.x * speed + right.x * out, (0.7 + 2.5 * rng()) * thrust, aft.z * speed + right.z * out,
          1.7 + 1.8 * rng(), white, 0.24 + 0.34 * force, 0.3, 1.3 + 2.2 * rng() * (0.5 + 0.5 * force), 0, ground)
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
