import * as T from 'three'

// Five squares around the eye, each a layer of one texture. Every texel is a
// power of two, so a corner anywhere in the world is exact in a float.
export const size = 1024
export const rings = [
  { texel: 1 / 32, ceiling: 30 },
  { texel: 1 / 8, ceiling: 100 },
  { texel: 1 / 2, ceiling: 350 },
  { texel: 2, ceiling: 900 },
  // Last, for the ground at the pilot's own feet: fine enough for the tread of a boot.
  { texel: 1 / 128, ceiling: 5 },
] as const
/** Texels that a square moves at a time. */
export const stride = 32
/** Depth and rim height held by a full channel, m. Kept as square roots, so a faint print still has steps to spare. */
export const full = 0.4

/** A ski's tip and tail turn up, so its mark runs out to nothing over this much more at each end, m. Runs of unlike depth then meet without a step. */
const upturn = 0.8

const blank = new T.DataArrayTexture(new Uint8Array(4 * rings.length), 1, 1, rings.length)
blank.needsUpdate = true
/** Read by the terrain. Empty until marks are drawn, and then it costs no reads. */
export const trackUniforms = {
  trackMask: { value: blank as T.Texture },
  /** Corner x and z, one over the width, and 1 when it holds any marks. */
  trackRing: { value: rings.map(() => new T.Vector4(0, 0, 1, 0)) },
  /** How far deep marks are cut into the mesh: 1 walking or taxiing, and 0 on a fast roll. */
  trackCut: { value: 1 },
}
export const release = () => {
  trackUniforms.trackMask.value = blank
  trackUniforms.trackCut.value = 1
  for (const ring of trackUniforms.trackRing.value) ring.w = 0
  trenches.cells = []
  trenches.version++
}

/** Marks deeper than this are cut into the mesh near the eye, m, and shallower ones are only shaded. */
export const trenched = 0.02
/** Full depth in the mesh within the first distance, m, and none beyond the second. */
export const trenchFade = [4.5, 6.5] as const
/** The airplane's speed at which they start to flatten, and by which they are gone, m/s. Nobody can look into a hole going by faster. */
export const trenchPace = [6, 9] as const
/** The metre squares near the eye with a mark that deep, for the terrain's mesh to follow (src/env/tiles.ts). */
export const trenches = { cells: [] as readonly (readonly [x: number, z: number])[], version: 0 }

const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n))

/** Declares `name`: smooth noise from -1 to 1 with `per` lumps to the metre, over again every 64 m. Written out, as the stamp may only hold scalars. */
const lumps = (name: string, per: number) => {
  const n = glsl(per), wrap = glsl(64 * per)
  // Whole numbers throughout, so squares that share a corner agree on it exactly.
  const left = (x: string, by: string) => `${x} -= ${by}*floor((${x}+.5)/${by});`
  const corner = (id: string, di: number, dj: number) => {
    const at = name + id
    return /* glsl */ `
    float ${at}J = ${name}J+${dj}.; ${left(at + 'J', wrap)} ${left(at + 'J', '289.')}
    float ${at} = ${name}I+${di}.; ${left(at, wrap)} ${left(at, '289.')}
    ${at} = (34.*${at}+1.)*${at}; ${left(at, '289.')}
    ${at} += ${at}J;
    ${at} = (34.*${at}+1.)*${at}; ${left(at, '289.')}
    ${at} /= 288.;`
  }
  return /* glsl */ `
    float ${name}I = floor(east*${n});
    float ${name}J = floor(south*${n});
    float ${name}U = smoothstep(0.,1.,east*${n}-${name}I);
    float ${name}V = smoothstep(0.,1.,south*${n}-${name}J);${corner('A', 0, 0)}${corner('B', 1, 0)}${corner('C', 0, 1)}${corner('D', 1, 1)}
    float ${name} = 2.*((${name}A*(1.-${name}U)+${name}B*${name}U)*(1.-${name}V)+(${name}C*(1.-${name}U)+${name}D*${name}U)*${name}V)-1.;`
}

