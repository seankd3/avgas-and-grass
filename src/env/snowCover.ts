import * as T from 'three'
import { smooth } from '../land'
import { size, trackUniforms, trenchLib } from '../fx/tracks/shader'
import { laying, lieAt, pitch, type Lie } from '../sim/lie'
import { canopyAt } from '../worldsim'

// What lies on and presses down everything that stands on the ground. The ground is drawn at one
// height and only coloured by the snow, so plants, logs and rocks are let down by the depth of it:
// short ones go under and tall ones poke through.

/** Points along each side of the square around the eye where the share of the snow is kept. */
const nodes = 48
/** How many points the square moves at a time, and the largest share of the snow anywhere. */
const stride = 6, most = 2.4
const shares = new T.DataTexture(new Uint8Array(nodes * nodes), nodes, nodes, T.RedFormat)
shares.magFilter = shares.minFilter = T.LinearFilter
shares.needsUpdate = true
export const snowUniforms = {
  snowShare: { value: shares },
  /** Corner x and z, one over the width, and the new snow lying, m. Without snow nothing is read. */
  snowFrame: { value: new T.Vector4(0, 0, 1 / (nodes * pitch), 0) },
}

const laid = { i: NaN, j: NaN, blowX: NaN, blowZ: NaN }, land: Lie = [0, 0, 0]
/** Once a frame. Works only while there is snow, when the eye has moved on or the wind has shifted it. */
export function laySnow(eye: { x: number; z: number }, { fresh, blowX, blowZ }: { fresh: number; blowX: number; blowZ: number }) {
  const frame = snowUniforms.snowFrame.value
  frame.w = fresh
  if (!(fresh > 0)) return
  const i = Math.round(eye.x / (stride * pitch)) * stride - nodes / 2, j = Math.round(eye.z / (stride * pitch)) * stride - nodes / 2
  if (i === laid.i && j === laid.j && Math.abs(blowX - laid.blowX) + Math.abs(blowZ - laid.blowZ) < 0.02) return
  Object.assign(laid, { i, j, blowX, blowZ })
  const data = shares.image.data as Uint8Array
  for (let v = 0; v < nodes; v++) for (let u = 0; u < nodes; u++) {
    const x = (i + u) * pitch, z = (j + v) * pitch
    const { share } = laying(lieAt(x, z, land), blowX, blowZ, canopyAt(x, z), 0)
    data[v * nodes + u] = Math.round((255 * share) / most)
  }
  shares.needsUpdate = true
  // Texels are read at their middles.
  frame.x = (i - 0.5) * pitch
  frame.y = (j - 0.5) * pitch
}

export const buryLib = /* glsl */ `
  uniform sampler2D snowShare;
  uniform vec4 snowFrame;
  float snowDepth(vec2 p){
    if(snowFrame.w<=0.) return 0.;
    vec2 uv = (p-snowFrame.xy)*snowFrame.z, edge = min(uv,1.-uv);
    return snowFrame.w*mix(1.,${most}*textureLod(snowShare,uv,0.).r,smoothstep(0.,.1,min(edge.x,edge.y)));
  }
`
/** Timber and stone keep a cap as thick as half the snow, so they go down by the rest, and never out of sight. */
export const sunkSolid = (share = '.5') => `min(.3,${share}*depth)`
/** Pebbles go right under. */
export const sunkStone = (span: string) => sunkSolid(`mix(1.,.5,smoothstep(.3,1.,${span}))`)

/** Lets a shader's vertices down into the snow. \`root\` is GLSL for a place on the ground, and \`drop\` for how far, given \`depth\`. */
export function buryShader(shader: T.WebGLProgramParametersWithUniforms, root: string, drop = 'depth') {
  Object.assign(shader.uniforms, snowUniforms)
  shader.vertexShader = buryLib + shader.vertexShader.replace('#include <project_vertex>', `
    #include <project_vertex>
    if(snowFrame.w>0.) {
      float depth = snowDepth((${root}).xz);
      mvPosition += viewMatrix*vec4(0.,-(${drop}),0.,0.);
      gl_Position = projectionMatrix*mvPosition;
    }
  `)
}
export function bury<M extends T.Material>(material: M, root: string, drop?: string) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    buryShader(shader, root, drop)
  }
  material.customProgramCacheKey = function () { return key.call(this) + '|bury' + (drop ?? '') }
  return material
}

