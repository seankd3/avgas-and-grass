// Both inserts run in terrain's main(). Positive grove curvature is a hollow.
// Persistent alpine snow retains the prevailing aspect in highCountry.
export const groundDusting = /* glsl */ `
  float wxDust = 0.;
  // The wind has sorted the snow, and the water has found the low ground.
  // Frost holds the water where it stood, so frozen ground keeps its shape. On dry bare ground there
  // is nothing to sort, and none of it is worked out.
  float wxFrozen = wxLain.w>0. ? 1. : 0., wxHeld = max(wxLying.y,wxLain.w);
  vec3 wxHere = wxLying.x>0. || wxHeld>0. ? laying(lying,wxLying.zw,land.z,wxHeld) : vec3(1.,0.,0.);
  // High ground is firm and pale again while the hollows still shine.
  float wxSoaked = (1.-wxFrozen)*wxHere.z*mix(.3,1.,smoothstep(.12,.5,wxHere.y));
  float wxDeep = wxLying.x*wxHere.x;
  if((wxSnow>0. || wxDeep>0.) && wet<.4 && pool==0. && ground.y>.1){
    float pocket = smoothstep(.025,.72,species.z);
    float crest = smoothstep(.05,.82,-species.z);
    // Fresh powder follows the squall. Older drifts keep the direction
    // accumulated by Exposure until wind or thaw actually moves them.
    float lip = crest*rock*smoothstep(0.,4.8,axis.x*wxFall.x+axis.z*wxFall.y);
    float driftLip = crest*rock*smoothstep(0.,.4,axis.x*wxLying.z+axis.z*wxLying.w);
    float sun = exposure*max(0.,dot(axis,wxSun));
    float seams = .68*rough.b+.32*broad.b+.18*(grain.b-.5);
    float shelter = seams+.28*pocket-.22*crest-.14*sun;
    // Only narrow gullies hold powder on the steeper faces. The leading
    // edge moves through the relief as the squall builds.
    float bench = smoothstep(.56,.94,slope+.09*pocket+.06*lip);
    float catchment = smoothstep(.53,.78,shelter+.41*lip+.37*wxSnow-.18*rock*(1.-bench));
    wxDust = .62*wxSnow*bench*catchment*(1.-max(snow,land.w));
    // What has fallen stays. A few centimetres fill the hollows first, and a
    // hand's depth covers all but the steep faces and the knobs of the relief.
    float lain = smoothstep(.12,.62,10.*wxDeep+min(1.,40.*wxDeep)*.5*(shelter+.41*driftLip-.45));
    // It falls on old snow too, but the wind keeps glacier ice clean.
    float settled = .97*lain*smoothstep(.5,.8,slope)*(1.-land.w);
    float covered = max(wxDust,settled);
    float rim = (wxDust*lip+settled*driftLip)/max(.001,wxDust+settled);
    // Half a cover is patches, not a film: full in the cracks and hollows and
    // gone from what stands out. Far off the patches are too small to tell apart.
    float lodged = 1.3*(grain.b-.5)+.6*(rough.b-.5)+.8*(cavity-.25)*rock-.45*(grit.b-.5);
    float patchy = smoothstep(.34,.66,covered+3.2*covered*(1.-covered)*lodged);
    wxDust = mix(covered,.97*patchy,1.-smoothstep(1500.,5000.,dist));
    // It thins out towards the water's edge, where every tide takes it.
    wxDust *= 1.-smoothstep(0.,.4,wet);
    // Nor does any stay on a wall. How snow lies is known only at the corners of the mesh, and drawn
    // out from a ledge to the wall over it, it would stand there as a row of white spikes.
    wxDust *= 1.-sheerFace;
    vec3 powder = vec3(.67,.74,.82)*mix(1.,exposure,.55)*(1.+.065*rim);
    // Drifts stand bright and full. Wet snow is grey, and a glaze shows blue where the wind has polished it.
    powder *= (1.-.2*wxLain.y)*mix(vec3(1.),vec3(.84,.93,1.02),.7*wxLain.z)*(1.+.05*clamp(wxHere.x-1.,-1.,1.));
    // Isolate the non-crown ground contribution so autumn canopy keeps its exact
    // weight and receives zero powder while dry layer weights stay unchanged.
    vec3 crownPart = crownWeight*crown*shadeScale;
    vec3 groundPart = max(vec3(0.),diffuseColor.rgb-crownPart);
    diffuseColor.rgb = crownPart+mix(groundPart,powder*(1.-crownWeight),wxDust);
  }
`

