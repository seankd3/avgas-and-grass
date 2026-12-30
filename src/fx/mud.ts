import * as T from 'three'
import type { Plane } from '../flight'
import { clamp, random, smooth } from '../land'
import { compile } from '../sim/parts/compile'
import type { Atmosphere } from '../weather/atmosphere'
import { pool } from './particles'

/** What mud is on, 0 clean to 1 caked. The weather keeps it with the ice and the film (Atmosphere.carry). */
export type Muddied = Pick<Atmosphere, 'mudWheels' | 'mudBody' | 'mudGlass' | 'mudBoots'>
type Rolling = Pick<Plane, 'going' | 'sunk' | 'wheelContacts'>
type Air = Muddied & { localRain: number; conditions: Pick<Atmosphere['conditions'], 'temp'> }

/** How much mud a wheel is wading through, 0 to 1. */
export const mire = (p: Rolling, i: number) => {
  const on = p.wheelContacts[i]
  return on.load > 0 && !(on.water > 0) && !(p.going[i].fresh > 0.02) ? p.going[i].soak * smooth(0.004, 0.04, p.sunk[i]) : 0
}

/** One physics step of mud coming on and going off. `speed` is the airspeed, m/s. */
export function soil(on: Air, p: Rolling, speed: number, dt: number) {
  for (let i = 0; i < 2; i++) {
    const wheel = p.wheelContacts[i], v = wheel.speed
    const thrown = 0.5 * mire(p, i)
    if (thrown > 0 && v > 0.1) {
      // The tyres are coated in a couple of turns. What they throw reaches higher the faster they turn.
      on.mudWheels += dt * thrown * 0.6 * smooth(0, 5, v) * (1 - on.mudWheels)
      on.mudBody += dt * thrown * 0.14 * smooth(1.5, 14, v) * (1 - on.mudBody)
      on.mudGlass += dt * thrown * 0.1 * smooth(5, 17, v) * (1 - on.mudGlass)
    } else if (wheel.load > 0 && v > 0.3) {
      // Water sluices it off, and rolling through clean snow scrubs the tyres.
      if (wheel.water > 0.02) {
        on.mudWheels -= dt * 0.18 * smooth(0, 6, v) * on.mudWheels
        on.mudBody -= dt * 0.05 * smooth(2, 12, v) * on.mudBody
      } else if (wheel.snow > 0.02) on.mudWheels -= dt * 0.05 * smooth(0, 6, v) * on.mudWheels
    }
  }
  // Rain works down the glass and the skin, faster with the wind behind it. Dry mud only flakes off, over an hour or so.
  const rain = on.conditions.temp > 0 ? clamp(on.localRain) : 0, wash = rain * (0.004 + 0.02 * smooth(5, 40, speed)), flake = 0.0003
  on.mudGlass *= 1 - dt * (4 * wash + flake)
  on.mudBody *= 1 - dt * (0.6 * wash + flake)
  on.mudWheels *= 1 - dt * (wash + flake)
  on.mudBoots *= 1 - dt * (rain * 0.004 + flake)
}

/** One step on foot: mud sticks to the boots, and snow, wading and clean ground take it off again. */
export function muddyBoots(on: Muddied, ground: { soak: number; fresh: number }, sunk: number, depth: number) {
  if (depth > 0.03) on.mudBoots *= 0.8
  else if (ground.fresh > 0.02) on.mudBoots *= 0.93
  else if (ground.soak > 0.15) on.mudBoots += 0.16 * ground.soak * smooth(0.002, 0.03, sunk) * (1 - on.mudBoots)
  else on.mudBoots *= 0.99
}

/**
 * Where thrown mud lands on the airframe, for the lit airplane shaders in src/weather/sky.ts. It works
 * in the airplane's own axes, so the batches and moving parts need nothing of their own.
 */
