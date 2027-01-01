import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three'

// Bows, haloes and glories, worked out once from how light bends through a raindrop, an ice crystal
// and a cloud droplet. Each table holds the light sent in one direction against an even scatter, so
// 1 means no preference. Colours are linear sRGB, and white stays white.
const columns = 256
const rad = Math.PI / 180
/** Degrees each row spans. The bows and the glory start opposite the sun, the ring at the sun. */
export const spans = { rain: [0, 64], mist: [0, 64], glory: [0, 12], ice: [16, 56] } as const
type Row = keyof typeof spans
const rows = Object.keys(spans) as Row[]
export type Curve = Float64Array

const lobe = (nm: number, at: number, below: number, above: number) => Math.exp(-0.5 * ((nm - at) / (nm < at ? below : above)) ** 2)
/** How a wavelength looks, after the fit by Wyman, Sloan and Shirley. */
function colour(nm: number) {
  const x = 1.056 * lobe(nm, 599.8, 37.9, 31) + 0.362 * lobe(nm, 442, 16, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2)
  const y = 0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1)
  const z = 1.217 * lobe(nm, 437, 11.8, 36) + 0.681 * lobe(nm, 459, 26, 13.8)
  return [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.204 * y + 1.057 * z]
}
const spectrum = Array.from({ length: 13 }, (_, i) => 405 + 24 * i).map(nm => ({ nm, rgb: colour(nm) }))
const white = [0, 1, 2].map(c => spectrum.reduce((sum, s) => sum + s.rgb[c], 0))

/** Add up one curve per wavelength into three colour channels, softened by `blur` degrees and `spread` more for each degree along. */
function tint(row: Row, blur: number, spread: number, trace: (nm: number, add: (degrees: number, light: number) => void) => void) {
  const [from, to] = spans[row], width = (to - from) / columns
  const out = [0, 1, 2].map(() => new Float64Array(columns))
  for (const { nm, rgb } of spectrum) {
    trace(nm, (degrees, light) => {
      const at = Math.floor((degrees - from) / width)
      // Light spread over a ring of sky: a small ring gathers it, a wide one thins it.
      if (at >= 0 && at < columns) for (let c = 0; c < 3; c++)
        out[c][at] += (light * rgb[c]) / white[c] * 2 / (Math.max(1e-3, Math.sin((from + (at + 0.5) * width) * rad)) * width * rad)
    })
  }
  return out.map(channel => channel.map((_, i) => {
    const soft = blur + spread * (i * width)
    const reach = Math.ceil((3 * soft) / width)
    let sum = 0, weight = 0
    for (let k = -reach; k <= reach; k++) {
      const j = i + k
      if (j < 0 || j >= columns) continue
      const w = Math.exp(-0.5 * ((k * width) / soft) ** 2)
      sum += w * channel[j]
      weight += w
    }
    return Math.max(0, sum / weight)
  }))
}

/** Share of light turned back at a face, averaged over both polarizations. */
function mirrored(cosIn: number, cosOut: number, from: number, to: number) {
  const s = (from * cosIn - to * cosOut) / (from * cosIn + to * cosOut), p = (from * cosOut - to * cosIn) / (from * cosOut + to * cosIn)
  return 0.5 * (s * s + p * p)
}

/** One and two bounces inside a raindrop: both bows, and the dark band between them. */
function drop(row: Row, blur: number) {
  const steps = 1500
  return tint(row, blur, 0, (nm, add) => {
    const n = 1.324 + 3046 / nm ** 2
    for (let i = 0; i < steps; i++) {
      const b = (i + 0.5) / steps, into = Math.asin(b), bent = Math.asin(b / n)
      const back = mirrored(Math.cos(into), Math.cos(bent), 1, n), light = (2 * b / steps) * (1 - back) ** 2 * back
      add(Math.abs(4 * bent - 2 * into) / rad, light)
      const twice = Math.PI - 6 * bent + 2 * into
      add(Math.abs(twice) / rad, light * back)
    }
  })
}

