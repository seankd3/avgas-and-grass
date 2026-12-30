import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { noise } from '../land'

// The stones, ash, coals and wood of a campfire. Everything is laid out in the fire's own metres, so one
// material can soot whatever stands near the middle and set the coals there alight.
const pale = new T.Color(0.27, 0.26, 0.24), rust = new T.Color(0.22, 0.165, 0.12), slate = new T.Color(0.12, 0.125, 0.13)
const bark = new T.Color(0.13, 0.09, 0.06), cut = new T.Color(0.48, 0.33, 0.19), ashes = new T.Color(0.19, 0.18, 0.17), charcoal = new T.Color(0.022, 0.02, 0.019)

/** How `glows` marks a surface: a stone takes soot only, wood chars, a coal glows through. */
const stone = 0, wood = 1, coal = 2
function dress(g: T.BufferGeometry, colour: T.Color, glows: number) {
  const n = g.attributes.position.count
  g.setAttribute('color', new T.Float32BufferAttribute(Array.from({ length: n }, () => colour.toArray()).flat(), 3))
  g.setAttribute('glows', new T.Float32BufferAttribute(new Float32Array(n).fill(glows), 1))
  g.deleteAttribute('uv')
  g.computeVertexNormals()
  return g
}
/** A lump of radius `r`: flattened, dented and worn round by `worn`, 0 broken to 1 river-smooth. */
function lump(rng: () => number, r: number, worn: number, detail: number) {
  const g = new T.IcosahedronGeometry(1, detail), p = g.attributes.position, v = new T.Vector3()
  const cuts = Array.from({ length: 5 }, () => ({ face: new T.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(), out: 0.6 + 0.35 * rng() }))
  const broad = 0.75 + 0.5 * rng(), high = 0.55 + 0.35 * rng(), seed = 90 * rng()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const swell = 1 + 0.32 * (noise(v.x * 1.6 + seed, v.y * 1.6 + v.z * 1.3) - 0.5) + 0.1 * (noise(v.x * 5 - seed, v.z * 5 + v.y * 4) - 0.5)
    v.multiplyScalar(swell)
    // Flat faces where it once broke.
    for (const c of cuts) {
      const over = v.dot(c.face) - c.out
      if (over > 0) v.addScaledVector(c.face, -over * (1 - 0.45 * worn))
    }
    p.setXYZ(i, v.x * r * broad, v.y * r * high, (v.z * r) / broad)
  }
  // Three's solids come in loose triangles. Normals have to run on across them.
  const shared = new Map<string, number>(), index: number[] = [], at: number[] = []
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(5)},${p.getY(i).toFixed(5)},${p.getZ(i).toFixed(5)}`
    let k = shared.get(key)
    if (k === undefined) {
      shared.set(key, (k = at.length / 3))
      at.push(p.getX(i), p.getY(i), p.getZ(i))
    }
    index.push(k)
  }
  const out = new T.BufferGeometry()
  out.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  out.setAttribute('uv', new T.Float32BufferAttribute((at.length / 3) * 2, 2))
  out.setIndex(index)
  g.dispose()
  return out
}

const spin = new T.Quaternion(), turn = new T.Euler(), shift = new T.Matrix4(), place = new T.Vector3(), one = new T.Vector3(1, 1, 1)
/** The ring, the ash and the coals. `ground` is the land's height about the middle, at local x and z. */
export function hearth(rng: () => number, ground: (x: number, z: number) => number) {
  const parts: T.BufferGeometry[] = []
  // Whatever lay to hand, big and small, with gaps where nothing fitted.
  let a = 6.283 * rng()
  const end = a + 6.283 - 0.2
  while (a < end) {
    const r = 0.055 + 0.07 * rng() ** 1.4, away = 0.4 + 0.06 * (rng() - 0.5), x = away * Math.cos(a), z = away * Math.sin(a), pick = rng()
    const g = lump(rng, r, 0.35 + 0.6 * rng(), 3)
    dress(g, slate.clone().lerp(pick < 0.7 ? pale : rust, 0.15 + 0.75 * rng()), stone)
    turn.set(0.5 * (rng() - 0.5), 6.283 * rng(), 0.5 * (rng() - 0.5))
    g.applyMatrix4(shift.compose(place.set(x, ground(x, z) + r * (0.12 + 0.25 * rng()), z), spin.setFromEuler(turn), one))
    parts.push(g)
    a += (r * (1.75 + 0.5 * rng() + (rng() < 0.15 ? 1.2 : 0))) / away
  }
  const rings = 9, across = 36, at: number[] = [], index: number[] = []
  for (let i = 0; i <= rings; i++)
    for (let k = 0; k < across; k++) {
      const t = (k / across) * 6.2831853, r = (0.37 + 0.05 * (noise(4 * Math.cos(t) + 9, 4 * Math.sin(t)) - 0.5)) * (i / rings), x = r * Math.cos(t), z = r * Math.sin(t)
      at.push(x, ground(x, z) + 0.032 * (1 - (i / rings) ** 2) + 0.016 * (noise(x * 22, z * 22) - 0.5) * (1 - i / rings) - 0.004, z)
      if (i < rings) index.push(i * across + k, i * across + ((k + 1) % across), (i + 1) * across + k, (i + 1) * across + k, i * across + ((k + 1) % across), (i + 1) * across + ((k + 1) % across))
    }
  const ash = new T.BufferGeometry()
  ash.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  ash.setIndex(index)
  parts.push(dress(ash, ashes, 0.5))
  const lumps = Array.from({ length: 5 }, () => dress(lump(rng, 1, 0.1, 1), charcoal, coal))
  for (let i = 0; i < 130; i++) {
    const r = 0.27 * rng() ** 0.8, t = 6.283 * rng(), x = r * Math.cos(t), z = r * Math.sin(t), size = 0.007 + 0.015 * rng() ** 2
    const g = lumps[i % 5].clone()
    turn.set(6.283 * rng(), 6.283 * rng(), 0)
    g.applyMatrix4(shift.compose(place.set(x, ground(x, z) + 0.036 * (1 - (r / 0.36) ** 2) + size * 0.35, z), spin.setFromEuler(turn), new T.Vector3().setScalar(size)))
    parts.push(g)
  }
  const whole = mergeGeometries(parts)
  for (const g of [...parts, ...lumps]) g.dispose()
  return whole
}

/** A limb from `a` to `b`, a little crooked, with knots and rough bark and sawn or broken ends. */
export function limb(rng: () => number, a: T.Vector3, b: T.Vector3, r: number) {
  const steps = 8, sides = 10, at: number[] = [], index: number[] = [], colours: number[] = []
  const along = new T.Vector3().subVectors(b, a), length = along.length(), u = new T.Vector3(), w = new T.Vector3()
  along.normalize()
  u.set(-along.z, 0, along.x).normalize()
  w.crossVectors(along, u)
  const bend = 0.05 * length * (rng() - 0.5), kink = 6.283 * rng(), seed = 70 * rng(), knot = 0.2 + 0.6 * rng()
  const p = new T.Vector3()
  const ring = (t: number, scale: number, shade: T.Color) => {
    const off = bend * Math.sin(3.14 * t) + 0.012 * Math.sin(9 * t + kink)
    for (let k = 0; k < sides; k++) {
      const q = (k / sides) * 6.2831853
      const rough = 1 + 0.3 * (noise(3 * Math.cos(q) + seed, 3 * Math.sin(q) + t * 9) - 0.5) + 0.28 * Math.exp(-(((t - knot) / 0.05) ** 2)) * Math.max(0, Math.cos(q - kink))
      const radius = r * (1.12 - 0.3 * t) * rough * scale
      p.copy(a).addScaledVector(along, t * length).addScaledVector(u, off + radius * Math.cos(q)).addScaledVector(w, radius * Math.sin(q))
      at.push(p.x, p.y, p.z)
      colours.push(shade.r, shade.g, shade.b)
    }
  }
  const shade = bark.clone().multiplyScalar(0.7 + 0.8 * rng())
  for (let i = 0; i <= steps; i++) ring(i / steps, 1, shade)
  const ends = [[0, 1], [1, 0]] as const
  for (const [t, near] of ends) {
    ring(t, 0.97, cut)
    ring(t, 0.01, cut)
    const first = at.length / 3 - 2 * sides
    for (let k = 0; k < sides; k++) {
      const m = (k + 1) % sides, q = [first + k, first + m, first + sides + k, first + sides + m]
      index.push(...(near ? [q[0], q[2], q[1], q[1], q[2], q[3]] : [q[0], q[1], q[2], q[1], q[3], q[2]]))
    }
  }
  for (let i = 0; i < steps; i++)
    for (let k = 0; k < sides; k++) {
      const m = (k + 1) % sides, q = [i * sides + k, i * sides + m, (i + 1) * sides + k, (i + 1) * sides + m]
      index.push(q[0], q[1], q[2], q[1], q[3], q[2])
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  g.setIndex(index)
  g.setAttribute('uv', new T.Float32BufferAttribute((at.length / 3) * 2, 2))
  dress(g, bark, wood)
  g.setAttribute('color', new T.Float32BufferAttribute(colours, 3))
  return g
}

/** One for each fire. `heat` lights its coals and `burnt` chars its wood, 0 to 1. */
export function hearthMaterial(grain: T.Texture) {
  const heat = { value: 0 }, burnt = { value: 0 }, clock = { value: 0 }
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: T.DoubleSide })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { heat, burnt, embers: clock, grain: { value: grain } })
    shader.vertexShader = 'attribute float glows; varying float vGlows; varying vec3 vHearth, vFace;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vGlows=glows; vHearth=position; vFace=normal;`)
    shader.fragmentShader = `
      uniform float heat, burnt, embers;
      uniform sampler2D grain;
      varying float vGlows;
      varying vec3 vHearth, vFace;
      float grainOn(vec3 p,vec3 side){
        return dot(side,vec3(texture2D(grain,p.zy).r,texture2D(grain,p.xz).r,texture2D(grain,p.xy).r));
      }
      ` + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 side=pow(abs(normalize(vFace)),vec3(3.));
        side/=side.x+side.y+side.z;
        float rough_=grainOn(vHearth*3.7,side), fine_=grainOn(vHearth*17.,side), grit_=grainOn(vHearth*61.,side), away=length(vHearth.xz);
        bool isWood=vGlows>.75 && vGlows<1.5, isCoal=vGlows>1.5, isStone=vGlows<.25;
        diffuseColor.rgb*=(.45+1.1*rough_)*(.5+fine_)*(.6+.8*grit_);
        // Ash settles on the coals and greys them.
        if(isCoal) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.2,.19,.18),.75*burnt*smoothstep(.45,.62,grit_));
        // Stones are smoked on the side that has faced the flames, and wood chars from the middle out.
        float inward=clamp(-dot(normalize(vFace.xz+vec2(1e-4)),vHearth.xz/max(away,.01)),-1.,1.);
        float soot=isStone ? burnt*smoothstep(-.25,.75,inward+.7*(rough_-.5))*.88
          : isWood ? burnt*(1.-smoothstep(.13,.3,away+.12*(rough_-.5))) : 0.;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.016,.015,.015)*(.6+fine_),soot);
        if(isWood) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.3,.29,.28)*(.6+.7*fine_),soot*smoothstep(.55,.72,rough_)*.7);
        if(vGlows>.4 && vGlows<.6) diffuseColor.rgb*=mix(1.,.35,smoothstep(.45,.7,rough_)*(1.-smoothstep(.2,.36,away)));
        // Coals burn hottest in their cracks and where the draught reaches them.
        float draught=.72+.28*sin(embers*2.1+rough_*17.)*sin(embers*1.3+away*30.);
        float ember=heat*draught*(1.-smoothstep(.12,.3,away))*(isCoal ? smoothstep(.6,.36,grit_)*(.4+1.2*(1.-fine_)) : isWood ? soot*smoothstep(.46,.33,rough_)*1.1 : isStone ? 0. : .25*smoothstep(.55,.3,fine_));`)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        {
          float h=.0032*fine_+.0008*grit_;
          vec3 vx=dFdx(-vViewPosition), vy=dFdy(-vViewPosition), r1=cross(vy,normal), r2=cross(normal,vx);
          float det=dot(vx,r1);
          normal=normalize(abs(det)*normal-sign(det)*(dFdx(h)*r1+dFdy(h)*r2));
        }`)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        totalEmissiveRadiance+=mix(vec3(.9,.13,.012),vec3(3.6,1.3,.24),ember*ember)*ember;`)
  }
  material.customProgramCacheKey = () => 'hearth'
  return { material, heat, burnt, clock }
}
