import { braidCenters, smooth } from '../../land'

// Gravel bars between Split Tail's three braids. The channel alignment is
// the one land.ts uses for the signed bank (see braidCenters), so every bar
// is measured from the same water edge the terrain and water meshes use.
// barSurface.test.ts keeps the two in step.
export const braidAxis = { x: -8700, swing: 530, period: 850, rise: [-800, 2200], fall: [5200, 10000] }
export const braidMouth = { start: 9600, end: 16000, widen: 860 }
export const braids = [
  { offset: 330, amp: 175, period: 345, half: 97 },
  { offset: -305, amp: -166, period: 490, half: 67 },
  { offset: -175, amp: 100, period: 510, half: 39 },
]

// GLSL float literals. Negatives get parentheses so `x-${f(-1)}` never
// becomes a decrement.
const f = (n: number) => {
  const text = Number.isInteger(n) ? n.toFixed(1) : String(n)
  return n < 0 ? `(${text})` : text
}

// Each bend builds one point bar on its inside bank and cuts the outside
// bank, so the bars alternate banks with the channel's own swing. The bar
// starts just above the apex and runs past the next crossing: `t` goes
// downstream (+Z) from a broad coarse nose to a tapering sand tail. Older
// bars wrap the fresh one, with a damp abandoned swale behind some of them.
// A few bends carry only an old, overgrown bar, so no two reaches repeat.
//
// Vertex stage: the nearest braid sets the frame. x fresh bar width, y
// older bar width, z position along the bar, w the swale half-width
// mid-bar or minus the cut on an outside bank. All are distances from the
// signed bank, so the fragment only compares them with land.x. Widths are
// zero at both ends of a bar, so the frame interpolates smoothly where `t`
// wraps between bars.
const bankOf = (b: (typeof braids)[number], i: number) => `
    float s${i} = sin(z/${f(b.period)});
    float d${i} = p.x-(center+spread*(${f(b.offset)}+${f(b.amp)}*s${i}));
    float b${i} = abs(d${i})-${f(b.half)}-mouth;`
// Per braid: bend wavelength, sign of the swing, bar width, older margin.
const shapes = braids.map(b =>
  [2 * Math.PI * b.period, Math.sign(b.amp), 24 + 0.12 * b.half, 4 + 0.06 * b.half].map(n => +n.toFixed(2)))
const shape = (i: number) => `vec4(${shapes[i].map(f).join(',')})`

// Sample the same bend and mean high-water lines as barFrame for the
// sparse 3D deposits. Leave the shader's sub-metre grain jitter to shading.
export function barDeposit(x: number, z: number, distance: number) {
  if (Math.abs(x - braidAxis.x) > 1700 || z < braidAxis.rise[0] || z > braidAxis.fall[1]) return
  const centers = braidCenters(z)
  let i = 0
  for (let j = 1; j < centers.length; j++)
    if (Math.abs(x - centers[j]) - braids[j].half < Math.abs(x - centers[i]) - braids[i].half) i = j
  const [period, sign, width, margin] = shapes[i]
  const side = x < centers[i] ? sign : -sign
  const warp = 40 * Math.sin(z / 730 + x / 410) + 15 * Math.sin(z / 190 - x / 260)
  const q = (z + warp) / period + (side > 0 ? 0 : 0.5)
  const t = ((q - Math.floor(q)) * 2 - 0.3) / 0.95
  if (t <= 0 || t >= 1) return
  const seed = (Math.floor(q) * 2 + (side > 0 ? 1 : 0) + i * 17) * 0.618034 + 0.9
  const h = seed - Math.floor(seed)
  const spread = smooth(braidAxis.rise[0], braidAxis.rise[1], z) * (1 - smooth(braidAxis.fall[0], braidAxis.fall[1], z))
  const center = braidAxis.x + (1 - spread) * braidAxis.swing * Math.sin(z / braidAxis.period)
  const zone = spread * (1 - smooth(780, 1020, Math.abs(x - center)))
  const w = width * (0.7 + 0.6 * h) * Math.sqrt(smooth(0, 0.12, t)) * (1 - t * t)
  const fresh = h < 0.2 ? 0 : zone * w
  const old = zone * smooth(0, 0.05, t) * (1 - smooth(0.93, 1, t)) * (1.2 * w + margin * Math.sqrt(1 - t))
  if (distance > old) return
  const gap = distance - fresh
  const drift = Math.min(Math.abs(gap - 0.4 * (old - fresh)), Math.abs(gap - 0.85 * (old - fresh)))
  return { coarse: gap < 0 ? 1 - smooth(0.1, 0.5, t) : 0, drift: gap > 0 && drift < 1.3 }
}

