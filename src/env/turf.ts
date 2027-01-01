import * as T from 'three'
import { noise, random, stripDistance, type Strip } from '../land'
import { strata } from './alpine/strata'
import { beds } from './flora/carpet'
import { buryShader, tipSnow, trodLib, trodUniforms } from './snowCover'

// The sod of a grass strip: what the ground shader paints, and the mown blades that stand on it.

/** dice() and landNoise() of the ground shader, without the samplers that follow them. */
const noiseLib = strata.split('  // wander()')[0]

// Where wheels have run along a field. Every landing takes its own line, so four paths
// wander over each other, part and fade. Most of the wear is where airplanes touch down.
// x: metres from the nearest path, y: the side of it, z: how worn it is.
export const wheelPaths = /* glsl */ `
  vec3 wheelPaths(vec2 at, float halfLength){
    vec3 best = vec3(9.,1.,0.);
    float ends = smoothstep(.30,.75,abs(at.y)/halfLength);
    for(int k=0;k<4;k++){
      float own = float(k), sway = (.5+.75*own)*(landNoise(vec2(at.y/91.+19.*own,3.7*own))-.5)*2.6
        +.55*(landNoise(vec2(at.y/21.+7.*own,11.+own))-.5);
      float off = abs(at.x-sway)-1.07;
      float worn = smoothstep(.34,.70,landNoise(vec2(at.y/63.-13.*own,own+.5))+.28*ends-.10*own+.10);
      if(worn>.02 && abs(off)-.35*worn<best.x-.35*best.z) best = vec3(abs(off),sign(off)*sign(at.x-sway),worn);
    }
    return best;
  }
`

/** Under mown grass lies nothing but its own thatch. */
export const sodFloor = /* glsl */ `
  // The mower wanders a few metres past the markers.
  float mown = max(edge.x,edge.y)-3.5+5.*(rough.b-.5)+4.*(grain.b-.5);
  bool sod = kind==2. && mown<.6;
  if(sod){ floorLayer = ${beds.sedge}.; floorShare = 0.; }
`
/** The mower leaves no tussocks standing. */
export const sodCut = /* glsl */ `
  if(sod) grit = mix(grit,vec4(.5),vec4(.55,.55,.45,.4));
`
/** Living grass, dead thatch, and the earth that wheels have worn it down to. */
export const sodTone = /* glsl */ `
  uniform vec3 foliageTint;
  vec3 sodTone(vec4 rough, vec4 grain, vec4 grit, vec3 paths, float dist){
    float dry = smoothstep(.12,.88,.5+.8*(rough.b-.5)+1.1*(grain.b-.5)+1.3*(grit.a-.5));
    // Dead thatch takes on half the green of summer.
    vec3 sod = mix(vec3(.128,.150,.046)*foliageTint,vec3(.275,.226,.108)*mix(vec3(1.),foliageTint,.5),dry);
    float bare = paths.z*(1.-smoothstep(.06,.40,paths.x+.35*(grain.a-.5)))*smoothstep(.22,.62,.5+.9*(grain.b-.5)+.8*(.5-grit.b));
    // Little light gets down between the blades where they are drawn.
    sod *= mix(.55,1.,smoothstep(2.,13.,dist));
    return mix(sod,mix(vec3(.118,.083,.054),vec3(.205,.158,.108),grit.b),.82*bare);
  }
`

/** Metres to a tile, the blades in it, and how far off each ring of tiles starts. */
const span = 1, thick = 3400, rings = [0, 3, 6, 13], reach = 27
/** Within this many metres every blade is drawn. Further off fewer stand, each a little wider. */
const whole = 1.9, thin = 1.6
/** Blades in excess of the share that a distance keeps, for the thickest sod. */
const spare = 1.12
const sectors = 8

