import * as T from 'three'
import { rooms } from '../render/rooms'
import type { Atmosphere } from '../weather/atmosphere'
import { shadowSampling } from '../weather/cloudShadow'
import { airSurface, sunReached } from '../weather/fog'
import { depthUniforms, type SoftLayers } from '../weather/soft'
import { fires } from './flame'

// The light that dust, smoke, spray and loose snow stand in, and the haze between them and the eye.
// They are drawn over the finished picture (src/weather/soft.ts), so they are lit here, in the same
// units as the ground, and developed the way the camera develops the rest.

/** Weather as the world builds it, with the layers that are drawn last. */
export type Weather = Atmosphere & { layers?: SoftLayers }

const uniforms = {
  /** What a white surface sends back for each light, linear: facing the sun, the sky and the ground. */
  airSun: { value: new T.Color() },
  airSky: { value: new T.Color() },
  airEarth: { value: new T.Color() },
  /** Towards the sun or the moon. */
  airDir: { value: new T.Vector3(0, 1, 0) },
  /** The nearest open fire: where, and how bright, in scene units at a metre. */
  airFire: { value: new T.Vector4() },
  /** From the world into the airplane's own axes, for its shadow. */
  airPlane: { value: new T.Matrix4() },
}

export const air = {
  weather: undefined as Weather | undefined,
  eye: new T.Vector3(),
  /** Once a frame, after the sky has been lit. */
  update(root: T.Object3D, eye?: T.Vector3) {
    if (eye) air.eye.copy(eye)
    const { outside } = rooms, { brightest } = fires, { airSun, airSky, airEarth, airDir, airFire, airPlane } = uniforms
    airSun.value.copy(outside.sun).multiplyScalar(1 / Math.PI)
    // The sky's own picture lights things as well as the plain fill, by about two fifths as much.
    airSky.value.copy(outside.sky).multiplyScalar(1.4 / Math.PI)
    airEarth.value.copy(outside.ground).multiplyScalar(1.4 / Math.PI)
    airDir.value.copy(outside.direction)
    const { x, y, z } = brightest.at
    airFire.value.set(x, y, z, brightest.candela / Math.PI)
    root.updateWorldMatrix(false, false)
    airPlane.value.copy(root.matrixWorld).invert()
  },
  /** Draw a pool with the other soft layers where there are any. Returns how to take it out again. */
  join(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
    mesh.renderOrder = 6
    return air.weather?.layers?.add(mesh)
  },
}

/** `fog` has the world bind its sky and shadow maps to the material (src/weather/sky.ts). */
export const airMaterial = {
  fog: true,
  transparent: true,
  depthWrite: false,
}
export const airUniforms = () => ({ ...uniforms, ...depthUniforms(), sheltered: { value: 0 } })

/**
 * For the vertex shader. Dust is soft, so one reading for each corner is enough. `airLight` leaves what
 * a white puff at `p` sends back of the sun, of the light from above and of the light from below, and
 * the air before it: what it adds, and what it lets through.
 */
export const airLib = /* glsl */ `
  uniform vec3 airSun, airSky, airEarth, airDir;
  uniform vec4 airFire;
  uniform mat4 airPlane;
  uniform float sheltered;
  varying vec3 vSun, vAbove, vBelow;
  varying vec4 vHaze;
  ${airSurface}
  ${shadowSampling}
  ${sunReached}
  // The wing and the body of the airplane between a point and the sun.
  float airUnderWing(vec3 p){
    vec3 at=(airPlane*vec4(p,1.)).xyz, to=mat3(airPlane)*airDir;
    if(to.y<.05) return 1.;
    float up=(1.05-at.y)/to.y, side=(-.1-at.y)/to.y;
    vec3 wing=at+to*up, body=at+to*side;
    float shade=up>0. ? (1.-smoothstep(5.1,5.6,abs(wing.x)))*(1.-smoothstep(.55,1.05,abs(wing.z+.25))) : 0.;
    if(side>0.) shade=max(shade,(1.-smoothstep(.2,.6,abs(body.x)))*smoothstep(-2.4,-1.8,body.z)*(1.-smoothstep(1.,4.8,body.z)));
    return 1.-.9*shade;
  }
  void airLight(vec3 p,float forward){
    vec3 ray=p-cameraPosition;
    float away=max(.001,length(ray));
    vec3 d=ray/away;
    float reach=sheltered>.5 ? .06 : wxDirect(p)*airUnderWing(p);
    // Fine dust, drops and flakes throw most light on the way it was going.
    vSun=airSun*reach*(1.+forward*pow(max(0.,dot(d,airDir)),5.));
    vec3 fire=airFire.xyz-p;
    vec3 glow=vec3(1.,.42,.13)*airFire.w/(.35+dot(fire,fire));
    vAbove=airSky+.35*glow;
    vBelow=airEarth+glow;
    vHaze=vec4(0.,0.,0.,1.);
    if(away>4.){
      vec4 between=wxIntegrate(vec3(0.),d,away);
      float far=smoothstep(4.,9.,away);
      vHaze=vec4(between.rgb*far,mix(1.,between.a,far));
    }
  }
`

/** For the fragment shader, to turn linear light into the picture: the camera's own grade (render/post/camera.ts). */
export const developed = /* glsl */ `
  vec3 graded(vec3 c){
    float y=dot(c,vec3(.25,.625,.125));
    c=mix(vec3(y),c,mix(.98,1.09,smoothstep(.018,.24,y)));
    return c*mix(vec3(.93,.955,.99),vec3(1.075,1.02,.945),smoothstep(.05,.6,y));
  }
  vec4 develop(vec3 c,float a){
    #ifdef TONE_MAPPING
      c=toneMapping(graded(c));
    #endif
    return vec4(c,a);
  }
`
