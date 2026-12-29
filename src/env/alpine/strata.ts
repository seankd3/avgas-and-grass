import * as T from 'three'
import { fold, noise } from '../../land'
import { rockCode, rockSheet, type Rock } from './bedrock'

// How the bedrock is put together: beds one on another, cut across by two sets
// of joints. Worked out in space, never from a picture, so no slope stretches
// it and nothing repeats. The cliff mesh (cliff.ts) and the ground shader both
// read it, so a ledge is painted where a ledge stands.

/** Metres of rock to one cell of the coarsest cut. Each next cut is a quarter of it. */
const coarse = 54.8
export const cuts = [coarse, coarse / 4, coarse / 16, coarse / 64] as const

/**
 * How each kind looks: its colour against plain grey granite, the streaks it
 * shows to the metre, and how far its pieces come to rest from lying flat.
 */
export const looks: Record<Rock, { tone: readonly [number, number, number]; streaks: number; tumble: number }> = {
  0: { tone: [0.98, 0.88, 0.76], streaks: 4.5, tumble: 0.16 },
  1: { tone: [1.12, 1.09, 1.06], streaks: 0, tumble: 0.5 },
  2: { tone: [0.7, 0.78, 0.77], streaks: 13, tumble: 0.3 },
  3: { tone: [0.4, 0.375, 0.375], streaks: 0, tumble: 0.4 },
}
/** Metamorphic rock splits along this plane, and its streaks run in it. */
export const cleavage = new T.Vector3(0.12, 0.8, 0.59).normalize()

type Fabric = {
  /** Square to the beds, or to the cleavage. */
  bed: T.Vector3
  /** Which way the first joints run, in radians. */
  joint: number
  /** Block length, breadth and height, against the size of the cut. */
  block: readonly [number, number, number]
  /** Whether each bed breaks at its own joints (1) or shares them with the next (0). */
  bond: number
  /** How far beds stand proud of one another, and how far single blocks do. */
  ledge: number
  pluck: number
}
export const fabrics: Record<Rock, Fabric> = {
  // Beds of sediment: hard ones stand out as ledges over soft ones.
  0: { bed: new T.Vector3(0.12, 1, -0.08), joint: 0.45, block: [1.55, 1.2, 1], bond: 1, ledge: 1, pluck: 0.55 },
  // Granite splits on upright joints into tall blocks and buttresses.
  1: { bed: new T.Vector3(0.05, 1, 0.13), joint: 1.05, block: [0.72, 0.62, 1.5], bond: 0.35, ledge: 0.35, pluck: 1.1 },
  // Old rock cleaves into plates that lean the way their fallen pieces split.
  2: { bed: cleavage, joint: 0.1, block: [1.8, 1.15, 0.5], bond: 1, ledge: 0.8, pluck: 0.6 },
  // Lava cools into upright columns, one flow above another.
  3: { bed: new T.Vector3(-0.06, 1, 0.05), joint: 0.3, block: [0.27, 0.24, 1.35], bond: 0.15, ledge: 0.75, pluck: 0.6 },
}
const frames = Object.values(fabrics).map(f => {
  const up = f.bed.clone().normalize()
  const along = new T.Vector3(Math.cos(f.joint), 0, Math.sin(f.joint))
  along.addScaledVector(up, -along.dot(up)).normalize()
  return { up, along, across: new T.Vector3().crossVectors(up, along) }
})