/** One tile, its blades in the order in which they stay as it recedes, so that a far ring draws the first of the same. */
function tile(blades: number, bent: boolean) {
  const rng = random(8821), points: number[] = [], roots: number[] = [], habits: number[] = [], index: number[] = []
  const leaders: number[] = []
  const tufts = Array.from({ length: 70 }, () => [rng(), rng(), rng()])
  // Where clover grows, three blades in a row are the leaflets of one leaf, about the root of the first.
  let first = [0, 0], seed = 0
  for (let i = 0; i < blades; i++) {
    const [u, v, size] = tufts[Math.floor(rng() * tufts.length)], turn = rng() * 2 * Math.PI, out = 0.07 * (0.4 + size) * Math.sqrt(rng())
    const tufted = rng() < 0.62
    const x = tufted ? u + out * Math.cos(turn) : rng(), z = tufted ? v + out * Math.sin(turn) : rng()
    const angle = tufted ? turn + 1.6 * (rng() - 0.5) : rng() * 2 * Math.PI, lean = rng(), leaflet = i % 3
    if (!leaflet) {
      first = [x - 0.5, z - 0.5]
      seed = rng()
    }
    const k = points.length / 3
    for (const [side, t] of bent ? [[-1, 0], [1, 0], [-1, 0.55], [1, 0.55], [0, 1]] : [[-1.25, 0], [1.25, 0], [0, 1]]) {
      // A blade of three points is wider at the foot, to cover as much as one of five.
      points.push(side, t, leaflet + (bent ? 0 : 3))
      roots.push(x - 0.5, z - 0.5, i / thick, seed)
      habits.push(angle, lean, 0)
      leaders.push(...first)
    }
    index.push(k, k + 1, k + 2)
    if (bent) index.push(k + 2, k + 1, k + 3, k + 2, k + 3, k + 4)
  }
  return {
    position: new T.Float32BufferAttribute(points, 3), root: new T.Float32BufferAttribute(roots, 4),
    leader: new T.Float32BufferAttribute(leaders, 2),
    // Which way a blade points and how far it leans. Without a normal, three would light the facets instead.
    normal: new T.Float32BufferAttribute(habits, 3), index: new T.Uint16BufferAttribute(index, 1),
  }
}