/**
 * One mark at one texel. `u` runs along it from its start and `v` across, in
 * metres. Only scalars, so the tests can run this same text. `seed` is its own for each mark, and
 * `east` and `south` place the point on the ground, over again every 64 m.
 */
export const stamp = /* glsl */ `
  // A mark thinner than a texel is drawn a texel wide and fainter.
  float reach = max(width*.5,texel*.5);
  float cover = width*.5/reach;
  float wall = max(.018,texel*.75);
  float outside = 0.;
  float hold = 1.;
  float heap = 0.;
  float even = 1.;
  // Ground does not part along a line. It crumbles, by a few millimetres where the texels can show it.
  float close = 1.-smoothstep(.008,.03,texel);
  // Bent out of line, or the waves show as a weave.
  float cu = u+.03*sin(v*31.+u*13.+seed*3.)+.012*sin(v*83.-u*41.+seed);
  float cv = v+.03*sin(u*37.-v*11.+seed*2.)+.012*sin(u*71.+v*59.+seed*4.);
  float crumb = sin(cu*61.+seed*9.)*sin(cv*73.+seed*5.)+.6*sin(cu*143.+cv*97.+seed*7.)+.4*sin(cu*37.-cv*211.+seed*3.);
  float lump = sin(u*9.1+seed*6.)*sin(v*11.3+seed*4.)+.5*sin(u*21.+v*17.+seed*8.);
  if(shape<.5||shape>5.5){
    // Where a wheel comes down fast it only brushes the ground at first, and takes a metre or so to sink in.
    float down = shape>6.5&&shape<7.5 ? smoothstep(-.15,1.3,u) : 1.;
    float slab_ = 0.;
    float grain_ = 0.;
    if(texel<.07){
      ${lumps('slab', 6)}
      ${lumps('grain', 17)}
      slab_ = slab*(1.-smoothstep(.04,.07,texel));
      grain_ = grain*(1.-smoothstep(.02,.05,texel));
    }
    // Rounded like the foot of the tyre, so a bend leaves no gap where runs meet. Snow breaks off in lumps.
    float loose = (.35+.65*snow)*(1.6-.6*down);
    float beyond = max(0.,max(-u,u-len));
    if(shape>7.5){
      even = 1.-smoothstep(0.,${glsl(upturn)},beyond);
      beyond = 0.;
    }
    outside = sqrt(1.6*beyond*beyond+v*v)-reach*(.5+.5*down)*(.8+.2*even)+loose*reach*(.09*slab_+.07*grain_)+close*.0025*crumb;
    // The crown of the tyre goes in deepest, and crumbs roll back down onto the floor.
    hold = even*(.1+.9*down)*(1.-.14*(v/reach)*(v/reach)-snow*(.07*max(0.,slab_)+.14*max(0.,grain_-.1)));
    heap = even*snow*smoothstep(0.,.02,outside)*(1.-smoothstep(.1*reach,.55*reach+.04,outside))*max(0.,.45*slab_+1.1*grain_-.15);
  }else if(shape<1.5){
    // A round heel, a waist under the arch, and a sole that is widest at the ball and rounds off at the toe.
    float t = u/len;
    float back = max(0.,(.13-t)/.13);
    float toe = max(0.,(t-.72)/.28);
    float half_ = (.74-.16*smoothstep(.2,.36,t)+.42*smoothstep(.4,.66,t))*sqrt(max(0.,1.-back*back))*sqrt(max(0.,1.-toe*toe));
    outside = max(abs(v)-reach*half_,max(-u,u-len))+close*.0022*crumb;
    // A light step does not press the arch down. In deep snow the whole sole goes in.
    hold = 1.-.3*smoothstep(.27,.33,t)*(1.-smoothstep(.37,.45,t))*(1.-smoothstep(.02,.07,depth));
    // The tread stands half a centimetre deep in bars across the sole and round the heel.
    float bars = smoothstep(-.1,.45,sin((t<.35 ? sqrt((u-.1*len)*(u-.1*len)+v*v)*330. : (u+.35*abs(v))*300.)));
    hold = hold*(1.-close*min(.34,.0045/max(depth,.001))*bars);
    wall = max(.009,texel*.75);
  }else if(shape<2.5){
    float a = (u-len*.5)/max(len*.5,texel*.5);
    float b = v/reach;
    outside = (sqrt(a*a+b*b)-1.)*reach+close*.002*crumb;
  }else if(shape<3.5){
    // A shovel cuts three ragged bites side by side and leaves a floor that dips towards the end.
    float a = max(0.,abs(u-len*.5)-(len*.5-.13));
    float b = max(0.,abs(v)-(reach-.13));
    float bite = abs(sin((v/reach*1.5+.5)*3.14159));
    outside = sqrt(a*a+b*b)-.13+.035*lump+.022*(1.-bite)+close*.004*crumb;
    hold = (.74+.2*smoothstep(0.,.5,u/len)+.06*bite)*(1.-.05*lump);
    wall = max(.075,texel*.75);
  }else if(shape<4.5){
    // What the shovel threw aside: a lumpy heap that thins out into crumbs.
    float a = (u-len*.5)/(len*.5);
    float b = v/reach;
    float d = a*a+b*b+.2*lump;
    heap = max(0.,1.-d)*(.82+.14*lump+close*.09*crumb);
    outside = 9.;
  }else{
    // Torn open by metal and tube. The ground breaks where it is weak and not where the mark ends,
    // so a pit and the furrow that leaves it tear as one, and growing longer moves nothing.
    ${lumps('broad', 2)}
    ${lumps('clod', 5)}
    ${lumps('bits', 13)}
    // Only the finer squares can show the small ones.
    bits *= 1.-smoothstep(.03,.07,texel);
    float beyond = max(0.,max(-u,u-len));
    float from = sqrt(beyond*beyond+v*v)/reach;
    outside = reach*(from-.8+.36*broad+.24*clod)+.03*bits;
    // Deepest along the middle, with clods lying where they fell back in.
    hold = clamp(1.05-.75*from*from+.2*broad+.26*clod+.16*bits,.12,1.);
    wall = max(.3*reach,texel*.75);
    // The rest lies about it in lumps, thickest at the edge.
    float thrown = smoothstep(0.,.05+.12*reach,outside)*(1.-smoothstep(.1*reach,.75*reach+.08,outside));
    heap = thrown*max(0.,.16+.4*broad+.5*clod+.35*bits);
    even = 0.;
  }
  float press = hold*(1.-smoothstep(-.5*wall,.5*wall,outside));
  float spread = max(.5*reach,2.*texel);
  float lip = even*smoothstep(0.,.35*spread,outside)*(1.-smoothstep(.35*spread,spread,outside));
  float seen = press*cover*smoothstep(0.,.01,depth);
  float pressed = sqrt(press*cover*depth/${glsl(full)});
  // The rim stands in lumps too.
  float raised = sqrt(max(lip*cover*rim*(1.+close*.45*crumb),heap)*depth/${glsl(full)});
  // A heap of snow is loose, but it is snow, not the ground it lies on.
  float packed = max(seen,smoothstep(0.,.1,heap))*snow;
  float darker = max(seen,.75*smoothstep(0.,.25,heap))*tone;
`

