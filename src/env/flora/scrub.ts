import { bury, trodLib, trodUniforms } from '../snowCover'
import { seat } from '../close/seat'
import { lastSoil } from '../ecology'
import * as T from 'three'
import { surveyAltitude, clamp, random, stripDistance, strips } from '../../land'
import { temporalSurface } from '../../render/post/surface'
import { discharge, enlist } from '../../roam'
import { region, workerName } from '../../worldsim'
import { lanes } from '../lanes'
import { leafBump, leafLambert, leafShapes, piece, shadeAt, standBeam } from './leaves'
import { landPlots } from './plots'
import { club, fern, layers, mat, plot, shapes, shrub, stride, tussock, type Plot } from './scrubPlots'
import { transmission } from './transmission'
import { plantMotion, type PlantWind } from './wind'

// The mat between ankle and waist: dwarf shrubs, tussocks, ferns and devil's
// club. Modelled leaves carry it from underfoot to where it is only a colour.
// A plant is drawn whole, then plainer, then as a few large sprigs.
const bands: [number, number][] = [[0, 13], [13, 46], [46, 400]]

type P = [number, number, number]
// Unit plants, one metre across and one high, standing at the origin.
export function plantShape(kind: number, level: number) {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [], sprigs: number[] = [], edges: number[] = []
  const rng = random(7129 + 31 * kind)
  // `sprig` places a corner on one of the pieces that leaves.ts draws: how far
  // along it, how far to one side, and which. `face` is the way it looks, and
  // `edge` what a blade grows wider by from further off.
  function vertex([x, y, z]: P, value: number, dry = 0, sprig: P = [0, 0, 0], face: P = [0, 0, 0], edge = [0, 0]) {
    sprigs.push(...sprig)
    edges.push(...edge)
    positions.push(x, y, z)
    // Leaves share the light of the crown they belong to.
    const up = kind === shrub ? .32 + .5 * y : kind === club || kind === mat ? 1.3 : .75, m = Math.hypot(x, up, z)
    const n = face.map((c, k) => 1.4 * c + [x, up, z][k] / m), l = Math.hypot(...n)
    normals.push(n[0] / l, n[1] / l, n[2] / l)
    colors.push(value * (1 + .5 * dry), value * (1 + .1 * dry), value * (1 - .2 * dry))
    return positions.length / 3 - 1
  }
  const face = (a: number, b: number, c: number) => indices.push(a, b, c)
  if (kind === shrub) {
    // Wiry twigs spread from one foot and carry leaves all the way up. Most
    // shrubs stand half as high as they are wide, so stretch the leaves to suit.
    const twigs = [9, 8, 9][level], leaves = [7, 3, 1][level], long = [.19, .27, .44][level], squat = .5
    for (let i = 0; i < twigs; i++) {
      const a = i * 2.39996 + .7 * rng(), out = .09 + .37 * Math.sqrt(i / twigs), c = Math.cos(a), s = Math.sin(a)
      const h = (1 - 1.7 * out * out) * (.74 + .3 * rng()), own = .86 + .3 * rng()
      const at = (t: number): P => [c * out * t ** 1.3, h * t, s * out * t ** 1.3]
      if (level === 0)
        face(vertex([-s * .012, -.06, c * .012], .3, .8), vertex([s * .012, -.06, -c * .012], .3, .8), vertex(at(.95), .5, .6))
      for (let k = 0; k < leaves; k++) {
        const t = level === 2 ? .1 + .4 * rng() : .3 + .62 * (k + .5 * rng()) / leaves, foot = at(t)
        // Leaves turn every way about the twig and lean up towards the light.
        const b = a + (k % 2 ? 1 : -1) * (.5 + 1.5 * rng()), rise = level === 2 ? 1 + .9 * rng() : .15 + .95 * rng()
        const m = Math.hypot(1, rise), d: P = [Math.cos(b) / m, rise / m, Math.sin(b) / m]
        const roll = rng() * Math.PI, sx = -Math.sin(b) * Math.cos(roll) - d[1] * Math.cos(b) * Math.sin(roll)
        const sy = Math.hypot(d[0], d[2]) * Math.sin(roll), sz = Math.cos(b) * Math.cos(roll) - d[1] * Math.sin(b) * Math.sin(roll)
        const L = long * (.75 + .5 * rng()), w = L * [.4, .42, .48][level], light = (.42 + .8 * h * t / .95) * own, dry = rng() ** 4
        const point = (f: number, side: number): P =>
          [foot[0] + L * f * d[0] + w * side * sx, foot[1] + (L * f * d[1] + w * side * sy) / squat, foot[2] + L * f * d[2] + w * side * sz]
        const [p, q] = [-1, 1].map(side => vertex(point(level === 2 ? -.2 : 0, side), light * .72, dry, [0, side, piece.spray]))
        const [l, r] = [-1, 1].map(side => vertex(point(1, side), light * 1.22, dry, [1, side, piece.spray]))
        face(p, l, q)
        face(q, l, r)
      }
    }
  } else if (kind === mat) {
    // Blueberry, crowberry and bearberry creep. Their leaves lie over the
    // ground in a loose rug with no foot to be seen.
    const leaves = [84, 30, 10][level], long = [.15, .22, .34][level]
    for (let i = 0; i < leaves; i++) {
      const a = i * 2.39996 + rng(), out = .47 * Math.sqrt((i + .5) / leaves) * (.8 + .35 * rng()), h = (1 - 1.9 * out * out) * (.35 + .65 * rng())
      const b = rng() * Math.PI * 2, c = Math.cos(b), s = Math.sin(b), L = long * (.7 + .6 * rng()), w = L * [.3, .38, .4][level]
      const x = Math.cos(a) * out, z = Math.sin(a) * out, light = .45 + .7 * h, dry = rng() ** 4
      const ends = [0, 1].flatMap(t => [-1, 1].map(side => vertex([x + c * L * t - s * w * side, h - (t ? 0 : .4) + .07 * side, z + s * L * t + c * w * side],
        light * (t ? 1.2 : .7), dry, [t, side, piece.spray])))
      face(ends[0], ends[2], ends[1])
      face(ends[1], ends[2], ends[3])
    }
  } else if (kind === tussock) {
    // Old straw hangs about the foot and this year's leaves arch out of it.
    const blades = [36, 13, 6][level], wide = [.0072, .024, .085][level], joints = [4, 2, 1][level]
    for (let i = 0; i < blades; i++) {
      const a = i * 2.39996 + .7 * rng(), c = Math.cos(a), s = Math.sin(a)
      const low = i % 3 === 0, reach = (low ? .5 : .16 + .3 * rng()), h = low ? .3 + .2 * rng() : .68 + .32 * rng()
      const dry = low ? .9 : .5 * rng(), w = wide * (.8 + .5 * rng()), r = .1 * rng(), droop = low ? 1.5 : .5 + .5 * rng(), twist = .5 * (rng() - .5)
      let foot: number[] = []
      for (let k = 0; k <= joints; k++) {
        // It leaves the ground steeply and bends over more and more towards the tip.
        const t = k / joints, out = r + reach * t ** 1.8, y = level === 2 ? h * t - .08 : h * (t * (1 + droop) - droop * t * t) / (low ? 1.2 : 1) - .08 * (1 - t)
        const width = w * (1 - t ** 3) * (.75 + .6 * t), turn = twist * t, light = .42 + .9 * t
        const row = (t === 1 ? [0] : [-1, 1]).map(side => {
          const u = -s * side * width + c * side * width * turn, v = c * side * width + s * side * width * turn
          return vertex([c * out + u, y, s * out + v], light, dry, [t, side, piece.blade], [-.45 * c, .3, -.45 * s], level ? [0, 0] : [u, v])
        })
        if (k) {
          face(foot[0], foot[1], row[0])
          if (row.length > 1) face(row[0], foot[1], row[1])
        }
        foot = row
      }
    }
  } else if (kind === fern) {
    // One strip to a frond, bent along its stalk and folded down either side of
    // it. The shader cuts the leaflets out, the same ones from near and far.
    const fronds = [10, 8, 6][level], joints = [6, 3, 2][level], half = .175
    for (let i = 0; i < fronds; i++) {
      const young = i % 5 === 4, a = i * 2 * Math.PI / fronds + .6 * rng(), c = Math.cos(a), s = Math.sin(a), size = young ? .62 : .82 + .2 * rng()
      const h = size * (young ? 1.1 : .92 + .16 * rng()), far = size * (young ? .22 : .46 + .1 * rng()), roll = .5 * (rng() - .5), bow = .24 * (rng() - .5), own = (Math.floor(97 * rng()) + .5) / 97, dry = rng() ** 3
      // A frond climbs, leans out and hangs at the tip.
      const at = (t: number): P => {
        const out = far * t ** 1.25, over = bow * t * t
        return [c * out - s * over, h * (1.62 * t - .98 * t * t) / .67 - .05, s * out + c * over]
      }
      let before: number[] = []
      for (let k = 0; k <= joints; k++) {
        const t = .02 + .98 * k / joints, here = at(t), next = at(t + .02), fall = [next[0] - here[0], next[1] - here[1], next[2] - here[2]]
        const m = Math.hypot(...fall), along = fall.map(n => n / m), light = .5 + .62 * t
        // Square to the stalk, on the level, and then rolled a little.
        const l = Math.hypot(along[0], along[2]), flat: P = [-along[2] / l, 0, along[0] / l]
        const up: P = [flat[1] * along[2] - flat[2] * along[1], flat[2] * along[0] - flat[0] * along[2], flat[0] * along[1] - flat[1] * along[0]]
        const sign = up[1] < 0 ? -1 : 1, wide = half * size
        const row = (level ? [-1, 1] : [-1, 0, 1]).map(side => {
          const lift = side * roll - (level ? 0 : Math.abs(side) * (.2 + .35 * t)), p = here.map((n, q) => n + wide * (side * flat[q] + lift * sign * up[q])) as P
          return vertex(p, light * (side ? 1.05 : .9), dry, [t, side, piece.frond + .4 * own], up.map((n, q) => sign * n + .35 * side * flat[q]) as P)
        })
        if (k) for (let q = 1; q < row.length; q++) {
          face(before[q - 1], before[q], row[q - 1])
          face(row[q - 1], before[q], row[q])
        }
        before = row
      }
    }
  } else {
    // A few thorny canes, each with leaves on long stalks about its upper part.
    // The young ones at the top are small and upright, the old ones wide and level.
    const canes = 3, leaves = [12, 9, 6][level]
    const stems = Array.from({ length: canes }, (_, i) => {
      const a = i * 2.1 + 1.2 * rng(), out = .1 + .16 * rng()
      return { x: Math.cos(a) * out, z: Math.sin(a) * out, h: [.94, .72, .56][i] + .06 * rng() }
    })
    if (level < 2) for (const { x, z, h } of stems) for (const turn of level ? [0] : [0, 1.57]) {
      const w = .034, c = w * Math.cos(turn), s = w * Math.sin(turn)
      const [p, q, u, v] = [0, 1].flatMap(t => [-1, 1].map(side => vertex([x * (.45 + .55 * t) + side * c, t ? h : -.05, z * (.45 + .55 * t) + side * s], t ? .8 : .5, .9, [t, side, piece.cane])))
      face(p, q, u)
      face(u, q, v)
    }
    for (let i = 0; i < leaves; i++) {
      const stem = stems[i % canes], rank = Math.floor(i / canes) / Math.ceil(leaves / canes), a = i * 2.39996 + .8 * rng()
      const young = rank === 0, reach = young ? .07 : .14 + .1 * rng(), r = level === 2 ? .27 + .06 * rng() : (young ? .13 : .175 + .06 * rng()) * (level ? 1.12 : 1)
      const c = Math.cos(a), s = Math.sin(a), h = stem.h * (1 - .5 * rank) + (young ? .06 : .02), dry = rng() ** 3, own = (Math.floor(97 * rng()) + .5) / 97
      const x = stem.x + c * reach, z = stem.z + s * reach, light = .5 + .55 * h
      // It looks up and a little outwards, more the further down it hangs.
      const tilt = young ? -.25 : .2 + .5 * rng() * (.4 + rank), roll = .6 * (rng() - .5)
      const spread = (ahead: number, side: number, sag: number, value: number, bend = 0) => {
        const d = Math.hypot(ahead, side), drop = sag * d * d, u = ahead * Math.cos(tilt) - drop * Math.sin(tilt) * .4, y = -ahead * Math.sin(tilt) - drop + roll * side + bend
        const slope = 2 * sag, nx = Math.sin(tilt) + slope * ahead, nz = -roll + slope * side, m = Math.hypot(nx, 1, nz)
        return vertex([x + r * (c * u - s * side), h + r * y, z + r * (s * u + c * side)], light * value, dry * (.5 + d), [ahead, side, (level === 2 ? piece.palms : piece.palm) + .4 * own],
          [(c * nx - s * nz) / m, 1 / m, (s * nx + c * nz) / m])
      }
      if (level < 2) {
        const w = level ? .008 : .0045
        face(vertex([stem.x - s * w, h - .1, stem.z + c * w], .7, .5), vertex([stem.x + s * w, h - .1, stem.z - c * w], .7, .5), vertex([x, h, z], .9, .3))
      }
      if (level) {
        // Four corners, and a middle that stands above them.
        const [front, back, side] = level === 2 ? [1, -1, 1] : [1.03, -.62, .95], sag = level === 2 ? .12 : .22
        const rim = [[back, -side], [front, -side], [front, side], [back, side]].map(([u, v]) => spread(u, v, sag, 1.05))
        if (level === 2) {
          face(rim[0], rim[1], rim[2])
          face(rim[0], rim[2], rim[3])
        } else {
          const middle = spread(0, 0, sag, .85)
          for (let k = 0; k < 4; k++) face(middle, rim[k], rim[(k + 1) % 4])
        }
        continue
      }
      // Bent over the veins that run out to its lobes, each lobe hanging its own way.
      const ways = [0, .8, 1.55, 2.3, 3.14, -2.3, -1.55, -.8], far = [1.06, 1.03, .92, .72, .3, .72, .92, 1.03], sag = .16 + .2 * rng()
      const middle = spread(0, 0, sag, .8), rings = [.5, 1].map(ring => ways.map((way, k) => spread(ring * far[k] * Math.cos(way), ring * far[k] * Math.sin(way), sag, ring < 1 ? .98 : 1.15, ring < 1 ? .03 + .05 * rng() : .16 * (rng() - .6))))
      for (let k = 0; k < 8; k++) {
        const next = (k + 1) % 8, [near, rim] = rings
        face(middle, near[k], near[next])
        face(near[k], rim[k], near[next])
        face(near[next], rim[k], rim[next])
      }
    }
  }
  return { positions, normals, colors, indices, sprigs, edges }
}