/** Sunlight through the faces of tumbling six-sided ice crystals, which never bends less than 22 degrees. */
function crystal() {
  const steps = 48
  const seat = [0, 0, 0], through = [0, 0, 0], leaving = [0, 0, 0]
  return tint('ice', 0.3, 0.05, (nm, add) => {
    const n = 1.3015 + 2870 / nm ** 2
    // Faces 60 degrees apart make the common ring, and a side with an end makes the faint wide one.
    for (const [wedge, share] of [[60, 1], [90, 0.28]]) {
      const exit = [Math.cos((180 - wedge) * rad), Math.sin((180 - wedge) * rad), 0]
      let total = 0
      const found: [number, number][] = []
      // Light from above the crystal's middle does what light from below it does.
      for (let i = 0; i < steps; i++) for (let j = steps >> 1; j < 1.5 * steps; j++) {
        const up = (i + 0.5) / steps, turn = (Math.PI * (j + 0.5)) / steps, flat = Math.sqrt(1 - up * up)
        seat[0] = flat * Math.cos(turn)
        seat[1] = flat * Math.sin(turn)
        seat[2] = up
        const facing = -seat[0]
        if (facing <= 0) continue
        total += facing
        const inside = Math.sqrt(1 - (1 - facing * facing) / (n * n))
        for (let k = 0; k < 3; k++) through[k] = seat[k] / n
        through[0] = -inside
        const reach = -(through[0] * exit[0] + through[1] * exit[1])
        // The far face looks away from the near one, so light has to be heading out of it.
        const out = -reach
        if (out <= 0) continue
        const slip = n * n * (1 - out * out)
        if (slip >= 1) continue
        const free = Math.sqrt(1 - slip)
        for (let k = 0; k < 3; k++) leaving[k] = n * through[k] + (free - n * out) * exit[k]
        const bend = Math.acos(Math.min(1, leaving[0] * seat[0] + leaving[1] * seat[1] + leaving[2] * seat[2])) / rad
        found.push([bend, facing * (1 - mirrored(facing, inside, 1, n)) * (1 - mirrored(out, free, n, 1))])
      }
      for (const [bend, light] of found) add(bend, (share * light) / total)
    }
  })
}

function bessel(order: 0 | 1, x: number) {
  let sum = 0
  for (let i = 0; i < 24; i++) {
    const t = (Math.PI * (i + 0.5)) / 24
    sum += Math.cos(order * t - x * Math.sin(t))
  }
  return sum / 24
}
/** Rings round the point opposite the sun, from light that creeps round a cloud droplet (van de Hulst). */
function halfway() {
  const [from, to] = spans.glory, out = [0, 1, 2].map(() => new Float64Array(columns))
  for (let i = 0; i < columns; i++) {
    const angle = (from + ((i + 0.5) / columns) * (to - from)) * rad
    for (const { nm, rgb } of spectrum) for (const micron of [6.2, 6.8, 7.4]) {
      const u = (2 * Math.PI * micron * 1000 * angle) / nm
      const side = bessel(1, u) / u, slope = bessel(0, u) - side
      const light = (slope - 0.204 * side) ** 2 + (side - 0.204 * slope) ** 2
      // Brightest at the middle. The rings beyond are what is left of it.
      for (let c = 0; c < 3; c++) out[c][i] += (light * rgb[c]) / (3 * 0.32 * white[c])
    }
  }
  return out.map(channel => channel.map(v => Math.max(0, v)))
}

let traced: Record<Row, Curve[]> | undefined
/** Red, green and blue against angle, for each kind of drop. */
export const curves = () => (traced ??= { rain: drop('rain', 0.24), mist: drop('mist', 2.4), glory: halfway(), ice: crystal() })

export function opticsTableBytes() {
  const data = new Uint16Array(columns * rows.length * 4), curve = curves()
  rows.forEach((row, j) => {
    for (let i = 0; i < columns; i++) for (let c = 0; c < 3; c++)
      data[4 * (j * columns + i) + c] = DataUtils.toHalfFloat(curve[row][c][i])
  })
  return new Uint8Array(data.buffer)
}

let cachedOptics: Uint16Array | undefined
const pendingOptics = new Set<DataTexture>()

/** Upgrade browser optics LUT textures once procTex.worker finishes computing (or loading from cache). */
export function upgradeOptics(bytes: Uint8Array) {
  const words = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1)
  cachedOptics = words.slice()
  for (const tex of pendingOptics) {
    const dest = tex.image.data as Uint16Array
    if (dest.length === words.length) {
      dest.set(words)
      tex.needsUpdate = true
    }
  }
  pendingOptics.clear()
}

