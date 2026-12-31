// What covers the soil, from the boots to a kilometre off. Underfoot each
// kind of ground wears its own relief from tundra.ts. Further out a plan view
// of tussocks, mats and shrubs takes over. Neither changes the broad colours.

/** Layers of the ground relief. The last is a plan view, the others lie underfoot. */
export const beds = { litter: 0, gravel: 1, moss: 2, heath: 3, sedge: 4, quilt: 5 } as const
/** Metres one repeat of the plan view covers. */
export const quiltSpan = 41

/**
 * Far from home a world coordinate steps by centimetres. Within reach, measure
 * from the eye instead. Every pattern that uses `here` repeats in 1000 m, so
 * it stays put when the eye crosses into the next thousand.
 */
export const reach = 1000

const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n))
const span = glsl(quiltSpan), wide = glsl(quiltSpan * 4.3)

export const carpetLib = /* glsl */ `
  // A repeat is laid down in random patches, so it never lines up. Gives the
  // shift of the patch here, that of its neighbour, and the neighbour's share.
  float carpetHash(vec2 id, float k){
    vec3 q = fract(vec3(mod(id,250.),k)*vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  vec2 carpetShift(vec2 id){ return vec2(carpetHash(id,3.),carpetHash(id,7.)); }
  float carpetPatch(vec2 at, out vec2 here, out vec2 beside){
    vec2 s = vec2(.5*at.x-.25*at.y,.5*at.y), id = floor(s), f = s-id;
    bool low = f.x>f.y;
    vec3 w = low ? vec3(1.-f.x,f.x-f.y,f.y) : vec3(1.-f.y,f.y-f.x,f.x);
    vec2 a = id, b = id+(low ? vec2(1.,0.) : vec2(0.,1.)), c = id+1.;
    if(w.y>w.x){ w.xy = w.yx; vec2 t = a; a = b; b = t; }
    if(w.z>w.x){ w.xz = w.zx; vec2 t = a; a = c; c = t; }
    if(w.z>w.y){ w.yz = w.zy; b = c; }
    here = carpetShift(a);
    beside = carpetShift(b);
    return .5*(1.-smoothstep(0.,.13,w.x-w.y));
  }
  // Each patch is turned its own way too, or its shapes would stand in rows. Every one of
  // these turns takes a thousand metres to a whole number of repeats, so nothing jumps when
  // the eye passes from one thousand to the next.
  mat2 carpetTurn(vec2 shift){
    float pick = floor(fract(shift.x*37.+shift.y*11.)*16.), kind = mod(pick,4.), quarter = floor(pick*.25);
    vec2 a = kind<1. ? vec2(1.,0.) : kind<2. ? vec2(.8,.6) : kind<3. ? vec2(.6,.8) : vec2(.28,.96);
    if(quarter>=2.) a = -a;
    if(mod(quarter,2.)>0.) a = vec2(-a.y,a.x);
    return mat2(a.x,a.y,-a.y,a.x);
  }
  // A photograph 2.5 m across, laid in those patches. The place is counted from near
  // the eye. Colour and cavity, with its relief in lean.
  vec4 patchScan(vec2 at, vec2 dx, vec2 dy, float layer, vec2 shift, vec2 beside, float share, out vec2 lean){
    vec2 uv = at/2.5+shift;
    dx /= 2.5;
    dy /= 2.5;
    vec4 scan = textureGrad(pbrAlbedo,vec3(uv,layer),dx,dy);
    lean = photoNormal(textureGrad(pbrNormal,vec3(uv,layer),dx,dy).rg,layer);
    if(share>.01){
      uv += beside-shift;
      vec4 other = textureGrad(pbrAlbedo,vec3(uv,layer),dx,dy);
      float lap = heightSplat(share,other.a-scan.a,1.);
      scan = mix(scan,other,lap);
      lean = mix(lean,photoNormal(textureGrad(pbrNormal,vec3(uv,layer),dx,dy).rg,layer),lap);
    }
    return scan;
  }
  // Three tones along the tint of a layer.
  vec3 carpetRamp(vec3 a, vec3 b, vec3 c, float t){
    return t<.5 ? mix(a,b,2.*t) : mix(b,c,2.*t-1.);
  }
  vec3 carpetTone(float layer, vec4 g, vec3 soil){
    vec3 tone = layer==${glsl(beds.moss)} ? carpetRamp(vec3(.150,.082,.042),vec3(.160,.146,.056),vec3(.074,.108,.036),g.a)
      : layer==${glsl(beds.heath)} ? carpetRamp(vec3(.142,.064,.036),vec3(.078,.084,.038),vec3(.192,.198,.142),g.a)
      : carpetRamp(vec3(.104,.116,.044),vec3(.222,.176,.088),vec3(.150,.096,.050),g.a);
    return layer==${glsl(beds.litter)} ? soil : tone*(.5+g.b);
  }
`