export const vertexShader = /* glsl */ `
  precision highp float;
  in vec2 corner;
  in vec4 place, form, look;
  uniform vec4 ring; // corner from the anchor, 1/width, texel
  out vec2 at;
  flat out vec4 vForm, vLook;
  flat out float vSeed;
  out vec2 vGround;
  uniform vec2 anchor;
  void main(){
    float pad = .1+.5*form.y*(form.w>4.5 ? 2. : 1.)+3.*ring.w;
    float along = pad+(form.w>7.5 ? ${glsl(upturn)} : 0.);
    at = vec2(mix(-along,form.x+along,corner.x),(corner.y*2.-1.)*(.5*form.y+pad));
    vForm = form;
    vLook = look;
    vSeed = fract(place.z*43.17+place.w*71.73+form.x*13.7)*6.283;
    vec2 p = place.xy+place.zw*at.x+vec2(place.w,-place.z)*at.y;
    vGround = p+anchor;
    gl_Position = vec4((p-ring.xy)*ring.z*2.-1.,0.,1.);
  }
`
export const fragmentShader = /* glsl */ `
  precision highp float;
  in vec2 at;
  flat in vec4 vForm, vLook;
  flat in float vSeed;
  in vec2 vGround;
  uniform vec4 ring;
  out vec4 mark;
  void main(){
    float u = at.x, v = at.y, texel = ring.w;
    float len = vForm.x, width = vForm.y, depth = vForm.z, shape = vForm.w;
    float rim = vLook.x, snow = vLook.y, tone = vLook.z, seed = vSeed;
    float east = vGround.x, south = vGround.y;
    ${stamp}
    // The lugs of a tyre bite into soft soil, and the soil between them stands a little proud.
    if(vLook.w>0. && depth>.012 && texel<.05) pressed *= 1.-.14*(shape>6.5 ? smoothstep(.7,2.2,u) : 1.)*smoothstep(-.35,.35,sin((u+.6*abs(v))*50.));
    mark = vec4(pressed,raised,packed,darker);
  }
`