export function opticsTable() {
  const asyncBuild = typeof Worker !== 'undefined' && !cachedOptics
  const data = cachedOptics
    ? cachedOptics.slice()
    : asyncBuild
      ? new Uint16Array(columns * rows.length * 4)
      : (() => {
          const raw = opticsTableBytes()
          cachedOptics = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1)
          return cachedOptics.slice()
        })()
  const texture = new DataTexture(data, columns, rows.length, RGBAFormat, HalfFloatType)
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  if (asyncBuild) {
    pendingOptics.add(texture)
    texture.addEventListener('dispose', () => pendingOptics.delete(texture))
  }
  return texture
}

const read = (row: Row) => {
  const [from, to] = spans[row], v = ((rows.indexOf(row) + 0.5) / rows.length).toFixed(4)
  return `textureLod(wxOptics,vec2((x-${from}.)/${to - from}.,${v}),0.).rgb*step(${from}.,x)*step(x,${to}.)`
}
const table = /* glsl */ `
  uniform sampler2D wxOptics;
  // Degrees between two directions, without the rounding of acos close to zero.
  float opticAngle(vec3 a,vec3 b){ return 114.59156*asin(min(1.,.5*length(a-b))); }
`

// Light a sunlit surface gets from the sun, in units of \`disc\` (lighting.ts), spread over a sphere.
const beam = '(4.4/12.566)'

/** The bow in rain ahead, wherever the sun reaches it, and the glory and white bow on cloud below. */
export const bows = /* glsl */ `
  ${table}
  uniform vec3 disc;
  uniform float gain;
  vec3 wxBow(vec3 d,vec2 span){
    float x=opticAngle(d,-wxSun);
    // Nothing is drawn inside the bow that the falling rain does not already show.
    if(x>62. || x<24. || wxThick.z>=1. || disc.r<=0.) return vec3(0.);
    vec3 sent=${read('rain')}*smoothstep(24.,36.,x);
    float from=span.x, reach=min(span.y-span.x,14000.), through=1., light=0.;
    for(int i=0;i<9;i++){
      float f=float(i+1)/9., to=span.x+reach*f*f*f, t=.5*(from+to), width=to-from;
      from=to;
      vec3 p=cameraPosition+t*d;
      vec4 here=wxHere(p.xz);
      float below=1.-smoothstep(here.r-20.,here.r+100.,p.y);
      float shower=wxShower(wxRank(p.xz-wxFall.xy*(here.r-p.y)-wxDrift,1.));
      float rain=1.-exp(-.0016*here.b*below*(2.5*shower-1.5)*width);
      // The shadow map keeps a floor for the ground's sake. Rain in a cloud's shadow sends no bow.
      if(rain>0.) light+=through*rain*smoothstep(.34,.95,wxDirect(p));
      through*=(1.-rain)*exp(-max(here.a,wxHaze.x)*width);
      if(through<.02) break;
    }
    return ${beam}*disc*gain*(1.-wxThick.z)*sent*light*(1.-smoothstep(.6,.8,wxSnow));
  }
  // Sunlit cloud below: rings about the place the airplane's own shadow falls, and a wide pale bow.
  vec3 wxCloudBow(vec3 d){
    float above=smoothstep(0.,90.,cameraPosition.y-wxDeck.x-.6*wxDeck.y)*smoothstep(.03,.12,wxSun.y);
    if(above<=0. || d.y>=0.) return vec3(1.);
    float x=opticAngle(d,-wxSun);
    if(x>62.) return vec3(1.);
    vec3 rings=${read('glory')}, bow=${read('mist')};
    return 1.+above*(.85*(rings-.16)*(1.-smoothstep(6.,11.,x))+.22*bow*smoothstep(20.,34.,x));
  }
`

