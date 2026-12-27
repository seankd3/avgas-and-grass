import { bury, trodLib, trodUniforms } from '../snowCover'
import { seat } from '../close/seat'
import * as T from 'three'
import { surveyAltitude, apron, bank, barren, clamp, ecology, noise, random, smooth, stripDistance, stripsBy } from '../../land'
import { nearSupply } from '../../places/settlements'
import { temporalSurface } from '../../render/post/surface'
import { freshwaterKind, region, wayGap } from '../../worldsim'
import { trailGap } from '../../wildlife/trails'
import { nearPier } from '../alpine/footprint'
import { shadeSpan } from '../shade'
import { landPlots } from './plots'
import { transmission } from './transmission'
import { plantMotion, type PlantWind } from './wind'

// The mat between ankle and waist: dwarf shrubs, tussocks, ferns and devil's
// club. Modelled leaves carry it from underfoot to where it is only a colour.
export const shapes = ['shrub', 'tussock', 'fern', 'club', 'mat'] as const
const [shrub, tussock, fern, club, mat] = [0, 1, 2, 3, 4]

// Every layer reaches further with fewer plants. Each thins out plant by plant
// as the ones that stay `spread`, so the cover never ends in a ring. Far ones
// stand for a whole patch and `blend` towards the colour of the soil.
const layers = [
  { reach: 42, pitch: 8, each: 136, budget: 3, size: .8, spread: 1.2, blend: 0 },
  { reach: 130, pitch: 16, each: 110, budget: 2, size: 1, spread: 1.7, blend: .15 },
  { reach: 320, pitch: 32, each: 92, budget: 3, size: 1.2, spread: 2.6, blend: .35 },
]
// A plant is drawn whole, then plainer, then as a few large leaves.
const bands: [number, number][] = [[0, 13], [13, 46], [46, 400]]
const stride = 15

type P = [number, number, number]
type Tone = readonly [number, number, number]
const mix = (a: Tone, b: Tone, t: number): Tone => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