const { track, main, radius } = compile('Tundra').gear
/** A number the shader can subtract, whatever its sign. */
const metres = (n: number) => `(${n.toFixed(3)})`
const axle = { out: track, up: main[1], aft: -main[0], radius }
export const mudLib = /* glsl */ `
  uniform vec2 wxMud; // wheels and legs, belly and wings
  uniform mat4 wxMudFrame;
  // Clods, splats and spray at one place in the noise.
  vec3 mudField(vec2 st,vec2 dx,vec2 dy){
    return vec3(textureGrad(wxField,st,dx,dy).b,textureGrad(wxField,st*3.1+.37,dx*3.1,dy*3.1).b,textureGrad(wxField,st*9.7+.71,dx*9.7,dy*9.7).b);
  }
  // Cover, how thick it lies and how fine the noise is there. at and n are in the airplane's axes: right, up, aft.
  vec3 mudOn(vec3 at,vec3 n,vec2 tread,vec3 atX,vec3 atY,vec2 treadX,vec2 treadY){
    vec2 hub=vec2(at.y-${metres(axle.up)},at.z-${metres(axle.aft)});
    float out_=abs(at.x), r=length(hub);
    float tyre=(1.-smoothstep(${metres(axle.radius)},${metres(axle.radius + 0.08)},r))*smoothstep(${metres(axle.out - 0.4)},${metres(axle.out - 0.22)},out_)*(1.-smoothstep(${metres(axle.out + 0.3)},${metres(axle.out + 0.4)},out_));
    // The legs, the lower struts and the belly between them, heaviest close to the wheels.
    float leg=(1.-tyre)*(1.-smoothstep(.35,1.05,length(vec3(max(0.,out_-${metres(axle.out)}),hub))))*smoothstep(-.05,-.42,at.y);
    // A fan behind each wheel: the underside first, thinning up the sides, back along the belly and out under the wing.
    float behind=smoothstep(${metres(axle.aft - 0.9)},${metres(axle.aft + 0.3)},at.z);
    float fan=behind*(1.-.75*smoothstep(1.2,4.6,at.z-${metres(axle.aft)}))*(1.-smoothstep(.55,2.3,abs(out_-${metres(axle.out)})));
    float under=smoothstep(.35,-.7,n.y);
    float low=smoothstep(.12,-.42,at.y);
    float splash=wxMud.y*fan*max(low*(.35+.65*under),.62*under);
    // The bare metal of the hub sheds most of it.
    float load=max(wxMud.x*max(tyre*mix(.4,1.,smoothstep(.1,.19,r)),.85*leg),splash);
    if(load<.004) return vec3(0.);
    // The tread carries its own mud round with it. On the airplane it is laid on from whichever side a face looks.
    vec3 mud;
    if(tyre>.5) mud=mudField(tread*.83,treadX*.83,treadY*.83);
    else {
      vec3 side=abs(n);
      side*=side; side*=side;
      side/=side.x+side.y+side.z;
      mud=vec3(0.);
      if(side.x>.04) mud+=side.x*mudField(at.zy*2.3,atX.zy*2.3,atY.zy*2.3);
      if(side.y>.04) mud+=side.y*mudField(at.xz*2.3+.3,atX.xz*2.3,atY.xz*2.3);
      if(side.z>.04) mud+=side.z*mudField(at.xy*2.3+.6,atX.xy*2.3,atY.xy*2.3);
    }
    // It builds up from nothing at a splat's edge to a crust in the middle.
    float laid=.46*mud.x+.34*mud.y+.2*mud.z-mix(.68,.36,load);
    float edge=mix(.02,.11,smoothstep(.35,.65,mud.x));
    float cover=smoothstep(0.,edge,laid), thick=smoothstep(0.,.2,laid);
    // Spray flies further than clods.
    float speck=smoothstep(.71-.2*load,.77-.2*load,.75*mud.z+.25*mud.y)*smoothstep(.01,.2,load);
    cover=max(cover,.9*speck);
    thick=max(thick,.16*speck);
    // A thin brown film dries between them, so nothing in the way of the spray stays clean.
    cover=max(cover,.6*smoothstep(.03,.8,load)*(.3+1.2*mud.y));
    return vec3(min(cover,1.),thick,mud.z);
  }
`
/** Goes in before the rain's film, so a wash of rain darkens the mud too. */
export const mudOnto = /* glsl */ `
  float wxCaked=0.;
  if(wxMud.x+wxMud.y>.004){
    mat3 frame=mat3(wxMudFrame);
    vec3 at=(cameraPosition-wxMudFrame[3].xyz+wxRay)*frame;
    #ifdef USE_MAP
      vec2 tread=vMapUv*vec2(2.7,.62);
    #else
      vec2 tread=vec2(0.);
    #endif
    vec3 mud=mudOn(at,inverseTransformDirection(normal,viewMatrix)*frame,tread,dFdx(at),dFdy(at),dFdx(tread),dFdy(tread));
    wxCaked=mud.x;
    // Wet and dark where it lies thick, pale where it has dried thin.
    vec3 earth=mix(vec3(.2,.148,.098),vec3(.062,.041,.025),smoothstep(.05,.75,mud.y))*(.72+.56*mud.z);
    diffuseColor.rgb=mix(diffuseColor.rgb,earth,.97*wxCaked);
    metalnessFactor*=1.-wxCaked;
    roughnessFactor=mix(roughnessFactor,mix(.95,.62,mud.y),wxCaked);
    // A few millimetres of it, for the light to catch.
    float high=.0045*mud.y*(.6+.8*mud.z);
    vec3 across=dFdx(-vViewPosition), up_=dFdy(-vViewPosition), r1=cross(up_,normal), r2=cross(normal,across);
    float det=dot(across,r1);
    vec3 lean=sign(det)*(dFdx(high)*r1+dFdy(high)*r2);
    normal=normalize(abs(det)*normal-lean*min(1.,abs(det)/max(length(lean),1e-12)));
  }
`

