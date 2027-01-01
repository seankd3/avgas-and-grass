import * as T from 'three'
import { clamp, smooth } from '../land'
import { treat } from './paint'
import { chord, leadingZ, section, span } from './planform'

// How hurt skin is drawn: torn open where the cloth has gone, creased and scraped where something hit.
// The holes are cut in the skin itself, so what stands behind them is the real inside of the airplane.
// Places are in the airplane's own axes, on the skin as it is bent.

const most = { dents: 6, tears: 12 }
export const wreckUniforms = {
  wreckDents: { value: 0 },
  /** Middle of the dent and its reach, then the way it was pushed and how hard, 0 to 1. */
  wreckAt: { value: Array.from({ length: most.dents }, () => new T.Vector4()) },
  wreckPush: { value: Array.from({ length: most.dents }, () => new T.Vector4()) },
  wreckTears: { value: 0 },
  /** Middle of a tear on the skin and its length, or none, m. */
  wreckTear: { value: Array.from({ length: most.tears }, () => new T.Vector4()) },
}

/** Dents as they stand now, deepest first. */
export function showDents(dents: { at: T.Vector3; push: T.Vector3; depth: number; reach: number }[]) {
  const worst = dents.filter((d) => d.depth > 0.03).sort((a, b) => b.depth - a.depth).slice(0, most.dents)
  wreckUniforms.wreckDents.value = worst.length
  worst.forEach(({ at, push, depth, reach }, i) => {
    wreckUniforms.wreckAt.value[i].set(at.x + push.x * depth * 0.5, at.y + push.y * depth * 0.5, at.z + push.z * depth * 0.5, reach)
    wreckUniforms.wreckPush.value[i].set(push.x, push.y, push.z, smooth(0.02, 0.45, depth))
  })
}
export function showTear(i: number, at?: T.Vector3, size = 0) {
  const { wreckTear, wreckTears } = wreckUniforms
  if (at) wreckTear.value[i].set(at.x, at.y, at.z, size)
  else wreckTear.value[i].w = 0
  wreckTears.value = wreckTear.value.reduce((n, t, k) => (t.w > 0 ? k + 1 : n), 0)
}

/** How far a tear's edge lies from its middle, as a share of its length. The hole and the flap that came out of it are one shape. */
const edges = [[0.05, 3, 1, 2.7], [0.035, 5, 2.3, 0.4], [0.02, 11, 4.1, 1.9]]
export const outline = (angle: number, n: number) => 0.42 + edges.reduce((sum, [a, k, m, p]) => sum + a * Math.sin(k * angle + m * n + p), 0)
/** A tear is shorter across the cloth than along it. */
export const squat = 0.68

const lib = (cloth: boolean) => /* glsl */ `
  #ifdef WX_CLOUD_LIGHT
    uniform int wreckDents, wreckTears;
    uniform vec4 wreckAt[${most.dents}], wreckPush[${most.dents}], wreckTear[${most.tears}];
    // How badly it is hurt here, and which way it was pushed.
    vec4 wreckHere(vec3 at){
      vec4 here=vec4(0.,1.,0.,0.);
      for(int i=0;i<${most.dents};i++){
        if(i>=wreckDents) break;
        float hurt=wreckPush[i].w*(1.-smoothstep(.12,.95,length(at-wreckAt[i].xyz)/wreckAt[i].w));
        if(hurt>here.w) here=vec4(wreckPush[i].xyz,hurt);
      }
      return here;
    }
    float wreckNoise(vec2 st,float wide){ return textureLod(wxField,st,log2(max(1.,wide))).b; }
    // Long folds that meet at corners: how high the sheet stands off its line.
    float wreckFold(vec2 st){
      return abs(textureLod(wxField,st*.83,1.5).b-.5)*.07+abs(textureLod(wxField,st.yx*2.1+.4,1.5).b-.5)*.024;
    }
    ${cloth ? `
      // Inside a tear, below nothing at its edge and beyond.
      float wreckOpen(vec3 at,float fray){
        float open=-1.;
        for(int i=0;i<${most.tears};i++){
          if(i>=wreckTears) break;
          vec4 tear=wreckTear[i];
          vec3 d=at-tear.xyz;
          bool wing=abs(tear.x)>.6;
          if(tear.w<=0. || abs(wing ? d.y : d.x)>(wing ? .055 : .14)) continue;
          vec2 p=(wing ? vec2(d.x,-d.z) : vec2(d.z,d.y))/vec2(tear.w,tear.w*${squat});
          float r=length(p);
          if(r>.6) continue;
          float a=atan(p.y,p.x), n=float(i);
          float rim=.42${edges.map(([a, k, m, p]) => `+${a.toFixed(3)}*sin(${k.toFixed(1)}*a+${m.toFixed(1)}*n+${p.toFixed(1)})`).join('')};
          open=max(open,(rim-r)*tear.w+fray);
        }
        return open;
      }` : ''}
  #endif
`