// Unit plants, one metre across and one high, standing at the origin.
export function plantShape(kind: number, level: number) {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [], sprigs: number[] = []
  const rng = random(7129 + 31 * kind)
  // `sprig` places a corner on a drawn sprig (1) or leaflet (2): how far along
  // it, how far to one side, and which.
  function vertex([x, y, z]: P, value: number, dry = 0, sprig: P = [0, 0, 0]) {
    sprigs.push(...sprig)
    positions.push(x, y, z)
    // Leaves share the light of the crown they belong to.
    const up = kind === shrub ? .32 + .5 * y : kind === club || kind === mat ? 1.3 : .75, m = Math.hypot(x, up, z)
    normals.push(x / m, up / m, z / m)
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
        if (level < 2) {
          const [p, q] = [-1, 1].map(side => vertex(point(0, side), light * .72, dry, [0, side, 1]))
          const [l, r] = [-1, 1].map(side => vertex(point(1, side), light * 1.22, dry, [1, side, 1]))
          face(p, l, q)
          face(q, l, r)
        } else face(vertex(point(-.3, -1), light * .72), vertex(point(.1, 1), light * .85), vertex(point(1, 0), light * 1.25, dry))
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
        light * (t ? 1.2 : .7), dry, level < 2 ? [t, side, 1] : [0, 0, 0])))
      face(ends[0], ends[2], ends[1])
      face(ends[1], ends[2], ends[3])
    }
  } else if (kind === tussock) {
    // Old straw hangs about the foot and this year's leaves arch out of it.
    const blades = [30, 13, 6][level], wide = [.013, .028, .085][level]
    for (let i = 0; i < blades; i++) {
      const a = i * 2.39996 + .7 * rng(), c = Math.cos(a), s = Math.sin(a)
      const low = i % 3 === 0, reach = (low ? .5 : .16 + .3 * rng()), h = low ? .3 + .2 * rng() : .68 + .32 * rng()
      const dry = low ? .9 : .5 * rng(), w = wide * (.8 + .5 * rng()), r = .1 * rng()
      const at = (out: number, y: number, side: number): P => [c * out - s * side, y, s * out + c * side]
      const p = vertex(at(r, -.08, -w), .42, dry), q = vertex(at(r, -.08, w), .42, dry)
      if (level === 2) face(p, q, vertex(at(r + reach, h, 0), 1.2, dry))
      else {
        const u = vertex(at(r + .36 * reach, .72 * h, -.8 * w), .92, dry), v = vertex(at(r + .36 * reach, .72 * h, .8 * w), .92, dry)
        face(p, q, u)
        face(u, q, v)
        face(u, v, vertex(at(r + reach, h * (low ? .55 : .94), 0), 1.3, dry))
      }
    }
  } else if (kind === fern) {
    const fronds = [8, 7, 5][level], pairs = [8, 2, 1][level]
    for (let i = 0; i < fronds; i++) {
      const a = i * 2 * Math.PI / fronds + .5 * rng(), c = Math.cos(a), s = Math.sin(a), h = .74 + .26 * rng(), far = .42 + .1 * rng()
      // A frond climbs, leans out and hangs at the tip.
      const at = (t: number, side = 0, drop = 0): P =>
        [c * far * t ** 1.25 - s * side, h * (1.62 * t - .98 * t * t) / .67 - .05 - drop, s * far * t ** 1.25 + c * side]
      const dry = rng() ** 3
      if (level === 0) {
        for (let k = 0; k < pairs; k++) {
          const t = .2 + .74 * k / (pairs - 1), leaf = .17 * Math.sin(Math.PI * Math.min(1, .22 + .78 * t)) ** .7 * (1 - .35 * t)
          const light = .55 + .6 * t
          for (const side of [-1, 1])
            face(vertex(at(t - .045), light * .7, dry, [0, -1, 2]), vertex(at(t + .06), light * .8, dry, [0, 1, 2]), vertex(at(t + .07, side * leaf, .05), light * 1.15, dry, [1, 0, 2]))
        }
        // The bare stalk below the leaflets, and the last of the tip.
        face(vertex(at(0, -.008), .3, 1), vertex(at(0, .008), .3, 1), vertex(at(.3), .5, .6))
        face(vertex(at(.92, -.02), 1.1, dry), vertex(at(.92, .02), 1.1, dry), vertex(at(1.05), 1.25, dry))
      } else {
        let l = vertex(at(.08), .4, dry), r = l
        for (let k = 1; k <= pairs; k++) {
          const t = level === 1 ? .2 + .3 * k : .55, w = .125 * (1 - .3 * (k - 1))
          const u = vertex(at(t, -w, .03), .55 + .45 * t, dry), v = vertex(at(t, w, .03), .6 + .5 * t, dry)
          face(l, r, u)
          if (l !== r) face(u, r, v)
          else face(l, u, v)
          l = u
          r = v
        }
        face(l, r, vertex(at(1.03), 1.2, dry))
      }
    }
  } else {
    // Broad lobed leaves held flat on thorny canes, each at its own height.
    const leaves = [7, 7, 5][level]
    for (let i = 0; i < leaves; i++) {
      const a = i * 2.39996 + .6 * rng(), out = .1 + .3 * Math.sqrt(i / leaves), h = 1 - .55 * i / leaves + .08 * rng()
      const x = Math.cos(a) * out, z = Math.sin(a) * out, r = [.21, .22, .3][level] * (.8 + .4 * rng()), dry = rng() ** 3
      const light = .55 + .55 * h
      if (level < 2) {
        const w = [.012, .02][level]
        face(vertex([x * .2 - w, -.05, z * .2], .3, .7), vertex([x * .2 + w, -.05, z * .2], .3, .7), vertex([x, h, z], .6, .5))
      }
      const middle = vertex([x, h, z], light * .8, dry), rim: number[] = [], lobes = [7, 0, 0][level] * 2 || 4
      for (let k = 0; k < lobes; k++) {
        const b = a + 2 * Math.PI * k / lobes, deep = level === 0 && k % 2 ? .58 : 1
        const q = r * deep, slant = .3 * q * Math.cos(b - a)
        rim.push(vertex([x + q * Math.cos(b), h - slant - .16 * q, z + q * Math.sin(b)], light * (deep < 1 ? .92 : 1.18), dry))
      }
      for (let k = 0; k < lobes; k++) face(middle, rim[k], rim[(k + 1) % lobes])
    }
  }
  return { positions, normals, colors, indices, sprigs }
}