/** Mown grass around the eye on whichever grass strip it stands. */
export function turf(scene: T.Scene) {
  /** Where the mesh's origin lies on the strip, half its width and half its length; and which way it runs. */
  const field = { value: new T.Vector4() }, way = { value: new T.Vector2(1, 0) }
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
  material.customProgramCacheKey = () => 'mown-turf'
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, trodUniforms, { field, way })
    shader.vertexShader = noiseLib + wheelPaths + trodLib + /* glsl */ `
      attribute vec4 root, place;
      attribute vec2 leader;
      uniform vec4 field;
      uniform vec2 way;
    ` + shader.vertexShader.replace('#include <beginnormal_vertex>', /* glsl */ `
      vec2 quarter = place.z<1. ? vec2(1.,0.) : place.z<2. ? vec2(0.,1.) : place.z<3. ? vec2(-1.,0.) : vec2(0.,-1.);
      vec2 spot = place.xy+vec2(quarter.x*root.x-quarter.y*root.y,quarter.y*root.x+quarter.x*root.y);
      vec2 land = spot+modelMatrix[3].xz;
      vec2 at = field.xy+vec2(dot(spot,way),dot(spot,vec2(-way.y,way.x)));
      float range = distance(cameraPosition,vec3(land.x,modelMatrix[3].y,land.y));
      float keep = min(1.,pow(${whole}/max(range,.1),${thin}))*(1.-smoothstep(${reach - 7}.,${reach - 1}.,range));
      // Never drawn, however thick the sod, so work out no more of it.
      if(root.z>${spare}*keep){ gl_Position = vec4(2.,2.,2.,1.); return; }
      // Dead blades lie in the thatch. Clover spreads in patches that thin out at the edge.
      vec2 middle = place.xy+vec2(quarter.x*leader.x-quarter.y*leader.y,quarter.y*leader.x+quarter.x*leader.y);
      vec2 patchAt = middle+modelMatrix[3].xz;
      float dry = step(root.w,.20+.30*landNoise(patchAt/4.3+7.)), own = fract(root.w*37.7);
      float clover = (1.-dry)*step(.47+.25*own,landNoise(patchAt/1.3-17.));
      if(clover>0.){ spot = middle; land = patchAt; at = field.xy+vec2(dot(spot,way),dot(spot,vec2(-way.y,way.x))); }
      // Thick and thin by the stride, with the mower's own tufts in it.
      float stand = landNoise(land/1.7+31.), tuft = landNoise(land/.31);
      float edge = max(abs(at.x)-field.z,abs(at.y)-field.w)+3.*(stand-.5);
      vec3 paths = abs(at.x)<6. ? wheelPaths(at,field.w) : vec3(9.,1.,0.);
      float wear = paths.z*(1.-smoothstep(.08,.42,paths.x+.3*(tuft-.5)));
      float share = keep*(.5+.62*stand)*(1.-.9*wear)*step(edge,3.4);
      float stands = share>0. ? clamp(7.*(1.-root.z/share),0.,1.) : 0.;
      if(stands<=0.){ gl_Position = vec4(2.,2.,2.,1.); return; }
      float t = position.y, pressed = trodFlat(trodAt(land));
      float simple = step(2.5,position.z), leaflet = position.z-3.*simple;
      float turn = clover>0. ? 6.2832*fract(own*91.7)+2.0944*leaflet : normal.x+1.5708*place.z;
      vec2 ahead = vec2(cos(turn),sin(turn)), side = vec2(-ahead.y,ahead.x);
      float tall = (.032+.046*own*own)*(.62+.72*tuft)*(1.+1.9*smoothstep(0.,3.,edge))*mix(1.,.55,wear);
      tall = mix(tall,.024+.014*own,clover)*stands;
      float flatness = max(.92*dry,.85*pressed), lie = mix(.18+.62*normal.y,1.4,flatness);
      float up = tall*mix(1.,.22,flatness);
      vec3 rise = vec3(ahead.x*lie*tall*t*t,up*t*(1.32-.32*t),ahead.y*lie*tall*t*t);
      float wider = pow(max(keep,.02),-.5), half_ = (.0016+.0011*own)*wider*(1.-t*t);
      if(clover>0.){
        // A leaflet is narrow at the stalk and round beyond, a little cupped. Three points draw it as a wedge.
        float size = (.013+.007*fract(own*53.1))*sqrt(wider)*stands;
        float out_ = simple>0. ? 1.-t : t>.9 ? 1. : t>.1 ? .72 : 0.;
        half_ = .44*size*(simple>0. ? .93 : t>.1 ? 1. : .22);
        rise = vec3(ahead.x*size*out_,tall*mix(1.,.3,pressed)+.18*size*out_,ahead.y*size*out_);
        lie = -1.;
      }
      vec3 objectNormal = normalize(vec3(ahead.x*-.12*lie,1.,ahead.y*-.12*lie));
    `).replace('#include <begin_vertex>', /* glsl */ `
      vec3 transformed = vec3(spot.x+side.x*half_*position.x,-.004,spot.y+side.y*half_*position.x)+rise;
      vec3 blade = mix(mix(vec3(.128,.178,.046),vec3(.232,.236,.082),own),vec3(.335,.275,.140),dry);
      float fresh = fract(own*17.3);
      blade = mix(blade,mix(vec3(.112,.137,.050),vec3(.172,.188,.076),fresh),clover);
      // Finer than a pixel, a blade has no light and dark ends of its own.
      vColor.rgb = blade*mix(mix(mix(.34,1.36,t),.86+.2*t,clover),1.,smoothstep(6.,20.,range))*(.86+.28*tuft);
      ${tipSnow('t', 'land')}
    `)
    buryShader(shader, 'vec3(land.x,0.,land.y)')
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // Both faces of a blade take the light of the sod they stand in.
      normal *= faceDirection;`)
  }
  const root = new T.Group()
  root.visible = false
  root.name = 'turf'
  scene.add(root)
  const around = Math.ceil(reach / span)
  const wedges = rings.flatMap((from, ring) => {
    const shape = tile(Math.ceil(thick * (from ? spare * (whole / (from - 0.1)) ** thin : 1)), !ring)
    return Array.from({ length: sectors }, () => {
      const geometry = new T.InstancedBufferGeometry()
      for (const key of ['position', 'root', 'leader', 'normal'] as const) geometry.setAttribute(key, shape[key])
      geometry.setIndex(shape.index)
      const place = new T.InstancedBufferAttribute(new Float32Array(3 * (2 * around + 3) ** 2 / 2), 3)
      place.setUsage(T.DynamicDrawUsage)
      geometry.setAttribute('place', place)
      geometry.boundingSphere = new T.Sphere()
      geometry.instanceCount = 0
      const mesh = new T.Mesh(geometry, material)
      mesh.renderOrder = 2
      mesh.receiveShadow = true
      root.add(mesh)
      return { mesh, geometry, place }
    })
  })
  const box = Array.from(wedges, () => new T.Box3()), point = new T.Vector3()
  let on: Strip | undefined, i = NaN, j = NaN, k = NaN
  function lay(s: Strip, height: number) {
    const x = (i + 0.5) * span, z = (j + 0.5) * span, dx = x - s.x, dz = z - s.z
    root.position.set(x, s.y, z)
    field.value.set(dx * s.cos + dz * s.sin, dz * s.cos - dx * s.sin, s.width / 2, s.length / 2)
    way.value.set(s.cos, s.sin)
    for (const { geometry } of wedges) geometry.instanceCount = 0
    for (const b of box) b.makeEmpty()
    for (let v = -around; v <= around; v++) for (let u = -around; u <= around; u++) {
      // The nearest that the eye can come to it before the next time this is laid out.
      const away = Math.hypot(span * Math.max(0, Math.abs(u) - 1), span * Math.max(0, Math.abs(v) - 1), Math.max(0, height - 1))
      if (away > reach || stripDistance(s, x + u * span, z + v * span) > 4.6) continue
      const ring = rings.filter(from => away >= from).length - 1
      const n = ring * sectors + Math.floor((Math.atan2(v, u) / (2 * Math.PI) + 1) * sectors) % sectors
      const { geometry, place } = wedges[n]
      place.setXYZ(geometry.instanceCount++, u * span, v * span, Math.floor(4 * noise((i + u) * 7.31 + 0.5, (j + v) * 5.77 + 0.5)) & 3)
      box[n].expandByPoint(point.set((u - 0.6) * span, -0.1, (v - 0.6) * span)).expandByPoint(point.set((u + 0.6) * span, 0.3, (v + 0.6) * span))
    }
    wedges.forEach(({ mesh, geometry, place }, n) => {
      mesh.visible = geometry.instanceCount > 0
      if (!mesh.visible) return
      box[n].getBoundingSphere(geometry.boundingSphere!)
      place.clearUpdateRanges()
      place.addUpdateRange(0, 3 * geometry.instanceCount)
      place.needsUpdate = true
    })
  }
  return {
    material,
    update(eye: T.Vector3, fields: readonly Strip[]) {
      const s = fields.find(f => Math.abs(eye.y - f.y) < reach && stripDistance(f, eye.x, eye.z) < reach)
      root.visible = !!s
      if (!s) return
      const u = Math.floor(eye.x / span), v = Math.floor(eye.z / span), h = Math.floor(eye.y - s.y)
      if (on === s && u === i && v === j && h === k) return
      on = s
      i = u
      j = v
      k = h
      lay(s, h)
    },
    hide() {
      root.visible = false
    },
  }
}