// The braid plain: x its weight, y the centre line, z the braids' spread.
const plain = /* glsl */ `
  vec3 barPlain(vec2 p){
    float z = p.y;
    if(abs(p.x-${f(braidAxis.x)})>1700. || z<${f(braidAxis.rise[0])} || z>${f(braidAxis.fall[1])}) return vec3(0.);
    float spread = smoothstep(${f(braidAxis.rise[0])},${f(braidAxis.rise[1])},z)
                 * (1.-smoothstep(${f(braidAxis.fall[0])},${f(braidAxis.fall[1])},z));
    float center = mix(${f(braidAxis.x)}+${f(braidAxis.swing)}*sin(z/${f(braidAxis.period)}),${f(braidAxis.x)},spread);
    return vec3(spread*(1.-smoothstep(780.,1020.,abs(p.x-center))),center,spread);
  }
`
export const barFrame = /* glsl */ `${plain}
  // Golden-ratio steps: exact in float, so every GPU picks the same bars.
  float barHash(float n){ return fract(n*.618034+.9); }
  vec4 barFrame(vec2 p){
    vec3 plain = barPlain(p);
    float zone = plain.x, center = plain.y, spread = plain.z, z = p.y;
    if(zone<=0.) return vec4(0.);
    float mouth = ${f(braidMouth.widen)}*smoothstep(${f(braidMouth.start)},${f(braidMouth.end)},z);
    ${braids.map(bankOf).join('')}
    float d = d0, swing = s0, bank = b0, id = 0.;
    vec4 k = ${shape(0)};
    ${braids
      .slice(1)
      .map((_, i) => `if(b${i + 1}<bank){ d = d${i + 1}; swing = s${i + 1}; bank = b${i + 1}; id = ${f((i + 1) * 17)}; k = ${shape(i + 1)}; }`)
      .join('\n    ')}
    if(bank>80.) return vec4(0.);
    // The bend curves toward this bank, making it the inside bank,
    // wherever side*swing is positive.
    float side = d<0. ? k.y : -k.y;
    // Shift each bar along its bank so the trains never repeat exactly.
    float warp = 40.*sin(z/730.+p.x/410.)+15.*sin(z/190.-p.x/260.);
    float q = (z+warp)/k.x+(side>0. ? 0. : .5);
    float t = (fract(q)*2.-.3)/.95;
    float h = barHash(floor(q)*2.+step(0.,side)+id);
    float body = smoothstep(0.,.05,t)*(1.-smoothstep(.93,1.,t));
    float w = k.z*(.7+.6*h)*sqrt(smoothstep(0.,.12,t))*max(1.-t*t,0.);
    float old = body*(1.2*w+k.w*sqrt(clamp(1.-t,0.,1.)));
    // Swale half-width mid-bar, otherwise the outside-bank cut, which
    // fades in as the bar ends so the frame stays continuous.
    return vec4(w*step(.2,h)*zone,old*zone,t,
      zone*(t>.1 && t<.8 ? step(.5,h)*(1.5+1.5*h) : -smoothstep(.2,.7,-side*swing)*(1.-body)));
  }
`