/** Chooses the layer underfoot, before any of it is read. */
export const floorKind = /* glsl */ `
  float floorLayer = 0., floorNext = 0., floorShare = 0., floorMix = 0., shiftShare = 0., wayGravel = 0.;
  vec2 shiftNext = vec2(0.), wayLine = vec2(999.,0.), here = vec2(0.);
  #ifdef TERRAIN_FIELDS
    if(!submerged && dist<14000. && max(abs(off.x),abs(off.y))<21980.) wayLine = wayAt(p);
  #endif
  if(!submerged && dist<96.){
    here = mod(cameraPosition.xz,${glsl(reach)})-toEye.xz;
    // Under trees lies litter. In the open, moss, sedge and heath follow
    // each other from the hollows up to the ribs.
    float shaded = smoothstep(.14,.46,land.z+.4*(rough.b-.5)+.3*(grain.b-.5));
    float dry = .5*(broad.b-.5)+.9*(rough.b-.5)+.75*(grain.b-.5)-.5*clamp(worldCurv,-.6,.6)+.1*upland;
    float along = mix(1.+2.*smoothstep(-.21,.21,dry),.98*smoothstep(-.17,.17,.8*(rough.b-.5)+.9*(grain.b-.5)),shaded);
    float low = min(floor(along),2.), share = smoothstep(.12,.88,along-low);
    vec4 order = vec4(${[beds.litter, beds.moss, beds.sedge, beds.heath].map(glsl)});
    floorLayer = order[int(low)];
    floorNext = order[int(low)+1];
    if(share>.5){ float swap = floorLayer; floorLayer = floorNext; floorNext = swap; }
    floorShare = min(share,1.-share);
    float across = abs(wayLine.x)+.7*(grain.b-.5)+.5*(rough.b-.5);
    float bed = 1.-smoothstep(wayLine.y-.3,wayLine.y+.3,across);
    wayGravel = bed*smoothstep(1.4,2.2,wayLine.y);
    // Boots wear a trail down to earth and litter.
    if(bed>.5){ floorLayer = 0.; floorShare = 0.; }
  }
`

/** Blends in the neighbouring kind of ground, and the neighbouring patch. */
export const turfPatch = /* glsl */ `
  if(shiftShare>.01){
    mat2 turned = carpetTurn(shiftNext);
    vec4 beside = textureGrad(bed,vec3(turned*(here+scatter)*.5+shiftNext,under),(turned*pDx)*.5,(turned*pDy)*.5);
    // Its slopes, as the patch here would have them.
    beside.rg = ((beside.rg-.5)*turned)*transpose(turn)+.5;
    grit = mix(grit,beside,heightSplat(shiftShare,beside.b-grit.b,1.));
  }
  if(floorShare>.01 && mineral<.5){
    vec4 other = textureGrad(bed,vec3(uv,floorNext),dx,dy);
    floorMix = heightSplat(floorShare,other.b-grit.b,1.);
    grit = mix(grit,other,floorMix);
  }
`

/** The plan view, read before the plant cover is chosen so that it can fray the edges. */
export const quiltRead = /* glsl */ `
  vec4 quilt = vec4(.5,.5,.5,.39);
  float quiltShade = 0., quiltSeen = smoothstep(9.,30.,dist)*(1.-smoothstep(1500.,3200.,dist))*(1.-wet);
  if(quiltSeen>0.){
    const mat2 lean = mat2(.6,.8,-.8,.6), cross = mat2(.96,-.28,.28,.96);
    vec2 bend = vec2(6.,-4.)*(rough.b-.5);
    // Shrubs from the small repeat, whole thickets from the wide one.
    float far = smoothstep(130.,460.,dist);
    if(far<1.){
      vec2 at = (lean*p+bend)/${span}, atDx = (lean*pDx)/${span}, atDy = (lean*pDy)/${span};
      quilt = textureGrad(bed,vec3(at,${glsl(beds.quilt)}),atDx,atDy);
      // A shrub throws its shadow over the mat behind it.
      if(sunDir.y>.02) quiltShade = max(0.,textureGrad(bed,vec3(at+(lean*sunDir.xz)*(.42/${span}/max(sunDir.y,.3)),${glsl(beds.quilt)}),atDx,atDy).a-quilt.a);
      quilt.rg = (quilt.rg-.5)*lean+.5;
    }
    if(far>0.){
      vec4 thicket = textureGrad(bed,vec3((cross*p-1.6*bend)/${wide},${glsl(beds.quilt)}),(cross*pDx)/${wide},(cross*pDy)/${wide});
      thicket.rg = (thicket.rg-.5)*cross+.5;
      quilt = mix(quilt,thicket,far);
      quiltShade *= 1.-far;
    }
  }
  // Plants meet along ragged lines. Only from far away do they run together.
  float crisp = 1.-smoothstep(1200.,3600.,dist);
  float fray = .34*(quilt.b-.5)*quiltSeen;
`