/** The wind's marks on the snow. It follows groundDusting. */
export const groundRipples = /* glsl */ `
  if(wxDust>0. && dist<70.){
    // Wind combs dry snow into low ripples that lie across its way, in patches.
    float combed = length(wxLying.zw)*wxDust*(1.-crownWeight)*(1.-wxLain.y)*smoothstep(.04,.12,wxDeep)*(1.-smoothstep(25.,70.,dist))*(1.-.7*gravel);
    if(combed>.02){
      vec2 way = normalize(wxLying.zw);
      float front = dot(p,way)*8.+7.*mudSwell(p*.43)+2.5*mudSwell(p*1.3+3.1);
      float rise = .15*combed*smoothstep(.25,.7,mudSwell(p*.19+11.))*(cos(front)+.45*cos(2.*front+1.));
      axis = normalize(axis-vec3(way.x,0.,way.y)*rise);
    }
  }
`

// Wetness already decays in Atmosphere. Raised gravel loses its film early,
// while hollows remain dark through the tail of that same drying curve.
export const groundRain = /* glsl */ `
  float wxDamp = max(wxHaze.z,.85*wxSoaked);
  if(wxDamp>0.){
    float retention = clamp(.58*rough.b+.42*grain.b+.42*species.z+.24*(1.-exposure),0.,1.);
    float drain = gravel*(1.-retention);
    float film = smoothstep(.42*drain,1.,wxDamp);
    float absorption = .14+.16*retention+.05*rock-.05*drain;
    float visibleDust = wxDust*(1.-crownWeight);
    gl_FragColor.rgb *= 1.-film*absorption*(1.-max(snow,land.w))*(1.-visibleDust)*(1.-pool);
  }
`

/** For the terrain above main: the lumps of churned mud, and how near a point lies to a crack between plates of dried mud. */
export const mudLib = /* glsl */ `
  uint mudHash(ivec2 cell){
    uvec2 q = uvec2(cell);
    uint h = (q.x*1597334677u)^(q.y*3812015801u);
    h = (h^(h>>15u))*2246822519u;
    return h^(h>>13u);
  }
  float mudRoll(ivec2 cell){ return float(mudHash(cell)&65535u)/65535.; }
  float mudSwell(vec2 p){
    ivec2 c = ivec2(floor(p));
    vec2 f = fract(p);
    f *= f*(3.-2.*f);
    return mix(mix(mudRoll(c),mudRoll(c+ivec2(1,0)),f.x),mix(mudRoll(c+ivec2(0,1)),mudRoll(c+ivec2(1,1)),f.x),f.y);
  }
  // Clods a hand across with crumbs on them, 0 to 1.
  float mudLump(vec2 p){ return .66*mudSwell(p*6.3)+.34*mudSwell(p*17.+7.3); }
  float mudCrack(vec2 p){
    ivec2 cell = ivec2(floor(p));
    vec2 f = fract(p);
    float near = 9., next = 9.;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
      uint h = mudHash(cell+ivec2(i,j));
      float d = length(vec2(i,j)+.1+.8*vec2(h&65535u,h>>16u)/65535.-f);
      next = min(next,max(near,d));
      near = min(near,d);
    }
    return next-near;
  }
`

/**
 * What water makes of the ground: ruts of squeezed mud, puddles, bogs, the crust they dry to and the
 * ice they freeze to. It follows trackGround, and reads no maps of its own. `standing` is the share
 * under open water, `slick` smeared wet mud, and `ice` the skin on the water.
 */