const muck = new T.Color(0x24170d)
/** Clods off the tread. Each flies its own arc, then lies where it lands as a flat dark splat. */
export function clods(scene: T.Scene) {
  const flying = pool(scene, 640, new T.ShaderMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    uniforms: { now: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 birth, motion, tint, shape;
      uniform float now;
      varying vec4 mud;
      varying vec2 lump;
      flat varying float own;
      void main(){
        float t=max(0.,now-birth.w);
        gl_Position=vec4(2.,2.,2.,1.);
        if(t>=motion.w) return;
        float seed=fract(float(gl_InstanceID)*.618034);
        float hit=(motion.y+sqrt(motion.y*motion.y+19.62*max(0.,birth.y-shape.w)))/9.81;
        float up=min(t,hit), down=smoothstep(0.,.05,t-hit);
        vec3 p=birth.xyz+motion.xyz*up;
        p.y=max(shape.w+.012,birth.y+up*(motion.y-4.905*up));
        // Lumpy in the air, and spread by the landing.
        float turn=6.283*seed+9.*seed*up;
        vec2 q=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*(position.xy*vec2(1.,.62+.38*seed));
        vec4 mvPosition=viewMatrix*vec4(p,1.);
        vec4 flatly=viewMatrix*vec4(p+shape.y*vec3(q.x,0.,q.y),1.);
        mvPosition.xy+=q*shape.x;
        mvPosition=mix(mvPosition,flatly,down);
        lump=position.xy;
        own=seed;
        mud=tint;
        mud.a*=(1.-smoothstep(.75,1.,t/motion.w))*smoothstep(.1,.3,-mvPosition.z);
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 mud;
      varying vec2 lump;
      flat varying float own;
      void main(){
        float a=atan(lump.y,lump.x);
        float rim=.72+.16*sin(3.*a+40.*own)+.12*sin(7.*a+90.*own);
        float r=length(lump);
        gl_FragColor=vec4(mud.rgb*(1.15-.4*r),mud.a*(1.-smoothstep(rim-.12,rim,r)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  const rng = random(551)
  let time = 0
  return {
    /** One clod from the back of the tread. `side` is away from the airplane, `speed` the wheel's. */
    fling(at: T.Vector3, now: number, aft: T.Vector3, right: T.Vector3, side: number, speed: number, ground: number) {
      const big = rng() ** 2, size = 0.014 + 0.036 * big, pace = clamp(speed / 20)
      const out = side * (0.2 + 1.9 * rng()) * (0.5 + pace), back = 0.8 - speed * (0.02 + 0.3 * rng())
      flying.add(at, now, aft.x * back + right.x * out, 1 + rng() * (1.6 + 6.2 * pace) * (1 - 0.35 * big), aft.z * back + right.z * out,
        5 + 5 * rng(), muck, 0.97, size, size * (1.7 + 1.6 * rng()), 0, ground)
      time = now
    },
    update: (now = time) => flying.update(now),
    reset: flying.reset,
    dispose: flying.dispose,
    mesh: flying.mesh,
  }
}
export type Clods = ReturnType<typeof clods>

/** Mud on the pilot's own boots, seen from the seat. The leather is the belt's too, so the boots get a skin of their own. */
export function bootMud(root: T.Object3D) {
  let skin: T.MeshStandardMaterial | undefined, clean = 0, shown = -1
  const pristine = new T.Color(), caked = new T.Color(0.3, 0.2, 0.12)
  return {
    update(amount: number) {
      if (Math.abs(amount - shown) < 0.02) return
      if (!skin && amount < 0.02) return
      if (!skin)
        for (const side of ['Left boot', 'Right boot'])
          root.getObjectByName(side)?.traverse((o) => {
            if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return
            if (!skin) {
              skin = o.material.clone()
              pristine.copy(skin.color)
              clean = skin.roughness
            }
            o.material = skin
          })
      if (!skin) return
      shown = amount
      skin.color.copy(pristine).lerp(caked, 0.85 * amount)
      skin.roughness = clean + (1 - clean) * amount
    },
  }
}