export const trodUniforms = trackUniforms
/** For the vertex shader of whatever grows. Wheels and boots lay it along the mark for as long as the mark lasts. */
export const trodLib = trenchLib + /* glsl */ `
  // The fine square of marks, and the next one out beyond it.
  bool trodHeld(vec4 ring, vec2 uv){ return ring.w>0. && min(uv.x,uv.y)>.01 && max(uv.x,uv.y)<.99; }
  vec4 trodAt(vec2 p){
    vec4 ring = trackRing[0];
    vec2 uv = (p-ring.xy)*ring.z;
    if(trodHeld(ring,uv)) return textureLod(trackMask,vec3(uv,0.),0.);
    ring = trackRing[1];
    uv = (p-ring.xy)*ring.z;
    return trodHeld(ring,uv) ? textureLod(trackMask,vec3(uv,1.),0.) : vec4(0.);
  }
  float trodFlat(vec4 m){ return smoothstep(.02,.2,m.a+.5*m.r); }
  // The most that any part of a plant is pressed.
  float trodNear(vec2 p, float reach){
    if(trackRing[0].w+trackRing[1].w==0.) return 0.;
    // One blurred look at all of the ground within reach. Mostly there is nothing, and that is the end of it.
    bool fine = trodHeld(trackRing[0],(p-trackRing[0].xy)*trackRing[0].z);
    vec4 ring = fine ? trackRing[0] : trackRing[1];
    vec2 uv = (p-ring.xy)*ring.z;
    if(!trodHeld(ring,uv) || textureLod(trackMask,vec3(uv,fine ? 0. : 1.),log2(2.*reach*ring.z*${size}.))==vec4(0.)) return 0.;
    return max(trodFlat(trodAt(p)),max(
      max(trodFlat(trodAt(p+vec2(reach,0.))),trodFlat(trodAt(p-vec2(reach,0.)))),
      max(trodFlat(trodAt(p+vec2(0.,reach))),trodFlat(trodAt(p-vec2(0.,reach))))));
  }
  // The mask holds no direction. Look a foot out each way: a track goes on along itself and
  // stops to either side. A lone print has no way of its own.
  float trodAlong(vec2 p, vec2 d){ return trodFlat(trodAt(p+d))+trodFlat(trodAt(p-d)); }
  vec2 trodWay(vec2 p, vec2 own){
    float e = trodAlong(p,vec2(.3,0.))-trodAlong(p,vec2(0.,.3));
    float n = trodAlong(p,vec2(.21,.21))-trodAlong(p,vec2(.21,-.21));
    if(e*e+n*n<.05) return own;
    float way = .5*atan(n,e), s = sin(way+.52)<0. ? -1. : 1.;
    return vec2(s*cos(way),s*sin(way));
  }
`

/** Snow caught on the tips of what grows, for a vertex colour. */
export const tipSnow = (tip: string, root: string) =>
  `if(snowFrame.w>0.) vColor.rgb = mix(vColor.rgb,vec3(.8,.85,.9),.5*${tip}*smoothstep(0.,.06,snowDepth(${root})));`

/**
 * Snow lying on solid things: roofs, drums, logs and rocks. The weather pass (src/weather/sky.ts)
 * draws it on materials with \`userData.snowCap\`, which is GLSL for whether this pixel is solid.
 */