/** Metres above the untouched ground. A later rut cuts through an older rim. */
const trackHeight = /* glsl */ `
  float trackHeight(vec4 m){
    return ${glsl(full)}*(m.g*m.g*(1.-smoothstep(0.,.32,m.r))-m.r*m.r);
  }
`
/** For the vertex shader of whatever follows the marks near the eye. */
export const trenchLib = /* glsl */ `
  uniform highp sampler2DArray trackMask;
  uniform vec4 trackRing[${rings.length}];
  uniform float trackCut;
  ${trackHeight}
  // The mesh stands every two texels. Read a little blurred, or the edge of a rut comes out as saw teeth.
  vec4 trackAt(vec2 p){
    vec4 ring = trackRing[0];
    vec2 uv = (p-ring.xy)*ring.z;
    return ring.w==0. || any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.))) ? vec4(0.) : textureLod(trackMask,vec3(uv,0.),1.6);
  }
  float trenchLift(vec2 p, float range){
    float share = trackCut*(1.-smoothstep(${trenchFade.map(glsl).join(',')},range));
    return share>0. ? share*trackHeight(trackAt(p)) : 0.;
  }
`

/** For the terrain's fragment shader, above main. */
export const trackLib = /* glsl */ `
  uniform highp sampler2DArray trackMask;
  uniform vec4 trackRing[${rings.length}];
  float trackShare(vec4 ring, vec2 p){
    if(ring.w==0.) return 0.;
    vec2 e = .5-abs((p-ring.xy)*ring.z-.5);
    return smoothstep(0.,.08,min(e.x,e.y));
  }
  vec4 trackTap(float layer, vec4 ring, vec2 p, vec2 dx, vec2 dy){
    return textureGrad(trackMask,vec3((p-ring.xy)*ring.z,layer),dx*ring.z,dy*ring.z);
  }
  ${trackHeight}
  // How near a mark in bare soil lies, out to a couple of feet: the same marks, seen blurred.
  float trackHalo(vec2 p){
    float near = trackShare(trackRing[0],p), far = trackShare(trackRing[1],p)*(1.-near), halo = 0.;
    if(near>0.) halo = near*textureLod(trackMask,vec3((p-trackRing[0].xy)*trackRing[0].z,0.),3.6).a;
    if(far>0.) halo += far*textureLod(trackMask,vec3((p-trackRing[1].xy)*trackRing[1].z,1.),1.6).a;
    return halo;
  }
  // One read on clean ground, and two more for the slope of a mark.
  void trackRead(float layer, vec4 ring, float share, vec2 p, vec2 dx, vec2 dy, inout vec4 mark, inout vec3 shape){
    if(share<=0.) return;
    vec4 m = trackTap(layer,ring,p,dx,dy);
    if(m==vec4(0.)) return;
    float texel = 1./(ring.z*${glsl(size)}), h = trackHeight(m);
    vec2 rise = vec2(trackHeight(trackTap(layer,ring,p+vec2(texel,0.),dx,dy)),
      trackHeight(trackTap(layer,ring,p+vec2(0.,texel),dx,dy)))-h;
    mark += share*m;
    shape += share*vec3(clamp(rise/texel,-1.2,1.2),h);
  }
`