/** Colours the plan view and lifts its relief. */
export const quiltFloor = /* glsl */ `
  if(quiltSeen>0.){
    float kindOf = rough.b+.55*(grain.b-.5)+.5*(quilt.b-.5);
    vec3 leafy = mix(vec3(.050,.070,.025),vec3(.120,.110,.040),smoothstep(.44,.56,kindOf));
    leafy = mix(leafy,vec3(.128,.056,.029),smoothstep(.60,.68,kindOf+.12*heath));
    leafy = mix(leafy,vec3(.036,.049,.023),smoothstep(.40,.32,kindOf));
    // Shrubs crowd the damp draws and thin out over dry lichen.
    float shrub = smoothstep(.54,.72,quilt.a+.24*draw-.20*lichen+.16*(land.z-.2));
    float mat = 1.-smoothstep(.24,.36,quilt.a);
    float open = quiltSeen*smoothstep(.72,.9,slope)*(1.-.8*bog);
    // Every tussock has a lit crown and a dark foot. Close by they show one by one.
    float close = 1.-smoothstep(70.,320.,dist);
    vec3 plan = moss*mix(1.06,1.16,mat)*mix(.62+.76*quilt.b,.22+1.56*quilt.b,close);
    // Straw stands on the crowns and green at their skirts, whatever the broad colour is.
    float tuft = smoothstep(.34,.44,quilt.a)*(1.-smoothstep(.60,.74,quilt.a));
    vec3 grassy = mix(vec3(.070,.086,.032),vec3(.205,.166,.080),smoothstep(.30,.74,quilt.b+.35*(grain.b-.5)));
    plan = mix(plan,grassy*(.55+.9*quilt.b),(.30+.28*close)*tuft);
    plan = mix(plan,leafy*(.35+1.55*quilt.b),shrub*mix(.45,.84,smoothstep(20.,70.,dist)));
    plan *= 1.-.62*smoothstep(.06,.4,quiltShade);
    // Dead stems and dry leaves grey the mats, and break up the green of the draws.
    float dry = clamp(.17+.7*(grain.b-.5)+.5*draw*quilt.b*(1.-shrub),0.,.5);
    plan = mix(plan,dot(plan,vec3(.3,.58,.12))*vec3(1.12,1.,.66),dry);
    moss = mix(moss,plan,open);
    groundPbrNorm += (quilt.rg-.5)*(mix(1.7,2.5,close)*open);
  }
`

/** Colours the relief underfoot. The mean brightness stays with the broad cover. */
export const floorTone = /* glsl */ `
  // The plan view takes over as it goes.
  float tread = (1.-smoothstep(12.,46.,dist))*(1.-wet)*(1.-.55*bog);
  if(tread>0. && mineral<.99){
    // Lichen is thick in some places and gone from others, so its mats never form a pattern.
    vec4 laid = grit;
    if(floorLayer==${glsl(beds.heath)} || floorNext==${glsl(beds.heath)})
      laid.a = min(grit.a,mix(.54,1.,smoothstep(.40,.62,.6*grain.b+.4*broad.b+.5*max(-worldCurv,0.))*(1.-.7*smoothstep(10.,42.,dist))));
    vec3 worn = mix(carpetTone(floorLayer,laid,moss),carpetTone(floorNext,laid,moss),floorMix);
    const vec3 eye = vec3(.3,.58,.12);
    float broadly = dot(moss,eye);
    // Lean toward the broad colour, all the way by the time the relief is gone.
    // The mats repeat every two metres, so from a height or further off they even out
    // before the rows can show. The plan view has taken over by then.
    float even = .85*smoothstep(9.,34.,dist);
    vec3 kin = moss*(mix(dot(worn,eye),.112,even)/max(broadly,.02));
    worn = mix(worn,kin,mix(.24,.66,smoothstep(8.,40.,dist)));
    moss = mix(moss,worn*clamp(mix(1.,broadly/.112,.6),.4,1.6),.88*tread);
  }
`