/** Ice in a clear sky: the ring, the dogs either side and the pillar, for the sun and the moon. */
export const haloes = /* glsl */ `
  ${table}
  // How much ice hangs in the air: crystals that ring the sun, flat plates lying level, and the
  // streaks of high cloud that come first.
  uniform vec3 wxIce;
  uniform vec3 aloft; // sunlight at the height of that cloud, which outlasts sunset on the ground
  vec3 iceHalo(vec3 d,vec3 light){
    float x=opticAngle(d,light);
    if(x>56.) return vec3(0.);
    // Ice sends most of its light nearly straight on, as a milky glare round the light.
    vec3 sum=vec3(wxIce.x*(1.6*exp(-x/6.)+.25*exp(-x/22.)));
    sum+=wxIce.x*(${read('ice')});
    float low=light.y;
    if(wxIce.y>0. && low>.0 && low<.8){
      // Level plates bend light sideways only, further as the sun climbs.
      float rise=degrees(asin(d.y)-asin(low));
      float flat2=dot(d.xz,light.xz)*inversesqrt(max(1.e-8,dot(d.xz,d.xz)*dot(light.xz,light.xz)));
      float aside=degrees(acos(clamp(flat2,-1.,1.)));
      vec3 index=vec3(1.3069,1.3109,1.3165);
      vec3 least=2.*degrees(asin(min(vec3(1.),.5*sqrt(index*index-low*low)/sqrt(1.-low*low))))-60.;
      vec3 past=vec3(aside)-least;
      vec3 dogs=smoothstep(vec3(-.45),vec3(.45),past)*exp(-max(vec3(0.),past)/2.6);
      sum+=wxIce.y*(1.-smoothstep(.45,.8,low))*34.*dogs*exp(-rise*rise/1.6);
      // The undersides of the same plates draw the low sun out into a pillar.
      float pillar=exp(-aside*aside*(1.-low*low)/.9)*exp(-abs(rise)/(rise>0. ? 5. : 2.5));
      sum+=wxIce.y*(1.-smoothstep(.06,.22,low))*11.*pillar;
    }
    return sum*smoothstep(0.,.03,d.y);
  }
  float iceNoise(vec2 at,float level){ return textureLod(wxField,at,level).b; }
  // How thick the high ice stands this way, 0 to 1: long fibres combed out by the wind aloft, in
  // loose banks that close up into a sheet.
  float iceVeil(vec3 d){
    if(wxIce.z<=0. || d.y<=0.) return 0.;
    // The sheet bends down to the horizon with the Earth.
    vec2 at=d.xz*(1.9/(d.y+sqrt(d.y*d.y+.012)));
    at=mat2(.83,.56,-.56,.83)*at+vec2(seconds*.00045,0.);
    // Fine fibres shimmer where the sheet runs away to the horizon.
    float far=2.6*(1.-smoothstep(.03,.3,d.y));
    float bank=iceNoise(at*.034+vec2(.13,0.),1.);
    // Falling ice trails off into hooks where the wind changes with height.
    at.y+=3.2*(iceNoise(at*.045+vec2(.57,.2),3.)-.5)+.5*(iceNoise(at*.13+vec2(.3,0.),3.)-.5);
    float fibre=.5*iceNoise(at*vec2(.022,.16),far)+.3*iceNoise(at*vec2(.05,.42)+vec2(.4,.1),far)+.2*iceNoise(at*vec2(.11,1.1)+vec2(.7,0.),far);
    fibre=1.7*fibre-.35;
    float puff=iceNoise(at*vec2(.09,.13)+vec2(.2,0.),far);
    float cover=smoothstep(.68-.5*wxIce.z,1.02-.5*wxIce.z,bank+.45*(fibre-.5)+.3*(puff-.5));
    return cover*mix(smoothstep(.3,.8,fibre),1.,.5*wxIce.x)*smoothstep(0.,.05,d.y);
  }
  vec3 iceCloud(vec3 sky,vec3 d,vec3 sun,float veil){
    if(veil<=0.) return sky;
    float x=opticAngle(d,sun);
    // Thin ice is brightest looking towards the sun. The rest is the light of the sky below it.
    vec3 lit=aloft*(.28+.34*exp(-x/24.))*smoothstep(-.075,.02,sun.y)+.8*sky+.12*vec3(dot(sky,vec3(.3333)));
    return mix(sky,lit,.8*veil*min(1.,.45+wxIce.z));
  }
  vec3 iceSky(vec3 d,vec3 light,float veil){
    if(max(wxIce.x,wxIce.y)<=0. || light.y<-.01) return vec3(0.);
    return iceHalo(d,light)*(.13*mix(.55,1.2,max(veil,wxIce.y)));
  }
`