/** Lets a skin show what has been done to it. Cloth tears, and sheet metal only folds and scrapes bare. */
export const wrecked = <M extends T.MeshStandardMaterial>(paint: M, cloth: boolean): M => treat(paint, cloth ? 'wreck-cloth' : 'wreck-metal', (shader) => {
  Object.assign(shader.uniforms, wreckUniforms)
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${lib(cloth)}\nvoid main() {`)
    .replace('#include <lights_physical_fragment>', `
      float wreckBare=0.;
      #ifdef WX_CLOUD_LIGHT
        if(wreckDents+wreckTears>0){
          mat3 body=mat3(wxMudFrame);
          vec3 hurtAt=(cameraPosition-wxMudFrame[3].xyz+wxRay)*body;
          vec4 here=wreckHere(hurtAt);
          vec3 own=inverseTransformDirection(normal,viewMatrix)*body;
          float wide=512.*max(length(dFdx(hurtAt)),length(dFdy(hurtAt)));
          // Marks are laid on flat from whichever side the skin faces most, and the sides meet raggedly.
          vec3 most=abs(own)+vec3(0.,wreckNoise(hurtAt.xz*1.3+hurtAt.y*vec2(1.2,0.),1.3*wide),wreckNoise(hurtAt.xy*1.3+hurtAt.z*vec2(0.,.9)+.4,1.3*wide))*1.6-vec3(0.,.8,.8);
          mat2x3 flat2=most.y>=max(most.x,most.z) ? mat2x3(1.,0.,0.,0.,0.,1.) : most.x>=most.z ? mat2x3(0.,1.,0.,0.,0.,1.) : mat2x3(1.,0.,0.,0.,1.,0.);
          vec2 st=hurtAt*flat2;
          vec4 grit=textureLod(wxField,st*2.7,log2(max(1.,2.7*wide)));
          float fine=wreckNoise(st*13.,13.*wide);
          ${cloth ? `
            float open=wreckOpen(hurtAt,.012*(fine-.5)+.02*(grit.b-.5));
            // A crushed wingtip splits along its folds and hangs in rags.
            if(abs(hurtAt.x)>1.5 && here.w>.4){
              float weak=.7*textureLod(wxField,hurtAt.xz*vec2(1.1,.7)+hurtAt.y*.6,1.).b+.3*grit.b;
              open=max(open,.2*(weak-1.06+.66*here.w)+.012*(fine-.5));
            }
            // The flaps are cut from this same cloth, and marked by where their paint is taken from.
            #ifdef USE_MAP
              if(vMapUv.x>50.) open=-1.;
            #endif
            if(open>0.) discard;
            // Past the edge the paint has flaked off the weave.
            wreckBare=smoothstep(-.012,-.002,open);
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.31,.16),.8*wreckBare);
            if(!gl_FrontFacing){ diffuseColor.rgb=vec3(.58,.33,.1)*(.8+.4*grit.b); wreckBare=1.; }` : ''}
          if(here.w>.01){
            // The sheet folds sharply, and lies nearly flat between.
            const float e=.012;
            float h=wreckFold(st);
            vec2 g=here.w*(vec2(wreckFold(st+vec2(e,0.)),wreckFold(st+vec2(0.,e)))-h)/e;
            vec3 slope=flat2*g;
            vec3 lean=(viewMatrix*vec4(body*(slope-own*dot(slope,own)),0.)).xyz;
            normal=normalize(normal-1.6*lean);
            #ifdef USE_CLEARCOAT
              clearcoatNormal=normalize(clearcoatNormal-1.6*lean);
            #endif
            // Slid along the ground: rubbed to the ${cloth ? 'weave' : 'metal'} where a fold stood up into it, with a few long gouges
            // the way it went. The hollows and the lee keep their paint.
            vec3 way=normalize(vec3(0.,0.,1.)+.35*here.xyz), over=normalize(vec3(way.z,0.,-way.x)), up=cross(way,over);
            own=normalize(own-1.6*(slope-own*dot(slope,own)));
            float run=dot(hurtAt,way), patchy=wreckNoise(st*.9+vec2(.7,.1),max(2.,.9*wide));
            vec2 away=vec2(dot(own,over),dot(own,up));
            away*=away;
            float side=mix(dot(hurtAt,over),dot(hurtAt,up),step(2.*patchy*away.y,away.x))+.11*(patchy-.5);
            float drag=wreckNoise(vec2(1.1*side+.1*run,.06*run+.3),1.1*wide), gouge=wreckNoise(vec2(2.3*side-.13*run+.4,.09*run),2.3*wide);
            // Met head on it is only battered.
            float blunt=smoothstep(.45,.85,abs(dot(own,way)));
            drag=mix(drag,grit.b,blunt); gouge=mix(gouge,.35,blunt);
            float met=here.w*smoothstep(-.15,.55,-dot(own,here.xyz)), rub=met*(.3+.7*smoothstep(.002,.016,h));
            float worn=smoothstep(.86-.33*rub,.9-.31*rub,.75*drag+.3*patchy+.2*fine)*smoothstep(.05,.25,rub);
            worn=max(worn,smoothstep(.7-.09*rub,.72-.09*rub,gouge)*smoothstep(.12,.3,met));
            wreckBare=max(wreckBare,worn);
            float soil=smoothstep(.7-.3*here.w,1.1-.3*here.w,.55*grit.b+.35*patchy+.25*fine)*smoothstep(.1,.6,here.w);
            diffuseColor.rgb=mix(diffuseColor.rgb,${cloth ? 'vec3(.36,.26,.13)' : 'vec3(.5,.5,.49)'}*(.7+.6*fine),.9*worn);
            ${cloth ? '' : 'metalnessFactor=mix(metalnessFactor,.85,.8*worn);'}
            vec3 ground=mix(vec3(.21,.155,.09),vec3(.13,.15,.05),smoothstep(.45,.6,grit.a));
            diffuseColor.rgb=mix(diffuseColor.rgb,ground,.62*soil);
            wreckBare=max(wreckBare,soil);
          }
          roughnessFactor=mix(roughnessFactor,${cloth ? '.95' : '.5'},wreckBare);
        }
      #endif
      #include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat*=1.-wreckBare;
      #endif`)
})

/** The ribs stand under the wing's tapes, this far apart. */
const ribs = { first: 0.397, pitch: 0.31 }
/**
 * What stands inside a wing between two ribs, counted out from the root: pressed aluminium ribs laced to
 * the cloth, and the two spars. Built whole, to be bent with the skin round it.
 */
export function bones(side: number, first: number, last: number) {
  const position: number[] = [], normal: number[] = [], uv: number[] = []
  const a = new T.Vector3(), b = new T.Vector3(), along = new T.Vector3(), wide = new T.Vector3(), deep = new T.Vector3()
  /** A straight strip between two places, `w` across the span and `d` deep. */
  const strip = (p: number[], q: number[], w: number, d: number, across = new T.Vector3(1, 0, 0)) => {
    a.fromArray(p); b.fromArray(q)
    a.x *= side; b.x *= side
    along.subVectors(b, a).normalize()
    deep.crossVectors(along, across).normalize()
    wide.crossVectors(deep, along)
    const corner = (end: T.Vector3, i: number, k: number) => end.clone().addScaledVector(wide, (i * w) / 2).addScaledVector(deep, (k * d) / 2)
    const faces: [number, number, number, number, T.Vector3][] = [[-1, 1, 1, 1, deep], [1, 1, 1, -1, wide], [1, -1, -1, -1, deep.clone().negate()], [-1, -1, -1, 1, wide.clone().negate()]]
    for (const [i, k, j, l, out] of faces) {
      const c = [corner(a, i, k), corner(b, i, k), corner(b, j, l), corner(a, j, l)]
      for (const n of [0, 2, 1, 0, 3, 2]) {
        position.push(c[n].x, c[n].y, c[n].z)
        normal.push(out.x, out.y, out.z)
        uv.push(n % 2, n >> 1)
      }
    }
  }
  const at = (x: number, t: number, s: number, inset = 0.007) => {
    const { y, z } = section(x, t, s, false)
    // Square to the skin, which climbs steeply round the nose.
    return [x, y - s * inset * (t < 0.06 ? 1.8 : 1), z]
  }
  const stops = [0.018, 0.05, 0.11, 0.165, 0.25, 0.34, 0.43, 0.52, 0.6, 0.68, 0.76]
  const forward = new T.Vector3(0, 0, 1), rib = (k: number) => ribs.first + k * ribs.pitch
  for (let k = first; k <= last; k++) {
    const x = rib(k)
    for (let i = 1; i < stops.length; i++) {
      for (const s of [-1, 1]) strip(at(x, stops[i - 1], s), at(x, stops[i], s), 0.017, 0.0035)
      if (i < 2) continue
      // The web is a truss.
      strip(at(x, stops[i - 1], i % 2 ? 1 : -1), at(x, stops[i], i % 2 ? -1 : 1), 0.004, 0.012)
      // The cord that held the cloth down still wraps the rib.
      const [, y, z] = at(x, (stops[i - 1] + stops[i]) / 2, 1, 0.0055)
      strip([x - 0.0105, y, z], [x + 0.0105, y, z], 0.004, 0.003, forward)
    }
    strip(at(x, stops[0], 1), at(x, stops[0], -1), 0.017, 0.003)
  }
  for (const t of [0.165, 0.68]) {
    const from = rib(first - 0.5), to = Math.min(rib(last + 0.5), span - 0.2), bays = Math.round((to - from) / 0.15)
    for (let i = 0; i < bays; i++) {
      const x = from + ((to - from) * i) / bays, next = from + ((to - from) * (i + 1)) / bays
      const mid = (x: number) => { const u = section(x, t, 1, false), l = section(x, t, -1, false); return { y: (u.y + l.y) / 2, h: u.y - l.y, z: u.z } }
      const p = mid(x), q = mid(next)
      // Two caps, with a web cut away to a lattice between them.
      const lean = i % 2 ? 1 : -1
      strip([x, p.y + lean * (p.h / 2 - 0.02), p.z], [next, q.y - lean * (q.h / 2 - 0.02), q.z], 0.003, 0.026, forward)
      for (const s of [-1, 1]) strip([x, p.y + s * (p.h / 2 - 0.011), p.z], [next, q.y + s * (q.h / 2 - 0.011), q.z], 0.024, 0.005, forward)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  return g
}
/** Under a dent that deep the frame is mashed down inside the cloth, which folds closer than its straight pieces can. */
export function mashed(x: number, y: number, z: number, depth: number, out: T.Vector3) {
  const hurt = clamp((depth - 0.06) / 0.2), far = Math.abs(x)
  const taper = (section(far, 1, 1, false).z - section(far, 0, 1, false).z) / chord, t = 0.42 + ((z - leadingZ) / chord - 0.42) / taper
  const middle = (section(far, t, 1, false).y + section(far, t, -1, false).y) / 2
  out.y += hurt * (0.5 * (middle - y) + 0.006 * Math.sin(far * 23 + z * 9))
  out.z += 0.07 * hurt * (leadingZ + 0.42 * chord - z)
  return out
}

const cols = 12, rows = 9
/** Room for a flap of torn cloth, whatever its size. */
export const flapGeometry = () => {
  const count = cols * rows * 6, g = new T.BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) g.setAttribute(name, new T.BufferAttribute(new Float32Array(count * size), size))
  return g
}
/**
 * The cloth that came out of tear `n`: the hole's own outline, still fast along its forward edge,
 * split into tongues that curl back and show their bare side. It lies in the hole's own plane, y forward.
 */
export function flap(g: T.BufferGeometry, size: number, n: number, uvAt: (x: number, y: number) => [number, number]) {
  // The widest the hole is each way, at a height across it.
  const steps = 96, rim = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * 2 * Math.PI, r = outline(a, n) * size
    return [r * Math.cos(a), r * Math.sin(a) * squat]
  })
  const top = Math.max(...rim.map((p) => p[1])) - 0.03 * size, foot = Math.min(...rim.map((p) => p[1])) + 0.01 * size
  const reach = (y: number) => {
    let left = 0, right = 0
    for (let i = 0; i < steps; i++) {
      const [px, py] = rim[i], [qx, qy] = rim[(i + 1) % steps]
      if (py > y === qy > y) continue
      const x = px + ((qx - px) * (y - py)) / (qy - py)
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
    return [left, right]
  }
  const long = top - foot, wide = Array.from({ length: rows + 1 }, (_, j) => reach(top - (j / rows) * long)), tongue = (i: number) => (i < 4 ? 0 : i < 9 ? 1 : 2)
  const place = (i: number, j: number, own: number, out: T.Vector3) => {
    const s = j / rows, [l, r] = wide[j]
    const x = l + ((r - l) * i) / cols, k = own + 3 * n
    // Tighter toward the free end, each tongue to its own degree, and the corners more than the middle.
    const curl = 1.1 + 0.55 * Math.sin(k * 2.1) + 0.5 * Math.abs((2 * i) / cols - 1), ragged = 1 - (0.1 + 0.09 * Math.sin(i * 5.3 + n)) * smooth(0.6, 1, s)
    let y = 0, z = 0
    for (let q = 0; q < 8; q++) {
      const f = ((q + 0.5) / 8) * s, turn = 0.1 + curl * 1.7 * f * f
      y -= (Math.cos(turn) * s * long * ragged) / 8
      z += (Math.sin(turn) * s * long * ragged) / 8
    }
    const apart = (own - 1) * 0.05 * size * s * s
    return out.set(x * (1 - 0.1 * s * s) + apart, y, z + 0.0022 * Math.sin(i * 1.3 + j * 0.7 + n))
  }
  const { position, normal, uv } = g.attributes as Record<string, T.BufferAttribute>
  const u = new T.Vector3(), v = new T.Vector3()
  // Shaded as one curved sheet, with a little stiffness of the dope left in it.
  const sheets = [0, 1, 2].map((own) => {
    const corners = Array.from({ length: (cols + 1) * (rows + 1) }, (_, k) => place(k % (cols + 1), Math.floor(k / (cols + 1)), own, new T.Vector3()))
    const corner = (p: number, q: number) => corners[clamp(q, 0, rows) * (cols + 1) + clamp(p, 0, cols)]
    return corners.map((at, k) => {
      const p = k % (cols + 1), q = Math.floor(k / (cols + 1))
      u.subVectors(corner(p + 1, q), corner(p - 1, q))
      v.subVectors(corner(p, q - 1), corner(p, q + 1))
      return { at, facing: new T.Vector3().crossVectors(u, v).normalize() }
    })
  })
  let at = 0
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const sheet = sheets[tongue(i)], grid = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]]
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [p, q] = grid[k], { at: c, facing: f } = sheet[q * (cols + 1) + p], [l, r] = wide[q]
        position.setXYZ(at, c.x, c.y, c.z)
        normal.setXYZ(at, f.x, f.y, f.z)
        uv.setXY(at++, ...uvAt(l + ((r - l) * p) / cols, top - (q / rows) * long))
      }
    }
  g.computeBoundingSphere()
  return top
}