const capShape = /* glsl */ `
  // A dusting takes the flats. A hand's depth lies on all but the steep sides.
  float snowCap(float up, float depth, float rough){
    float edge = mix(.95,.5,smoothstep(.003,.1,depth))+.3*(rough-.5);
    return smoothstep(0.,.012,depth)*smoothstep(edge-.12,edge+.08,up);
  }
`
export const capLib = capShape + /* glsl */ `
  // Its colour, and how much of it there is.
  vec4 wxCap(vec3 at, float up){
    float depth = max(wxLying.x,.012*wxSnow);
    return vec4(vec3(.8,.85,.9)*(1.-.2*wxLain.y),up>.2 ? snowCap(up,depth,textureLod(wxField,at.xz*.37,0.).b) : 0.);
  }
`
/** Caps a lit shader just before its light is worked out. \`at\` is the world place to ask the roofs about, if any. */
export function capSurface(fragment: string, solid: string, at: string, roofs: boolean, standard: boolean) {
  const hook = standard ? '#include <lights_physical_fragment>' : '#include <lights_lambert_fragment>'
  return fragment.replace(hook, `
    if((wxLying.x>0. || wxSnow>0.) && (${solid})){
      vec4 cap=wxCap(${at},inverseTransformDirection(normal,viewMatrix).y);
      ${roofs ? `if(cap.a>0.) cap.a*=1.-wxRoofed(${at});` : ''}
      diffuseColor.rgb=mix(diffuseColor.rgb,cap.rgb,cap.a);
      ${standard ? 'roughnessFactor=mix(roughnessFactor,.88,cap.a); metalnessFactor*=1.-cap.a;' : ''}
    }
    ${hook}`)
}

type Fallen = { lying: { x: number }; slush: number; speed: number }
/** Snow lying on the airplane, m. It gathers while the airplane stands and goes with the wind of moving. */
export class Load {
  readonly uniform = { value: 0 }
  private ground = NaN
  update({ lying: { x: ground }, slush, speed }: Fallen, roofed: boolean, dt: number) {
    const still = 1 - smooth(3, 15, speed), caught = roofed ? 0 : still, was = this.ground
    let load = this.uniform.value
    // Whatever came down on the ground, over a minute or a night, came down on the airplane beside it,
    // unless it stood under a roof. What thaws there thaws here.
    if (ground > (was >= 0 ? was : 0)) load += caught * (ground - (was >= 0 ? was : 0))
    else if (ground < was) load *= ground / was
    this.ground = ground
    // Snow still falling dusts it before there is any depth to measure.
    load += Math.max(0, 0.014 * slush * caught - load) * (1 - Math.exp(-dt / 6))
    this.uniform.value = load * Math.exp((-dt * (1 - still)) / 2.5)
  }
}
export const airplaneSnow = new Load()

// The weather pass gives the outer paint the airplane's own axes for its mud (src/fx/mud.ts), so
// the snow keeps its place on the skin too. Paint drawn without that pass takes none.
const loadLib = /* glsl */ `
  #ifdef WX_CLOUD_LIGHT
    uniform float wxLoad;
    ${capShape}
  #endif
`
const loadOnto = /* glsl */ `
  float wxPowder=0.;
  #ifdef WX_CLOUD_LIGHT
    vec3 wxUp=inverseTransformDirection(normal,viewMatrix);
    if(wxLoad>.0005 && wxUp.y>.2){
      vec3 at=(cameraPosition-wxMudFrame[3].xyz+wxRay)*mat3(wxMudFrame);
      vec2 st=at.xz+vec2(.31,.57)*at.y;
      float lump=.6*textureLod(wxField,st*.61,0.).b+.4*textureLod(wxField,st*3.3,0.).b;
      // Smooth paint sheds what lies steep, however much falls.
      wxPowder=snowCap(wxUp.y,min(wxLoad,.045),.5+1.5*(lump-.5));
      // Thin at its edges, where the paint shows through, and duller there than in the middle.
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.8,.85,.9)*(.86+.28*lump),wxPowder);
      roughnessFactor=mix(roughnessFactor,.88,wxPowder);
      metalnessFactor*=1.-wxPowder;
    }
  #endif
`
/** Lets snow lie on an outer paint of the airplane, and on every paint later made from it. */
export function loaded<M extends T.MeshStandardMaterial>(paint: M): M {
  const { clone } = paint
  paint.onBeforeCompile = shader => {
    shader.uniforms.wxLoad = airplaneSnow.uniform
    shader.fragmentShader = loadLib + shader.fragmentShader.replace('#include <lights_physical_fragment>', `${loadOnto}
      #include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat*=1.-wxPowder;
      #endif`)
  }
  paint.customProgramCacheKey = () => 'snow-load'
  paint.clone = function () { return loaded(clone.call(this) as M) }
  return paint
}