type Habitat = NonNullable<ReturnType<typeof ecology>>
/**
 * Which plant takes a spot, or none. `patch` picks between neighbours that like
 * the same ground, so each kind stands in drifts.
 */
export function choose(e: Habitat, x: number, z: number, roll: number) {
  const woods = smooth(.16, .5, e.canopy), open = 1 - .85 * woods
  const cold = smooth(.1, .6, e.permafrost), damp = clamp(Math.max(e.moisture, e.wetness))
  const broad = noise(x / 23 + 5, z / 19 - 8), near = noise(x / 5.3 - 3, z / 4.7 + 21), other = noise(x / 11 + 40, z / 13)
  const drift = (n: number) => .12 + 1.5 * smooth(.32, .68, n)
  const weights = [
    // Dwarf birch and its company on open ground.
    open * (.3 + 1.2 * e.dwarfBirch + .5 * e.heath) * drift(.6 * broad + .4 * near),
    // Blueberry, crowberry and labrador tea go nearly everywhere.
    (.34 + .5 * e.heath + .22 * woods) * drift(.5 * (1 - broad) + .5 * other),
    open * (.1 + 1.1 * e.tussock + .55 * smooth(.35, .8, damp)) * drift(.5 * (1 - other) + .5 * near),
    // Willow and alder scrub along the drains.
    .7 * open * clamp(e.willow + e.alder) * drift(.7 * other + .3 * near),
    1.15 * woods * (1 - cold) * smooth(.12, .5, damp) * drift(.5 * other + .5 * near),
    .8 * woods * (1 - cold) * smooth(.3, .68, damp) * drift(.65 * (1 - broad) + .35 * near),
  ]
  const total = weights.reduce((a, b) => a + b)
  // Close to a full stand on good soil, and scattered on stones.
  const cover = clamp(1.8 * total) * (1 - .92 * smooth(.12, .7, e.scree))
  let pick = roll / Math.max(cover, 1e-6)
  if (pick >= 1) return
  pick *= total
  return weights.findIndex(w => (pick -= w) < 0)
}

const lichen: Tone = [.158, .146, .078]
// The mean colours of the ground in terrain.ts.
const openSoil: Tone = [.098, .092, .041], woodSoil: Tone = [.062, .066, .028]
const palette: readonly (readonly [Tone, Tone])[] = [
  [[.128, .132, .045], [.192, .096, .040]],
  [[.082, .108, .042], [.148, .080, .042]],
  [[.160, .165, .056], [.262, .190, .078]],
  [[.108, .138, .052], [.200, .172, .048]],
  [[.084, .154, .043], [.170, .164, .050]],
  [[.090, .156, .045], [.205, .188, .054]],
]
// Width and height at least, and how much more a vigorous plant has.
const build: readonly (readonly [number, number, number, number])[] = [
  [.6, .55, .2, .3], [.85, .75, .11, .13], [.42, .36, .26, .24], [.9, .8, .55, .7], [.75, .65, .38, .4], [.8, .7, .6, .65],
]
const shapeOf = [shrub, mat, tussock, shrub, fern, club]

