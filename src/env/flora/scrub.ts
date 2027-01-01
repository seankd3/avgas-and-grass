import { bury, trodLib, trodUniforms } from '../snowCover'
import { seat } from '../close/seat'
import { lastSoil } from '../ecology'
import * as T from 'three'
import { surveyAltitude, clamp, random, stripDistance, strips } from '../../land'
import { temporalSurface } from '../../render/post/surface'
import { discharge, enlist } from '../../roam'
import { region, workerName } from '../../worldsim'
import { lanes } from '../lanes'
import { shadeSpan } from '../shade'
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
        const [p, q] = [-1, 1].map(side => vertex(point(level === 2 ? -.2 : 0, side), light * .72, dry, [0, side, 1]))
        const [l, r] = [-1, 1].map(side => vertex(point(1, side), light * 1.22, dry, [1, side, 1]))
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
        light * (t ? 1.2 : .7), dry, [t, side, 1])))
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
    const fronds = [8, 7, 5][level], pairs = [9, 2, 1][level]
    // The finer leaves must not change the fan that the coarser models share.
    const detail = random(4703)
    const a0 = new T.Vector3(), a1 = new T.Vector3(), a2 = new T.Vector3(), n = new T.Vector3()
    for (let i = 0; i < fronds; i++) {
      const a = i * 2 * Math.PI / fronds + .5 * rng(), c = Math.cos(a), s = Math.sin(a), h = .74 + .26 * rng(), far = .42 + .1 * rng()
      // A frond climbs, leans out and hangs at the tip.
      const at = (t: number, side = 0, drop = 0): P =>
        [c * far * t ** 1.25 - s * side, h * (1.62 * t - .98 * t * t) / .67 - .05 - drop, s * far * t ** 1.25 + c * side]
      const dry = rng() ** 3
      if (level === 0) {
        const twist = .35 * (detail() - .5)
        for (let k = 0; k < pairs; k++) {
          const t = .2 + .74 * k / (pairs - 1), leaf = .17 * Math.sin(Math.PI * Math.min(1, .22 + .78 * t)) ** .7 * (1 - .35 * t)
          const light = .55 + .6 * t
          for (const side of [-1, 1]) {
            const span = side * leaf * (.88 + .21 * detail())
            const drop = (.1 + .35 * detail()) * leaf + twist * span
            const base = at(t - .045), end = at(t + .06), tip = at(t + .035 + .065 * detail(), span, drop)
            const first = vertex(base, light * .7, dry, [0, -1, 2])
            face(first, vertex(end, light * .8, dry, [0, 1, 2]), vertex(tip, light * 1.15, dry, [1, 0, 2]))
            // Keep some of the plant's broad lighting but give the sloping
            // face of each leaflet its own share of the sky.
            T.Triangle.getNormal(a0.set(...base), a1.set(...end), a2.set(...tip), n)
            if (n.y < 0) n.negate()
            for (let j = first; j < first + 3; j++) {
              a0.fromArray(normals, 3 * j).lerp(n, .55).normalize().toArray(normals, 3 * j)
            }
          }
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
    shader.fragmentShader = 'varying vec3 onSprig;\nflat varying float leafRanks, snowHeld;\n' + transmission + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        if(onSprig.z>.5) {
          float along=onSprig.x, side=abs(onSprig.y), shape, cover=1.;
          float ranks=leafRanks, onLeaves=6.*ranks, blur=max(fwidth(onSprig.x)*onLeaves,.5*ranks*fwidth(onSprig.y));
          // Further off a sprig shows fewer and larger leaves, each still a few pixels wide.
          float fewer=exp2(ceil(max(0.,log2(max(blur,.001)/.32))));
          if(fewer>1. && onSprig.z<1.5) {
            ranks=max(1.,floor(leafRanks/fewer+.5));
            onLeaves=max(2.,6.*leafRanks/fewer);
            blur=max(fwidth(onSprig.x)*onLeaves,.5*ranks*fwidth(onSprig.y));
          }
          if(onSprig.z<1.5) {
            // Leaves lie two deep and more on either side of the stem, each rank half a leaf on.
            float deep=min(ranks-1.,floor(side*ranks)), row=along*onLeaves-.7*side+.5*deep+(onSprig.y>0. ? .5 : 0.), lot=floor(row);
            float own=fract(sin(lot*12.99+step(0.,onSprig.y)*78.2+deep*37.7)*43758.5), roll=.7*(own-.5);
            vec2 leaf=vec2(row-lot-.5,side*ranks-deep-.5)+vec2(.5*(fract(own*7.3)-.5),.5*(fract(own*13.7)-.5));
            float tilt=1.5*roll+.5*(onSprig.y>0. ? 1. : -1.);
            leaf=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*leaf*vec2(2.3,1.75)*(1.+.7*fract(own*29.1));
            // The spray narrows to its tip, a leaf at a time.
            float mid=(lot+.5)/onLeaves, spread=1.05-.85*mid*mid-.35*fract(own*41.7);
            shape=max(own<.08 || (deep+.5)/ranks>spread ? -1. : 1.-dot(leaf,leaf),along<.9 ? min(1.,(.035-side)*12.) : -1.);
            // Too small to tell apart, leaves are only a thinner cover.
            float oval=(1.02-.8*along*along-side)*2.;
            cover=mix(1.,.8,smoothstep(.35,.9,blur));
            shape=mix(shape,oval,smoothstep(.35,.9,blur));
            // A pale rib, and no two leaves the same.
            float near=1.-smoothstep(.15,.6,blur);
            diffuseColor.rgb*=1.+near*(.45*(own-.45)-.32*smoothstep(.55,1.,dot(leaf,leaf))+.22*(1.-smoothstep(.0,.16,abs(leaf.x))));
          } else {
            float edge=side/max(.02,1.-along);
            // Every leaflet is cut to the rib into lobes that point to its tip.
            float lobes=along*11.-.9*edge, part=fract(lobes), own=fract(sin(floor(lobes)*12.99+step(0.,onSprig.y)*78.2)*43758.5);
            float bend=2.*part-1.;
            float tooth=sqrt(max(0.,1.-bend*bend));
            shape=max(.16,(.66+.34*own)*tooth)-edge;
            float seen=1.-smoothstep(.12,.5,fwidth(lobes));
            shape=mix(.74-edge,shape,seen);
            // The central rib runs into a pale vein down each lobe.
            // Fade the veins before the teeth blur into a single leaf.
            float rib=1.-smoothstep(.015,.09+fwidth(edge),edge);
            float vein=1.-smoothstep(.02,.23,abs(bend));
            float fine=1.-smoothstep(.04,.25,fwidth(lobes));
            float fold=onSprig.y/max(.02,1.-along);
            diffuseColor.rgb*=1.+seen*(.27*(own-.5)+.36*(tooth-.75)-.21*edge+.13*fold);
            diffuseColor.rgb*=1.+vec3(.72,.5,.13)*(seen*rib+.52*fine*vein*(1.-rib));
          }
          diffuseColor.a*=cover*clamp(shape/max(fwidth(shape),.0001)+.5,0.,1.);
          if(diffuseColor.a<.05) discard;
        }
      `)
      .replace('#include <lights_lambert_pars_fragment>', lambert)
      // Both faces of a leaf take the light of the crown.
      .replace('#include <normal_fragment_maps>', 'normal *= faceDirection;')
  }
  seat(material, 'root.xyz')
  bury(material, 'root.xyz')
  material.userData.snowLoad = 'snowHeld'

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