// Fragment stage. barBand sets how far the shore band reaches: over the
// whole bar on an inside bank, cut back to the water on an outside bank.
// Like the existing band, a bar replaces the open edge of the forest and
// stops at the closed stand. barShore replaces the dry bar colour and grain
// weights: coarse cobble noses, pale silvery sand tails, the existing silt
// and stones with sparse moss on older bars, a dark drift line at each old
// high water and damp brown swales that never take the sky. Within four
// metres of the water the existing damp edge stays, so the shallows and
// the wet-shore decal meet the same tone.
export const barShore = /* glsl */ `${plain}
  float barSwale(vec4 frame, float old, float bank, float soft){
    return (1.-smoothstep(frame.w,frame.w+soft,abs(bank-old-frame.w-1.)))
         * smoothstep(.16,.3,frame.z)*(1.-smoothstep(.55,.72,frame.z))*step(.01,frame.w);
  }
  float barCover(vec4 frame, vec4 land, float dist, vec4 rough){
    float soft = 1.2+dist*.004, old = frame.y*(.85+.3*rough.a);
    return max(1.-smoothstep(old-soft,old+soft,land.x),barSwale(frame,old,land.x,soft))
         * smoothstep(0.,2.,frame.y)*(1.-smoothstep(.5,.85,land.z));
  }
  // Across the braid plain the existing band narrows to a strip, and to a
  // damp edge on outside banks, so the bars are the broad pale shapes. The
  // trim also pays for the bars: fewer fragments take the shore path. Both
  // stages recompute the cover rather than carry it, which keeps the
  // terrain shader's register use where it was.
  float barBand(float band, vec4 frame, vec4 land, vec2 p, float dist, vec4 rough){
    if(land.x>80.) return band;
    float zone = barPlain(p).x;
    if(zone<=0.) return band;
    float cover = frame.y>0. ? barCover(frame,land,dist,rough) : 0.;
    // Protect the damp 4 m edge beside water from outside-bank trim, coverage expansion, and bar recolouring.
    float dry = smoothstep(4.,6.,land.x);
    float trim = max(clamp(-2.*frame.w,0.,1.)*dry,zone*smoothstep(8.,13.,land.x));
    return max(band*(1.-trim*(1.-cover)),cover*dry);
  }
  vec3 barShore(vec4 frame, vec4 land, float dist, vec3 strand, vec3 moss, vec3 stones,
                vec4 rough, float y, inout vec4 grain, inout vec4 grit, inout float wet, out float mossShare){
    mossShare = 0.;
    if(land.x>80. || frame.y<=0.) return strand;
    float cover = barCover(frame,land,dist,rough);
    if(cover<=0.) return strand;
    float bank = land.x, w = frame.x, t = frame.z;
    float soft = 1.2+dist*.004, lw = .7+dist*.0025, old = frame.y*(.85+.3*rough.a);
    float fresh = (1.-smoothstep(w-soft,w+soft,bank))*smoothstep(.5,2.,w)*(1.-smoothstep(.45,.85,land.z));
    float a = clamp(bank/max(w,1.),0.,1.), gap = old-w;
    // Drift lines read from a low pass down; beyond that they only alias.
    float line = 0.;
    if(dist<400.) line = max(1.-smoothstep(0.,lw,abs(bank-w-.4*gap)),.7*(1.-smoothstep(0.,lw,abs(bank-w-.85*gap))))
                       * (1.-fresh)*(1.-smoothstep(250.,400.,dist));
    float swale = barSwale(frame,old,bank,soft);
    float coarse = fresh*(1.-smoothstep(.1,.5,t))*(1.-.5*a), sand = fresh*smoothstep(.3,.8,t+.2*a);
    float speckle = .82+.36*grain.b+.2*(rough.a-.5);
    vec3 bar = mix(mix(stones,vec3(.2,.188,.165)*speckle,coarse),vec3(.295,.28,.24)*(.93+.14*grain.a),sand);
    float oldMoss = .15+.3*rough.a;
    vec3 tone = mix(mix(strand*.9,moss,oldMoss),bar,fresh);
    tone = mix(tone,vec3(.088,.077,.061),.78*line);
    tone = mix(tone,mix(vec3(.052,.055,.043),moss*.8,.25),swale);
    // Coarse noses keep their cobble relief, sand tails smooth out; keep the 4 m wet edge untouched.
    float reach = cover*smoothstep(4.,6.,bank)*(1.-smoothstep(3.,9.,y));
    mossShare = reach*mix(oldMoss*(1.-fresh)*(1.-.78*line),.2,swale);
    coarse *= reach;
    sand *= reach;
    if(dist<680.){
      grit = mix(grit,.5+(grit-.5)*1.45,coarse);
      grit = mix(grit,vec4(.5),.72*sand);
      grain.ba = mix(grain.ba,.5+(grain.ba-.5)*.4,sand);
    }
    // Raised dry crests shed the low-ground damp, swales keep it.
    wet *= 1.-.5*fresh*(1.-swale)*reach;
    return mix(strand,tone,reach);
  }
`