function plot(i: number, j: number, { pitch, each, size, reach, spread, blend }: typeof layers[number]) {
  const data: number[] = [], rng = random(Math.imul(i, 73259) ^ Math.imul(j, 28181) ^ Math.imul(reach, 6151))
  const left = i * pitch, top = j * pitch
  const pads = stripsBy(left, top).filter(s => stripDistance(s, left + pitch / 2, top + pitch / 2) < 60 + pitch)
  // The survey of soils is far coarser than this.
  const cells = new Map<number, ReturnType<typeof ecology>>()
  function soil(x: number, z: number) {
    const u = Math.floor(x / 8), v = Math.floor(z / 8), key = (u - Math.floor(left / 8)) * 64 + v - Math.floor(top / 8)
    if (!cells.has(key)) cells.set(key, ecology(8 * u + 4, 8 * v + 4))
    return cells.get(key)
  }
  for (let k = 0; k < each; k++) {
    const x = left + rng() * pitch, z = top + rng() * pitch
    const roll = rng(), vigour = rng(), own = rng(), turn = rng() * Math.PI * 2, ripe = rng()
    if (apron(x, z) < 4 || barren(x, z)) continue
    const e = soil(x, z)
    if (!e) continue
    const kind = choose(e, x, z, roll)
    if (kind === undefined || kind < 0) continue
    const [w0, w1, h0, h1] = build[kind], tall = h0 + h1 > 1
    if (bank(x, z) < (tall ? 7 : 5) || freshwaterKind(x, z) || trailGap(x, z) < .4 + .5 * size * (w0 + w1) * (1 + .6 * spread) || wayGap(x, z) < 1.2 ||
        nearSupply(x, z, 1.5) || nearPier(x, z, 1.5) ||
        pads.some(s => stripDistance(s, x, z) < (s.surface === 'sand' ? 55 : tall ? 30 : 9))) continue
    // Stand on the same two triangles as the 2 m ground.
    const a = 2 * Math.floor(x / 2), b = 2 * Math.floor(z / 2), u = (x - a) / 2, v = (z - b) / 2
    const nw = surveyAltitude(a, b), se = surveyAltitude(a + 2, b + 2), cross = u > v ? surveyAltitude(a + 2, b) : surveyAltitude(a, b + 2)
    const dx = u > v ? cross - nw : se - cross, dz = se - nw - dx
    const y = nw + u * dx + v * dz, grade = Math.hypot(dx, dz) / 2
    if (y < .7 || grade > .95) continue
    // Wind keeps everything low towards the last of the soil.
    const high = smooth(330, 640, y + 60 * (noise(x / 40, z / 37) - .5))
    if (own < high) continue
    const small = size * (1 - .45 * high)
    const hue = clamp(noise(x / 17 + 60, z / 15) * 1.4 - .34 + .5 * (ripe - .5) + .25 * high)
    const [green, turned] = palette[kind]
    // Reindeer lichen lies pale among the berries where it is cold and dry.
    const pale = kind === 1 && e.permafrost * (1 - e.wetness) > 1.35 - ripe
    const tone = mix(pale ? lichen : mix(green, turned, hue), mix(openSoil, woodSoil, smooth(.2, .6, e.canopy)), blend), light = .84 + .34 * vigour
    data.push(x, y, z, small * (w0 + w1 * vigour), small * (h0 + h1 * vigour * (.6 + .4 * ripe)), turn, own, reach,
      dx / 2, dz / 2, tone[0] * light, tone[1] * light, tone[2] * light, shapeOf[kind], spread)
  }
  return new Float32Array(data)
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
      varying vec3 onSprig;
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
      vec3 transformed=vec3(facing*position.xz*(root.w*scrubbed.y),0.).xzy*scrubbed.x;
      transformed.y=position.y*form.x*scrubbed.z*scrubbed.x+dot(grade,transformed.xz)-.03;
      vec3 swept=scrubSway(plantAir)*scrubbed.x;
      // A wheel over any part of it breaks the whole plant down along the track.
      float pressed=trodNear(root.xz,min(.35,.35*root.w));
      if(pressed>0.) {
        vec2 way=trodWay(root.xz,vec2(ca,sa));
        swept=mix(swept,max(0.,transformed.y)*vec3(.8*way.x,-.88,.8*way.y),pressed);
      }
      transformed+=root.xyz+swept;
      float light=textureLod(treeShade,root.xz/${shadeSpan}.,0.).g;
      // Single leaves blur into the tone of the whole plant.
      vColor.rgb=mix(vColor.rgb,vec3(.78+.16*position.y),.6*smoothstep(45.,240.,distance(cameraPosition,root.xyz)));
      vColor.rgb*=tone*(.66+.34*light);
    `)
    // Sunlight passes through the leaves, dimmed by the same cloud and shadow.
    const lambert = T.ShaderChunk.lights_lambert_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `float through = leafTransmission(dot(geometryNormal,directLight.direction),
                                        -dot(geometryViewDir,directLight.direction));
       vec3 irradiance = (dotNL + through * vec3(.77,.88,.42)) * directLight.color;`,
    )
    // Each flat piece is a sprig: small round leaves in pairs along a stem, or
    // one toothed leaflet of a fern. Too far off to tell, it is a plain oval.
    shader.fragmentShader = 'varying vec3 onSprig;\nconst float onLeaves=7.;\n' + transmission + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        if(onSprig.z>.5) {
          float along=onSprig.x, side=abs(onSprig.y), shape;
          float blur=max(fwidth(onSprig.x)*onLeaves,fwidth(onSprig.y));
          if(onSprig.z<1.5) {
            float row=along*onLeaves-.55*side+(onSprig.y>0. ? .5 : 0.), lot=floor(row);
            vec2 leaf=vec2(row-lot-.5,side-.52)*vec2(2.05,2.1);
            float own=fract(sin(lot*12.99+step(0.,onSprig.y)*78.2)*43758.5);
            shape=max(1.-dot(leaf,leaf),min(1.,(.07-side)*9.)*step(along,.92));
            float oval=1.-dot(vec2(along*2.-1.,side),vec2(along*2.-1.,side));
            shape=mix(shape,oval-.18,smoothstep(.35,.9,blur));
            // A pale rib, and no two leaves the same.
            float near=1.-smoothstep(.15,.6,blur);
            diffuseColor.rgb*=1.+near*(.45*(own-.45)-.32*smoothstep(.55,1.,dot(leaf,leaf))+.22*(1.-smoothstep(.0,.16,abs(leaf.x))));
          } else {
            float edge=side/max(.02,1.-along);
            shape=.66+.34*abs(sin(along*20.))-edge;
            shape=mix(shape,1.-edge,smoothstep(.2,.6,blur));
            diffuseColor.rgb*=1.-.28*(1.-smoothstep(.03,.14,edge));
          }
          diffuseColor.a*=clamp(shape/max(fwidth(shape),.0001)+.5,0.,1.);
          if(diffuseColor.a<.05) discard;
        }
      `)
      .replace('#include <lights_lambert_pars_fragment>', lambert)
      // Both faces of a leaf take the light of the crown.
      .replace('#include <normal_fragment_maps>', 'normal *= faceDirection;')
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
    const { positions, normals, colors, indices, sprigs } = plantShape(kind, level)
    const g = new T.InstancedBufferGeometry(), n = positions.length / 3
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setAttribute('sprig', new T.Float32BufferAttribute(sprigs, 3))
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
  const grids = () => layers.map(l => landPlots(l.pitch, Math.ceil(l.reach / l.pitch), (i, j) => plot(i, j, l), l.budget))
  let cached = grids(), settled = false, land = region
  const last = new T.Vector3(Infinity, 0, 0)
  // Room for the walk to the next refresh.
  const step = 3

  return (eye: T.Vector3, tint: number, bare: boolean, reset: boolean) => {
    group.visible = false
    if (reset) {
      cached = grids()
      last.x = Infinity
    }
    if (bare || eye.y > 960 || eye.y - surveyAltitude(eye.x, eye.z) > 300) return
    group.visible = true
    material.color.setHex(tint)
    const moved = last.distanceToSquared(eye) > step * step || land !== region
    land = region
    if (!moved && settled) return
    if (moved) last.copy(eye)
    const above = eye.y - surveyAltitude(eye.x, eye.z)
    for (const row of batches) for (const b of row) b.n = 0
    settled = true
    cached.forEach((plots, k) => {
      const { pitch, reach } = layers[k]
      // From the air the short layers would only be planted to be thrown away.
      if (above > reach) return
      const complete = plots(Math.floor(last.x / pitch), Math.floor(last.z / pitch), data => {
        for (let at = 0; at < data.length; at += stride) {
          const dx = data[at] - last.x, dy = data[at + 1] - last.y, dz = data[at + 2] - last.z
          const range = Math.sqrt(dx * dx + dy * dy + dz * dz)
          if (range > reach * (.45 + .55 * data[at + 6]) + step) continue
          for (const row of batches) {
            const b = row[data[at + 13]]
            if (range + step < b.near || range - step > b.far) continue
            if (b.n === b.array.length) {
              const more = new Float32Array(2 * b.n)
              more.set(b.array)
              b.array = more
            }
            for (let c = 0; c < stride; c++) b.array[b.n++] = data[at + c]
          }
        }
      })
      settled &&= complete
    })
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