export const groundMud = /* glsl */ `
  if(wxHere.z>.02 && !submerged){
    float soaked = wxHere.z, thawed = 1.-wxFrozen;
    float open = (1.-crownWeight)*(1.-rock)*(1.-max(snow,iceCover))*(1.-pool)*(1.-wet)*(1.-smoothstep(200.,420.,ground.y)*.7);
    float clear = open*(1.-wxDust), level = smoothstep(.985,.998,slope);
    // A strip that people made is crowned and packed, so it drains while the ground beside it drowns.
    float made = kind>.5 ? 1.-smoothstep(-1.5,2.,max(edge.x,edge.y)) : 0.;
    // Water finds the dips of the same relief that is already drawn. As the soil
    // dries the line it stands at falls, so puddles shrink and part.
    // Low ground only ever brings the water to just under the middle of that relief, however long
    // it rains, so tussocks and firm patches always stand clear and a wet meadow is never a lake.
    float line = mix(.62,.2,soaked), blur = .012+.1*min(2.5,max(length(pDx),length(pDy)));
    float dip = .7*(.5-grain.b)+1.4*(.5-rough.b)+min(1.2*(wxHere.y-.4),line-mix(.2,.05,soaked))+.2*(.5-grit.b)+.4*closeHollow-.05*gravel-.22*made;
    // Far off the dips blur into one share of water, broken only by the broad swells. Across a
    // meadow the grass hides that water. It shows to someone looking down on it.
    float far = smoothstep(60.,260.,dist);
    float seenWater = mix(1.,smoothstep(.02,.6,-wxRay.y/max(dist,.001))*smoothstep(.62,.40,broad.b),far);
    float puddles = clear*level*smoothstep(.1,.25,soaked)*smoothstep(line-blur,line+blur,dip)*seenWater*(1.-rainBed);
    // From the air only the bogs are dark, so the firm ground between them shows. The rims are a thing to see up close.
    float margin = clear*smoothstep(line-.2,line,dip)*smoothstep(.08,.3,soaked)*mix(1.,.25+.5*wxHere.y,smoothstep(40.,140.,dist));

    // Low ground that is soaked through is a bog: black peat with water between
    // the tussocks. This is what a pilot looks for from the air.
    float mire = clear*smoothstep(.985,.995,slope)*(1.-.85*max(gravel,made))*smoothstep(.36,.68,soaked*soaked*wxHere.y);
    float tussock = smoothstep(line+.02,line-.34,dip+.16*(.5-grit.a));
    vec3 peat = mix(vec3(.021,.017,.012),vec3(.050,.037,.020),clamp(grit.b+.6*(grain.a-.5),0.,1.));
    diffuseColor.rgb = mix(diffuseColor.rgb,mix(peat,diffuseColor.rgb*vec3(.80,.74,.58),.85*tussock),.9*mire);

    // Bare wet earth round the puddles, and what grows there goes dark.
    vec3 earth = mix(vec3(.040,.027,.016),vec3(.088,.060,.036),clamp(grit.b+.5*(grain.a-.5),0.,1.));
    diffuseColor.rgb = mix(diffuseColor.rgb,mix(diffuseColor.rgb*.6,earth,.45+.4*gravel),thawed*margin*.8);

    // Wheels tear the turf and throw mud out a foot or so on both sides, in lumps and smears.
    float halo = soaked>.25 && open>0. && dist<60. ? trackHalo(p) : 0., lump = .5, spatter = 0.;
    vec2 clods = vec2(0.);
    if(halo>.004){
      lump = mudLump(p);
      if(dist<25.) clods = (vec2(mudLump(p+vec2(.02,0.)),mudLump(p+vec2(0.,.02)))-lump)*(1.-smoothstep(12.,25.,dist));
      spatter = open*smoothstep(.25,.5,soaked)*smoothstep(.034,.074,halo+.17*(lump-.5)+.09*(grain.a-.5));
    }
    // The floor is dark, and the sides are squeezed up smooth.
    float sunk = max(0.,-trackShape.z);
    float churned = open*(1.-clamp(track.b,0.,1.))*smoothstep(.05,.2,track.a+4.*sunk+8.*max(0.,trackShape.z));
    churned = max(churned,spatter);
    float side = smoothstep(.12,.6,length(trackShape.xy))+smoothstep(.001,.008,trackShape.z);
    float mud = churned*smoothstep(.12,.4,soaked);
    diffuseColor.rgb = mix(diffuseColor.rgb,earth*(.85+1.5*lump)*(1.+.2*min(1.,side))*(1.-.35*smoothstep(.02,.12,sunk)),.9*mud*thawed);
    slick = thawed*max(max(mud*(.35+.65*min(1.,side))*smoothstep(.75,.35,lump),.55*margin),.7*mire);
    grit.rg = mix(grit.rg,vec2(.5),.55*slick);
    axis = normalize(axis-vec3(clods.x,0.,clods.y)*3.*churned);

    // Water stands level in a rut once it is deeper than the water lies below the ground.
    // Clods stand out of it, so it lies in broken pools.
    float stands = mix(.13,.06,smoothstep(.3,.95,soaked))+.22*(lump-.5);
    float filled = churned*smoothstep(.3,.42,soaked)*smoothstep(-.003,.004,sunk-stands);
    standing = max(puddles,filled);
    ice = wxFrozen;
    axis = normalize(mix(axis,vec3(0.,1.,0.),.96*standing));
    diffuseColor.rgb = mix(diffuseColor.rgb,mix(vec3(.040,.031,.020),vec3(.095,.066,.041),churned),.85*standing*thawed);

    if(wxFrozen>0.){
      // Set hard: grey, every crumb rimed, and a white-edged skin of ice below.
      float rime = smoothstep(.44,.72,grit.b+.3*(grain.a-.5));
      float hard = max(mud,max(.7*margin,.6*mire));
      diffuseColor.rgb = mix(diffuseColor.rgb,mix(vec3(.105,.092,.080),vec3(.36,.38,.40),.55*rime),.75*hard);
      float cloudy = clamp(.45+2.4*(grain.b-.5)+1.6*(grit.a-.5)+.9*smoothstep(.16,.0,dip-line),0.,1.);
      diffuseColor.rgb = mix(diffuseColor.rgb,mix(vec3(.052,.064,.070),vec3(.26,.31,.34),cloudy),.9*standing);
    }else{
      // Silt dries pale and matt where the water stood, and splits into plates.
      float drying = smoothstep(.03,.1,soaked)*(1.-smoothstep(.22,.4,soaked))*(1.-smoothstep(0.,.25,wxHaze.z));
      float crust = drying*max(.9*churned,clear*level*smoothstep(.14,.26,dip+.1*(.5-grit.b))*(.65+.25*gravel))*(1.-standing);
      if(crust>.01){
        vec3 silt = mix(vec3(.205,.163,.115),vec3(.315,.258,.187),clamp(.5+1.5*(grain.b-.5)+.5*(grit.b-.5),0.,1.));
        if(dist<16.){
          float seen = 1.-smoothstep(7.,16.,dist);
          float crack = mudCrack(p*7.5+.8*(grain.rg-.5)+.35*(grit.rg-.5));
          float foot = 7.5*max(length(pDx),length(pDy));
          silt *= 1.-seen*(.72*(1.-smoothstep(.02,.09+foot,crack))-.1*smoothstep(.1,.3,crack));
        }
        diffuseColor.rgb = mix(diffuseColor.rgb,silt,crust);
        grit.rg = mix(grit.rg,vec2(.5),.7*crust);
        slick *= 1.-crust;
      }
    }
  }
`
/** Open water mirrors the sky it lies under, most of all at a glance. */
export const mudSky = /* glsl */ `
  if(standing>0. || peatPool>0.){
    // The pool surface lies level even where the peat below it tilts.
    // Keep the low ripples but lose the normals of individual grass clumps.
    vec3 plane = normalize(mix(wNorm,vec3(.028*(grain.r-.5)+rainWave.x,1.,.028*(grain.g-.5)+rainWave.y),peatPool));
    vec3 look = wxRay/max(dist,.001), away = reflect(look,plane);
    away = normalize(vec3(away.x,max(away.y,.02),away.z));
    float edge = 1.-clamp(-dot(look,plane),0.,1.);
    float waterMirror = standing*(1.-.55*ice)+peatPool*(1.-.55*wxFrozen);
    float mirror = min(1.,waterMirror)*(.021+.979*edge*edge*edge*edge*edge);
    vec3 above = mix(skyScatter(away)*gain,wxLight*wxAirColor(0.),wxHaze.w)*lightResponse.x*(1.-.7*skyCover);
    // Below the local skyline the pool sees shaded land through
    // blue haze. Soften the crest across the ripples.
    float blocked = smoothstep(-.018,.032,mirrorRise*length(away.xz)-away.y);
    above *= mix(vec3(1.),vec3(.095,.145,.19),blocked);
    #ifdef WX_SKY_TABLE
      // Only the leg above the water bends with a ripple. A tyre at
      // contact stays attached to its reflection as the rings pass.
      if(puddleFrame.w>0. && wxFrozen==0. && look.y<0.){
        float level = 1.-smoothstep(.04,.35,abs(ground.y-puddleFrame.y));
        float reach = length(ground.xz-puddleFrame.xz);
        vec3 flatRay = look*vec3(1.,-1.,1.);
        vec3 ray = mix(flatRay,away,reach/max(.001,dist+reach));
        vec4 clip = puddleView*vec4(ray,0.);
        if(level>0. && clip.w>0. && all(lessThan(abs(clip.xy),vec2(clip.w)))){
          vec2 uv = .5+.5*clip.xy/clip.w;
          // Transparent black makes the filtered colour premultiplied at edges.
          vec4 craft = textureLod(puddleMap,uv,0.);
          above += (craft.rgb-above*craft.a)*level*puddleFrame.w;
        }
      }
    #endif
    // A shallow pool shows light focused on the bed. At grazing
    // angles the reflected sky obscures it naturally.
    outgoingLight *= 1.+.52*clamp(rainWave.z,-1.,1.);
    outgoingLight = mix(outgoingLight,above,mirror);
  }
`