/** The same whole-number dice as noise() in src/land.ts, which the shader can throw too. */
const dice = (a: number, b: number) => {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}
/** Cells of uneven width along a line: which one, then how far to its lower and upper end. */
function part(x: number, seed: number) {
  const k = Math.floor(x), edge = k + 0.7 * dice(k, seed)
  if (x < edge) return [k - 1, x - (k - 1 + 0.7 * dice(k - 1, seed)), edge - x] as const
  return [k, x - edge, k + 1 + 0.7 * dice(k + 1, seed) - x] as const
}
/** Joints and beds wander, or a whole mountain would look laid in brick. */
function wander(u: number, v: number, w: number) {
  const p = u / 47 + 0.013 * w, q = v / 47 - 0.011 * w, s = v / 13 - 0.041 * w, t = u / 13 + 0.047 * w
  const a = noise(p, q) - 0.5, b = noise(q + 17, p + 17) - 0.5, c = noise(s, t) - 0.5, d = noise(t + 29, s + 29) - 0.5
  return [18 * a + 7 * c, 18 * b + 7 * d, 4 * (a + b) + 2.5 * (c - d)] as const
}
/** Metres along the joints, across them and up through the beds. */
export function inRock(kind: Rock, x: number, y: number, z: number) {
  const { up, along, across } = frames[kind]
  const at = (v: T.Vector3) => v.x * x + v.y * y + v.z * z
  const u = at(along), v = at(across), w = at(up) + fold(x, z), [du, dv, dw] = wander(u, v, w)
  return [u + du, v + dv, w + dw] as const
}
/** How far the blocks of one cut stand proud at a place in the rock, about -1 to 1. */
export function proud(kind: Rock, cut: number, [u, v, w]: readonly [number, number, number]) {
  const f = fabrics[kind], size = cuts[cut], seed = 40 * cut
  const [length, breadth, height] = f.block.map(n => n * size)
  const [k, kLow, kHigh] = part(w / height, seed)
  const slip = f.bond * 7 * dice(k, seed + 1)
  const [j, jLow, jHigh] = part(v / breadth + slip, seed + 3)
  // The second joints end against the first, so no two rows line up.
  const [i, iLow, iHigh] = part(u / length + slip + 7 * dice(j, seed + 4), seed + 2)
  // Broken edges are worn over most of a metre. A clean step would come out
  // of the mesh as a row of teeth.
  const worn = Math.min(0.9, 0.12 * size), low = kLow * height, high = kHigh * height
  const stand = (n: number) => 2 * dice(n, seed + 5) - 1
  const here = stand(k), next = low < high ? stand(k - 1) : stand(k + 1)
  const bed = here + 0.5 * (next - here) * Math.max(0, 1 - Math.min(low, high) / worn)
  const inside = Math.min(1, low / worn, high / worn, (iLow * length) / worn, (iHigh * length) / worn, (jLow * breadth) / worn, (jHigh * breadth) / worn)
  return f.ledge * bed + f.pluck * inside * (2 * dice(k * 131 + i, j * 57 + seed + 6) - 1)
}

const float = (n: number) => n.toFixed(5)
const vec = (v: T.Vector3) => `vec3(${v.toArray().map(float)})`
const pick = (value: (kind: Rock) => string) => [0, 1, 2].map(k => `kind==${k} ? ${value(k as Rock)} : `).join('') + value(3)