export function scrub(scene: T.Scene, shade: T.Texture, wind: PlantWind) {
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true, alphaToCoverage: true })
  temporalSurface(material, { reactive: .12, previousPosition: 'transformed+scrubSway(plantAirBefore)-scrubSway(plantAir)' })
  material.onBeforeRender = wind.measure
  // Seated materials share one compile hook, so name this shader apart from the grass.
  material.customProgramCacheKey = () => 'scrub'
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, trodUniforms, { treeShade: { value: shade } }, wind.uniforms)
    shader.vertexShader = plantMotion + trodLib + /* glsl */ `
      attribute vec4 root, form;
      attribute vec3 tone, sprig;
      attribute vec2 edge;
      varying vec3 onSprig;
      varying float beamLeft;
      flat varying float leafRanks;
      flat varying float snowHeld;
      attribute float spread;
      attribute vec2 grade, band;
      uniform sampler2D treeShade;
      // Share of the plant that stands, how far it has spread and grown.
      vec3 scrubShare() {
        float range=distance(cameraPosition,root.xyz), own=form.z, reach=form.w;
        // Hand over from one model to the next plant by plant, both whole for
        // a moment. Leave the last band to thin out one by one.
        float at=range*(.9+.2*own);
        float share=(band.x>0. ? smoothstep(.86*band.x,band.x,at) : 1.)*(1.-smoothstep(band.y,1.16*band.y,at));
        share*=1.-smoothstep(.72,1.,range/(reach*(.45+.55*own)));
        float far=smoothstep(.07*reach,.6*reach,range);
        return vec3(share,1.+spread*far,1.+.3*far);
      }
      vec3 scrubSway(mat4 air) {
        vec2 flow=plantWind(air,root.xyz,.4*form.z);
        float speed=length(flow);
        if(speed<=0. || position.y<=0.) return vec3(0.);
        float push=air[0].w*plantLoad(speed,90.)*form.x*position.y*position.y;
        float beat=.7+.3*plantBeat(air,1.2+.9*form.z,form.z*40.+3.*position.x);
        return vec3(flow.x/speed,-.25,flow.y/speed)*(.34*push*beat);
      }
    ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      vec3 scrubbed=scrubShare();
      // Most of the ring lies outside the view. Drop it before the wind.
      vec3 placed=(viewMatrix*vec4(root.xyz,1.)).xyz;
      float slack=2.+4.*root.w;
      if(scrubbed.x<=.01 || placed.z>slack || abs(placed.x)*projectionMatrix[0][0]>max(0.,-placed.z)+slack*(1.+projectionMatrix[0][0])) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      float ca=cos(form.y), sa=sin(form.y);
      mat2 facing=mat2(ca,sa,-sa,ca);
      vec3 objectNormal=vec3(facing*normal.xz,normal.y).xzy;
      objectNormal.xz-=.6*grade;
    `).replace('#include <begin_vertex>', `
      onSprig=sprig;
      // A wide bush has more leaves, not larger ones.
      leafRanks=clamp(floor(2.6*root.w+.5),2.,5.);
      // Wind that strips the ground strips what is low on it too.
      snowHeld=snowFrame.w>0. ? snowDepth(root.xz)/snowFrame.w : 1.;
      // A fine blade widens as it nears the size of a pixel.
      vec3 stands=position;
      stands.xz+=edge*(1.1*smoothstep(3.,11.,distance(cameraPosition,root.xyz)));
      // Snow bears leaves down, and most at the ends of what reaches out.
      float burden=snowFrame.w>0. ? smoothstep(0.,.14,snowFrame.w*snowHeld) : 0.;
      stands.y*=1.-burden*(.12+.5*min(1.,dot(stands.xz,stands.xz)*3.5));
      vec3 transformed=vec3(facing*stands.xz*(root.w*scrubbed.y),0.).xzy*scrubbed.x;
      transformed.y=stands.y*form.x*scrubbed.z*scrubbed.x+dot(grade,transformed.xz)-.03;
      vec3 swept=scrubSway(plantAir)*scrubbed.x;
      // A wheel over any part of it breaks the whole plant down along the track.
      float pressed=trodNear(root.xz,min(.35,.35*root.w));
      if(pressed>0.) {
        vec2 way=trodWay(root.xz,vec2(ca,sa));
        swept=mix(swept,max(0.,transformed.y)*vec3(.8*way.x,-.88,.8*way.y),pressed);
      }
      transformed+=root.xyz+swept;
      vec2 shadeHere=${shadeAt('root.xz')};
      // Single leaves blur into the tone of the whole plant.
      vColor.rgb=mix(vColor.rgb,vec3(.78+.16*position.y),.6*smoothstep(45.,240.,distance(cameraPosition,root.xyz)));
      vColor.rgb*=tone*(.66+.34*shadeHere.g);
    `).replace('#include <shadowmap_vertex>', standBeam('root.xyz'))
    shader.fragmentShader = 'varying vec3 onSprig;\nvarying float beamLeft;\nflat varying float leafRanks, snowHeld;\n' + transmission + shader.fragmentShader
      // The weather whitens leaves by their colour alone (src/weather/sky.ts). These know
      // which way they face, so they take their own snow below and leave it no hook.
      .replace('#include <color_fragment>', `
        ${T.ShaderChunk.color_fragment}
        // How far inside its edge this point lies, 0 to 1, and how far it stands out of the leaf, in metres.
        float leafInside=1., leafHeight=0.;
        if(onSprig.z>.5) {
          float along=onSprig.x, side=abs(onSprig.y), shape, cover=1.;
          vec2 fine=fwidth(onSprig.xy);
          float metres=(length(dFdx(vViewPosition))+length(dFdy(vViewPosition)))/max(1.e-6,length(dFdx(onSprig.xy))+length(dFdy(onSprig.xy)));
          if(onSprig.z<1.5) {
            // A spray: small round leaves in pairs along a stem.
            float ranks=leafRanks, onLeaves=6.*ranks, blur=max(fine.x*onLeaves,.5*ranks*fine.y);
            // Further off a sprig shows fewer and larger leaves, each still a few pixels wide.
            float fewer=exp2(ceil(max(0.,log2(max(blur,.001)/.32))));
            if(fewer>1.) {
              ranks=max(1.,floor(leafRanks/fewer+.5));
              onLeaves=max(2.,6.*leafRanks/fewer);
              blur=max(fine.x*onLeaves,.5*ranks*fine.y);
            }
            // Leaves lie two deep and more on either side of the stem, each rank half a leaf on.
            float deep=min(ranks-1.,floor(side*ranks)), row=along*onLeaves-.7*side+.5*deep+(onSprig.y>0. ? .5 : 0.), lot=floor(row);
            float own=leafLot(lot+7.*deep,step(0.,onSprig.y)), roll=.7*(own-.5);
            vec2 leaf=vec2(row-lot-.5,side*ranks-deep-.5)+vec2(.5*(fract(own*7.3)-.5),.5*(fract(own*13.7)-.5));
            float tilt=1.5*roll+.5*(onSprig.y>0. ? 1. : -1.);
            leaf=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*leaf*vec2(2.3,1.75)*(1.+.7*fract(own*29.1));
            // Widest beyond the middle, and drawn in to the stalk.
            leaf.x*=1.+.28*leaf.y;
            // The spray narrows to its tip, a leaf at a time.
            float mid=(lot+.5)/onLeaves, spread=1.05-.85*mid*mid-.35*fract(own*41.7);
            shape=max(own<.08 || (deep+.5)/ranks>spread ? -1. : 1.-dot(leaf,leaf),along<.9 ? min(1.,(.035-side)*12.) : -1.);
            leafInside=clamp(shape,0.,1.);
            // Too small to tell apart, leaves are only a thinner cover.
            float oval=(1.02-.8*along*along-side)*2.;
            cover=mix(1.,.8,smoothstep(.35,.9,blur));
            shape=mix(shape,oval,smoothstep(.35,.9,blur));
            // A pale rib with veins off it, each leaf folded a little and held its own way, and no two the same.
            float near=1.-smoothstep(.15,.6,blur), veins=1.-smoothstep(.03,.1,blur), vein=fract(2.6*leaf.y-2.2*abs(leaf.x))-.5;
            vec3 leafy=vec3(1.)+near*(.45*(own-.45)-.3*smoothstep(.6,1.,dot(leaf,leaf))+.24*(1.-smoothstep(.0,.13,abs(leaf.x)))+veins*.13*(4.*vein*vein-.4));
            // One leaf in a dozen has turned already.
            leafy*=mix(vec3(1.),vec3(1.5,1.05,.7),near*step(.92,fract(own*57.3))*.8);
            diffuseColor.rgb*=leafy;
            leafHeight=near*metres/onLeaves*(.42*dot(leaf,vec2(fract(own*17.9)-.5,fract(own*23.3)-.5))*2.+.2*abs(leaf.x)-.1*dot(leaf,leaf)+veins*.05*(1.-4.*vein*vein));
            shape=clamp(shape/max(fwidth(shape),.0001)+.5,0.,1.);
          } else if(onSprig.z<2.5) {
            float own=fract((onSprig.z-2.)*2.5);
            vec4 frond=fernFrond(onSprig.xy,fine,floor(own*97.)/97.);
            leafInside=clamp(4.*frond.x,0.,1.);
            leafHeight=.012*metres*frond.y;
            diffuseColor.rgb*=frond.z;
            cover=frond.w;
            shape=clamp(frond.x/max(24.*fine.x+4.*fine.y,.0001)+.5,0.,1.);
          } else if(onSprig.z<3.5 || onSprig.z>5.5) {
            float pixel=max(fine.x,fine.y), own=floor(fract((onSprig.z-floor(onSprig.z))*2.5)*97.)/97.;
            vec4 leaf;
            if(onSprig.z>5.5) {
              leaf=palmCrowd(onSprig.xy,pixel);
              own=leaf.w;
              // Leaves of a pixel or two run together.
              float blur=smoothstep(.12,.3,3.3*pixel);
              leaf.x=mix(leaf.x,1.-length(onSprig.xy),blur);
              cover=mix(1.,.62,blur);
              pixel*=mix(3.3,1.,blur);
            } else {
              leaf=vec4(palmLeaf(onSprig.xy,own,pixel),own);
              float blur=smoothstep(.12,.34,pixel);
              leaf.x=mix(leaf.x,.86-length(onSprig.xy-vec2(.12,0.)),blur);
              cover=mix(1.,.8,blur);
            }
            leafInside=clamp(9.*leaf.x,0.,1.);
            float near=1.-smoothstep(.02,.07,pixel);
            leafHeight=near*.055*metres*leaf.y;
            // Between the veins it is a deeper green, and it turns from the edge inwards.
            diffuseColor.rgb*=(1.+near*(.34*leaf.z+.16*(leaf.y-.7)))*(.82+.36*own);
            diffuseColor.rgb*=mix(vec3(1.),vec3(1.42,1.02,.6),.75*smoothstep(.72,1.,own)*(1.-smoothstep(.0,.13,leaf.x)));
            shape=clamp(leaf.x/max(pixel,.0001)+.5,0.,1.);
          } else if(onSprig.z<4.5) {
            // A blade of sedge, channelled along its rib.
            float seen=1.-smoothstep(.12,.4,fine.y);
            diffuseColor.rgb*=1.+seen*(.1*cos(onSprig.y*17.)-.16*(1.-smoothstep(.02,.16,side))+.08);
            leafHeight=.45*metres*side;
            shape=1.;
          } else {
            // A cane of devil's club, thick with thorns.
            float row=along*46., thorn=leafLot(floor(row),step(0.,onSprig.y)), spike=.42*(1.-side)*(1.-side)-abs(row-floor(row)-.5+.3*(side-.3));
            float seen=1.-smoothstep(.12,.4,46.*fine.x);
            shape=max(clamp((.24-side)/max(fine.y,.0001)+.5,0.,1.),seen*step(side,.45+.55*thorn)*clamp(spike/max(46.*fine.x,.0001)+.5,0.,1.));
            diffuseColor.rgb*=side<.24 ? 1.15-1.6*side*side*8.+.25*(thorn-.5) : 1.35;
            leafHeight=metres*.24*sqrt(max(0.,1.-pow(side/.24,2.)));
          }
          diffuseColor.a*=cover*shape;
          if(diffuseColor.a<.05) discard;
        }
      `)
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${leafShapes}${leafBump}`)
      .replace('#include <lights_lambert_pars_fragment>', leafLambert)
      // Both faces of a leaf take the light of the crown.
      .replace('#include <normal_fragment_maps>', `
        normal=leafBump(normal*faceDirection,leafHeight);
        #ifdef WX_CLOUD_LIGHT
          float lying=max(.5*wxSnow,smoothstep(0.,.09,wxLying.x)*snowHeld);
          if(lying>0.) {
            // It settles on what looks up at the sky, in lumps, and leaves the edges and all that hangs bare.
            float range=length(vViewPosition);
            vec3 flat_=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
            flat_*=dot(flat_,vViewPosition)<0. ? -1. : 1.;
            float up=mix(inverseTransformDirection(flat_,viewMatrix).y,.62,smoothstep(12.,40.,range));
            vec3 where=cameraPosition+wxRay;
            float lump=textureLod(wxField,where.xz*.9+where.y*.61,0.).b;
            float held=smoothstep(.62,.8,.75*up+.7*lump+.3*lying-.12)*smoothstep(.05,.45,leafInside+.4*(lump-.5));
            diffuseColor.rgb=mix(diffuseColor.rgb*(1.-.15*lying),vec3(.8,.85,.9),held*lying);
            normal=normalize(mix(normal,leafBump(viewMatrix[1].xyz,.025*lump+.006*min(leafInside,.6)),.7*held));
          }
        #endif
      `)
  }
  seat(material, 'root.xyz')
  bury(material, 'root.xyz')

  const group = new T.Group()
  group.matrixAutoUpdate = group.matrixWorldAutoUpdate = false
  group.name = 'scrub'
  // Where the instances of one model live. A stand can need far more of one
  // kind than of another, so each buffer grows as the ground asks for it.
  function house(g: T.InstancedBufferGeometry, array: Float32Array) {
    const data = new T.InstancedInterleavedBuffer(array, stride)
    data.setUsage(T.DynamicDrawUsage)
    for (const [name, size, offset] of [['root', 4, 0], ['form', 4, 4], ['grade', 2, 8], ['tone', 3, 10], ['spread', 1, 14]] as const)
      g.setAttribute(name, new T.InterleavedBufferAttribute(data, size, offset))
    return data
  }
  const batches = bands.map((band, level) => shapes.map((_, kind) => {
    const { positions, normals, colors, indices, sprigs, edges } = plantShape(kind, level)
    const g = new T.InstancedBufferGeometry(), n = positions.length / 3
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setAttribute('sprig', new T.Float32BufferAttribute(sprigs, 3))
    g.setAttribute('edge', new T.Float32BufferAttribute(edges, 2))
    g.setAttribute('band', new T.Float32BufferAttribute(Array.from({ length: 2 * n }, (_, i) => band[i % 2]), 2))
    g.setIndex(indices)
    g.instanceCount = 0
    const array = new Float32Array(512 * stride)
    const mesh = new T.Mesh(g, material)
    mesh.receiveShadow = true
    mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
    mesh.renderOrder = 2
    mesh.visible = false
    group.add(mesh)
    return { g, mesh, array, data: house(g, array), near: band[0] * .86 / 1.1, far: band[1] * 1.16 / .9, n: 0 }
  }))
  scene.add(group)
  // Plots are laid out away from the page, which only copies them. Until one
  // comes back it stands empty.
  let worker = typeof Worker === 'undefined' ? undefined :
    enlist(new Worker(new URL('./scrub.worker.ts', import.meta.url), { type: 'module', name: workerName() }))
  type Order = { plot: Plot; i: number; j: number; layer: number }
  const jobs = worker && lanes<Order>(worker, 6)
  const orders = new Set<Order>()
  let fresh = false, waited = 0
  const lay = (i: number, j: number, layer: number) => {
    if (!worker) return plot(i, j, layers[layer])
    const empty: Plot = { plants: new Float32Array(), ends: new Uint32Array(shapes.length + 1), low: 0, high: 0 }
    orders.add({ plot: empty, i, j, layer })
    return empty
  }
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<Plot & { id: number; failed?: boolean }>) => {
      const order = jobs!.settle(data)
      if (!order) return
      const { i, j, layer } = order, { pitch } = layers[layer]
      // The worker does not know of strips the pilot has staked.
      const staked = strips.some(s => s.staked && stripDistance(s, (i + .5) * pitch, (j + .5) * pitch) < 60 + pitch)
      const { plants, ends, low, high } = staked ? plot(i, j, layers[layer]) : data
      Object.assign(order.plot, { plants, ends, low, high })
      fresh = true
    }
    worker.onerror = () => {
      discharge(worker)?.terminate()
      worker = undefined
      orders.clear()
      cached = grids()
      last.x = Infinity
    }
    material.addEventListener('dispose', () => discharge(worker)?.terminate())
  }
  function dispatch() {
    for (const order of orders) {
      const { i, j, layer } = order, { pitch, reach } = layers[layer]
      // Passed by since it was asked for.
      const gone = Math.max(Math.abs((i + .5) * pitch - last.x), Math.abs((j + .5) * pitch - last.z)) > reach + 2 * pitch
      if (!gone && !jobs!.send(order, { i, j, layer })) return
      orders.delete(order)
    }
  }
  const grids = () => layers.map((l, k) => landPlots(l.pitch, Math.ceil(l.reach / l.pitch), (i, j) => lay(i, j, k), worker ? Infinity : l.budget))
  let cached = grids(), settled = false, land = region
  const last = new T.Vector3(Infinity, 0, 0)
  // Room for the walk to the next refresh. From the air it can be longer: nothing there is close enough to tell.
  let step = 3

  function room(b: typeof batches[number][number], more: number) {
    if (b.n + more <= b.array.length) return
    let size = 2 * b.array.length
    while (size < b.n + more) size *= 2
    const grown = new Float32Array(size)
    grown.set(b.array.subarray(0, b.n))
    b.array = grown
  }
  /** Hand the plants of one plot to every model that may have to draw them. */
  function take({ plants, ends, low, high }: Plot, left: number, top: number, pitch: number, reach: number) {
    if (!plants.length) return
    const x = Math.max(left - last.x, last.x - left - pitch, 0), y = Math.max(low - last.y, last.y - high, 0), z = Math.max(top - last.z, last.z - top - pitch, 0)
    const near = Math.sqrt(x * x + y * y + z * z) - step
    if (near > reach) return
    const far = Math.hypot(Math.max(last.x - left, left + pitch - last.x), Math.max(last.y - low, high - last.y), Math.max(last.z - top, top + pitch - last.z)) + step
    // Plants with less in them than this have all thinned out here.
    const least = (near / reach - .45) / .55
    for (let kind = 0; kind + 1 < ends.length; kind++) {
      const from = ends[kind] * stride
      let to = ends[kind + 1] * stride
      while (to > from && plants[to - stride + 6] < least) to -= stride
      if (to === from) continue
      for (const row of batches) {
        const b = row[kind]
        if (far < b.near || near > b.far) continue
        room(b, to - from)
        if (near >= b.near && far <= b.far) {
          b.array.set(plants.subarray(from, to), b.n)
          b.n += to - from
          continue
        }
        for (let at = from; at < to; at += stride) {
          const range = Math.hypot(plants[at] - last.x, plants[at + 1] - last.y, plants[at + 2] - last.z)
          if (range + step < b.near || range - step > b.far) continue
          for (let c = 0; c < stride; c++) b.array[b.n++] = plants[at + c]
        }
      }
    }
  }

  return (eye: T.Vector3, tint: number, bare: boolean, reset: boolean) => {
    group.visible = false
    if (reset) {
      orders.clear()
      cached = grids()
      last.x = Infinity
    }
    if (bare || eye.y > lastSoil + 300 || eye.y - surveyAltitude(eye.x, eye.z) > 300) return
    group.visible = true
    material.color.setHex(tint)
    const moved = last.distanceToSquared(eye) > step * step || land !== region
    land = region
    if (worker) dispatch()
    // Gather a few plots that have come back before taking them in.
    const arrived = fresh && (!jobs!.size || ++waited > 6)
    if (!moved && settled && !arrived) return
    fresh = false
    waited = 0
    const above = eye.y - surveyAltitude(eye.x, eye.z)
    if (moved) {
      last.copy(eye)
      step = clamp(.12 * above, 3, 20)
    }
    for (const row of batches) for (const b of row) b.n = 0
    settled = true
    cached.forEach((plots, k) => {
      const { pitch, reach } = layers[k]
      // From the air the short layers would only be planted to be thrown away.
      if (above > reach) return
      const complete = plots(Math.floor(last.x / pitch), Math.floor(last.z / pitch), (plot, i, j) => take(plot, i * pitch, j * pitch, pitch, reach))
      settled &&= complete
    })
    if (worker) dispatch()
    for (const row of batches) for (const b of row) {
      b.g.instanceCount = b.n / stride
      b.mesh.visible = b.n > 0
      if (b.data.array !== b.array) {
        // Frees the old buffer on the card.
        b.g.dispose()
        b.data = house(b.g, b.array)
      }
      if (!b.n) continue
      b.data.clearUpdateRanges()
      b.data.addUpdateRange(0, b.n)
      b.data.needsUpdate = true
    }
  }
}