/** For the terrain once its colour, normal axis and dusting are settled. */
export const trackGround = /* glsl */ `
  vec4 track = vec4(0.);
  vec3 trackShape = vec3(0.); // slope along x and z, height
  if(!submerged){
    // The finest square takes over inside the first, and hands back to it a few steps away.
    float trackFine = trackShare(trackRing[4],p);
    vec4 trackPart = vec4(trackShare(trackRing[0],p),trackShare(trackRing[1],p),trackShare(trackRing[2],p),trackShare(trackRing[3],p));
    trackPart.x *= 1.-trackFine;
    trackPart.y *= 1.-trackFine-trackPart.x;
    trackPart.z *= 1.-trackFine-trackPart.x-trackPart.y;
    trackPart.w *= 1.-trackFine-trackPart.x-trackPart.y-trackPart.z;
    trackRead(4.,trackRing[4],trackFine,p,pDx,pDy,track,trackShape);
    trackRead(0.,trackRing[0],trackPart.x,p,pDx,pDy,track,trackShape);
    trackRead(1.,trackRing[1],trackPart.y,p,pDx,pDy,track,trackShape);
    trackRead(2.,trackRing[2],trackPart.z,p,pDx,pDy,track,trackShape);
    trackRead(3.,trackRing[3],trackPart.w,p,pDx,pDy,track,trackShape);
    if(track!=vec4(0.)){
      float bare = 1.-crownWeight, sunk = max(0.,-trackShape.z), pressed = clamp(track.b,0.,1.)*(1.-smoothstep(0.,.003,trackShape.z));
      axis = normalize(vec3(axis.x-bare*trackShape.x*axis.y,axis.y,axis.z-bare*trackShape.y*axis.y));
      // Packed snow is bluer than loose, packed soil darker, and a deep mark sees less sky.
      diffuseColor.rgb *= mix(vec3(1.),vec3(.80,.86,.93)*(1.-.3*smoothstep(0.,.07,sunk)),bare*pressed)
        * (1.-bare*(track.a+.18*(1.-track.b)*smoothstep(0.,.07,sunk)));
      // Plants do not live under feet and wheels. What is left is their soil.
      float earth = dot(diffuseColor.rgb,vec3(.3,.58,.12));
      diffuseColor.rgb = mix(diffuseColor.rgb,earth*vec3(1.42,1.,.58),bare*(1.-clamp(track.b,0.,1.))*.75*smoothstep(.04,.26,track.a));
      float flattened = bare*smoothstep(0.,.012,sunk);
      grit.rg = mix(grit.rg,vec2(.5),.65*flattened);
      surfaceRoughness = mix(surfaceRoughness,min(surfaceRoughness,.7),.5*pressed);
      // Rain stands in a rut before it stands beside it.
      rutDepth = max(rutDepth,smoothstep(0.,.03,sunk));
      if(trackFine+trackPart.x>0. && dist<24. && sunDir.y>.02){
        // Seven centimetres toward the sun, does the edge stand above the ray?
        float away = max(length(sunDir.xz),.001);
        float edge = trackHeight(trackTap(0.,trackRing[0],p+sunDir.xz*(.07/away),pDx,pDy));
        microShade *= 1.-.6*(trackFine+trackPart.x)*smoothstep(0.,.02,edge-trackShape.z-.07*sunDir.y/away);
      }
    }
  }
`