export const strata = /* glsl */ `
  float dice(int a, int b){
    uint n = uint(a)*374761393u+uint(b)*668265263u;
    n = (n^(n>>13u))*1274126177u;
    return float(n^(n>>16u))/4294967295.;
  }
  // noise() of src/land.ts, throw for throw.
  float landNoise(vec2 p){
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    f *= f*(3.-2.*f);
    return mix(mix(dice(i.x,i.y),dice(i.x+1,i.y),f.x),mix(dice(i.x,i.y+1),dice(i.x+1,i.y+1),f.x),f.y);
  }
  // wander() above, for the painted rock.
  vec3 wander(vec3 r){
    vec2 p = r.xy/47.+r.z*vec2(.013,-.011), s = r.yx/13.+r.z*vec2(-.041,.047);
    float a = landNoise(p)-.5, b = landNoise(p.yx+17.)-.5, c = landNoise(s)-.5, d = landNoise(s.yx+29.)-.5;
    return vec3(18.*a+7.*c,18.*b+7.*d,4.*(a+b)+2.5*(c-d));
  }
  // rockKind() of bedrock.ts. Sixteen cells of the map share a texel.
  int rockAt(vec2 p){
    vec2 stray = vec2(landNoise(p/130.+vec2(31.,0.)),landNoise(p/130.-vec2(0.,47.)))-.5;
    ivec2 c = clamp(ivec2(floor((p+${float(2 * rockSheet.wander)}*stray-vec2(${float(rockSheet.west)},${float(rockSheet.north)}))/${float(rockSheet.cell)})),
      ivec2(0),ivec2(${rockSheet.cols - 1},${rockSheet.rows - 1}));
    vec4 packed4 = texelFetch(patterns,ivec3(c>>2,2),0)*255.+.5;
    return (int(packed4[c.y&3])>>(2*(c.x&3)))&3;
  }
  // Three rougher throws out of one.
  vec3 dice3(int a, int b){
    uint n = uint(a)*374761393u+uint(b)*668265263u;
    n = (n^(n>>13u))*1274126177u;
    n ^= n>>16u;
    return vec3(n&1023u,(n>>10u)&1023u,(n>>20u)&1023u)/1023.;
  }
  // Which cell of uneven width, then how far to its lower and upper end.
  vec3 part(float x, int seed){
    float k = floor(x), edge = k+.7*dice(int(k),seed), side = x<edge ? -1. : 1.;
    float other = k+side+.7*dice(int(k+side),seed);
    return side<0. ? vec3(k-1.,x-other,edge-x) : vec3(k,x-edge,other-x);
  }
  float gone(float d, float reach){ return 1.-smoothstep(0.,reach,d); }
  // One cut through the rock, in metres along the joints and up through the beds.
  struct Cut { vec3 tilt; vec3 dice; float cleft; float shelf; float shade; float hard; };
  Cut cutRock(vec3 q, vec3 n, vec3 size, float bond, float ledge, int seed, float foot){
    Cut c;
    vec3 u = q/size;
    vec3 b = part(u.z,seed);
    int k = int(b.x);
    float slip = bond*7.*dice(k,seed+1);
    vec3 t = part(u.y+slip,seed+3), s = part(u.x+slip+7.*dice(int(t.x),seed+4),seed+2);
    int id = k*131+int(s.x), row = int(t.x)*57+seed;
    c.dice = dice3(id,row+7);
    // A joint that meets the face at a slant shows wider on it.
    vec3 slant = size/sqrt(max(vec3(.06),1.-n*n));
    vec3 low = vec3(s.y,t.y,b.y)*slant, high = vec3(s.z,t.z,b.z)*slant;
    vec3 gap = min(low,high), wide = min(.012*size+.004,vec3(.055));
    // Cracks narrow to their floor, so near by they are dark in the middle only.
    vec3 soft = max(vec3(foot),.8*wide);
    // Not every joint has opened.
    vec2 open = smoothstep(vec2(.25),vec2(.6),c.dice.yz);
    c.cleft = max(max(open.x*strand(gap.x,wide.x,soft.x),open.y*strand(gap.y,wide.y,soft.y)),.8*strand(gap.z,wide.z,soft.z));
    // Faces lean a little each their own way, and break round at the edges.
    vec3 worn = min(.05*size,vec3(.2))+foot;
    c.tilt = (c.dice-.5)*vec3(.62,.62,.5)
      +.55*(smoothstep(vec3(0.),worn,low)-smoothstep(vec3(0.),worn,high));
    // A hard bed throws shade on the one under it and holds rubble on its top.
    c.hard = dice(k,seed+5);
    float above = dice(k+1,seed+5)-c.hard, below = dice(k-1,seed+5)-c.hard;
    float over = max(0.,above), step1 = max(0.,-above), step2 = max(0.,below);
    c.shade = ledge*min(1.,2.2*over)*gone(high.z,.05+min(5.,.42*over*size.z)+foot);
    float lie = min(1.8,.05+(.05+.4*max(0.,n.z))*size.z);
    c.shelf = ledge*max(min(1.,2.4*step1)*gone(high.z,.35*lie+foot),min(1.,2.4*step2)*gone(low.z,lie+foot));
    return c;
  }
  // The scan of a cliff face laid on from each side, read once a side.
  vec4 cliffPhoto(vec3 q, vec3 dx, vec3 dy, vec3 w, out vec3 grad){
    vec4 seen = vec4(0.);
    grad = vec3(0.);
    if(w.x>0.){
      seen += w.x*textureGrad(pbrAlbedo,vec3(q.zy,0.),dx.zy,dy.zy);
      vec2 n = photoNormal(textureGrad(pbrNormal,vec3(q.zy,0.),dx.zy,dy.zy).rg,0.);
      grad += w.x*vec3(0.,n.y,n.x);
    }
    if(w.y>0.){
      seen += w.y*textureGrad(pbrAlbedo,vec3(q.xz,0.),dx.xz,dy.xz);
      vec2 n = photoNormal(textureGrad(pbrNormal,vec3(q.xz,0.),dx.xz,dy.xz).rg,0.);
      grad += w.y*vec3(n.x,0.,n.y);
    }
    if(w.z>0.){
      seen += w.z*textureGrad(pbrAlbedo,vec3(q.xy,0.),dx.xy,dy.xy);
      vec2 n = photoNormal(textureGrad(pbrNormal,vec3(q.xy,0.),dx.xy,dy.xy).rg,0.);
      grad += w.z*vec3(n.x,n.y,0.);
    }
    return seen;
  }
  vec3 rockTone(int kind){ return ${pick(k => `vec3(${looks[k].tone.map(float)})`)}; }
  void rockFrame(int kind, out mat3 frame, out vec3 block, out vec3 habit){
    vec3 up = ${pick(k => vec(frames[k].up))};
    vec3 along = ${pick(k => vec(frames[k].along))};
    frame = mat3(along,cross(up,along),up);
    block = ${pick(k => `vec3(${fabrics[k].block.map(float)})`)};
    habit = ${pick(k => `vec3(${[fabrics[k].bond, fabrics[k].ledge, fabrics[k].pluck].map(float)})`)};
  }
`

/** The bedrock map for the ground shader, two bits to a cell. It stacks with the other patterns. */
export function bedrockMap() {
  const side = 512, data = new Uint8Array(side * side * 4)
  for (let row = 0; row < rockSheet.rows; row++)
    for (let col = 0; col < rockSheet.cols; col++)
      data[((row >> 2) * side + (col >> 2)) * 4 + (row & 3)] |= rockCode(col, row) << (2 * (col & 3))
  return new T.DataTexture(data, side, side)
}
