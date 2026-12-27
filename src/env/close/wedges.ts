// Ice wedges. Frozen ground splits in the cold, meltwater freezes in the crack,
// and after some thousand winters the flats are cut into many-sided plots about
// 17 m wide, with wet troughs between raised rims. The 25 cm ground carves the
// same plots that the material paints, so both number them alike.
export const plot = 17

/** The hash of erode.ts, for the graphics card. */
export const wedgeLib = /* glsl */ `
  float wedgeHash(ivec2 at, int k){
    uint n = (uint(at.x)*374761393u)^(uint(at.y)*668265263u)^(uint(k)*1442695041u);
    n = (n^(n>>15u))*2246822519u;
    n = (n^(n>>13u))*3266489917u;
    return float((n^(n>>16u))>>8u)/16777216.;
  }
  // Closeness to the middle of a plot, to its rim, and the lot it drew.
  vec3 wedgePlot(vec2 p){
    // Cracks wander, and run closer together in some places than in others.
    vec2 q = p/${plot}.+.55*vec2(sin(p.y*.021+1.7*sin(p.x*.0083)),sin(p.x*.019+1.3*sin(p.y*.0097+2.)));
    ivec2 home = ivec2(floor(q));
    float near = 9., next = 9., lot = 0.;
    for(int b=-1;b<=1;b++) for(int a=-1;a<=1;a++){
      ivec2 at = home+ivec2(a,b);
      vec2 d = q-vec2(at)-.15-.7*vec2(wedgeHash(at,57),wedgeHash(at,58));
      float away = dot(d,d);
      if(away<near){ next = near; near = away; lot = wedgeHash(at,59); }
      else if(away<next) next = away;
    }
    return vec3(sqrt(near),sqrt(next)-sqrt(near),lot);
  }
`

/** Paints the plots. Needs `moss`, `bog`, `pool` ground of the terrain material. */
export const wedgeFloor = /* glsl */ `
  float wedge = 0., trough = 0.;
  #ifdef TERRAIN_FIELDS
    if(region>0. && dist<4200. && slope>.992){
      float frozen = textureGrad(cover,vec3(regionUV,2.),pDx/44020.,pDy/44020.).b;
      wedge = region*smoothstep(.5,.8,frozen+.16*(rough.b-.5))*smoothstep(.992,.9985,slope)*(1.-smoothstep(.12,.4,land.z))
        
        // Young ground, freshly drained or washed over, has not cracked yet.
        *smoothstep(.40,.60,broad.b+.45*(rough.b-.5)+.10*sin(p.x*.0031+2.*sin(p.y*.0017)))
        *smoothstep(12.,34.,land.x)*(1.-shore)*(1.-wet)*smoothstep(8.,22.,boundary)*(1.-smoothstep(120.,260.,ground.y));
      if(wedge>.01){
        vec3 lot = wedgePlot(p);
        // Lines thinner than a pixel fade into their average.
        float grainSize = max(length(pDx),length(pDy))/${plot}.;
        // Its banks slump, so no edge runs clean.
        float ragged = lot.y+.22*(grain.b-.5)+.05*(rough.b-.5)+.4*fray;
        float line = 1.-smoothstep(.03,.12+grainSize,ragged);
        trough = line*min(1.,.16/(.05+grainSize))*(.45+.75*smoothstep(.3,.7,rough.b));
        float rim = smoothstep(.1,.2,lot.y)*(1.-smoothstep(.2,.38,lot.y))*(1.-smoothstep(.1,.4,grainSize));
        // Some plots have sunk in the middle and hold water. Others drained and went pale.
        float sunk = smoothstep(.55,.8,lot.z+.5*(broad.b-.5));
        vec3 basin = mix(vec3(.150,.124,.056),vec3(.092,.096,.040),sunk);
        basin = mix(basin,vec3(.172,.148,.082),(1.-sunk)*smoothstep(.45,.2,lot.z));
        vec3 plots = mix(basin,vec3(.158,.112,.060),rim*.7);
        // Wet sedge grows along the banks. Only the middle is bare dark peat.
        plots = mix(plots,mix(vec3(.112,.128,.044),vec3(.062,.058,.032),smoothstep(.55,.95,line)),min(1.,1.5*trough));
        plots *= clamp(groundMod,vec3(.6),vec3(1.5))*(.88+.5*(rough.b-.5)+.3*(grain.b-.5));
        moss = mix(moss,plots,.78*wedge);
        bog *= 1.-wedge;
      }
    }
  #endif
`
export const wedgePool = /* glsl */ `
  #ifdef TERRAIN_FIELDS
    if(wedge>.01 && dist<4200.){
      // Water stands in the deeper troughs and in the lowest plots.
      vec3 lot = wedgePlot(p);
      float still = max(smoothstep(.5,.72,trough+.5*(rough.b-.5)+.3*(broad.b-.5)),
        smoothstep(.8,.9,lot.z+.4*(broad.b-.5))*smoothstep(.2,.34,lot.y+.1*(grain.b-.5)));
      still *= wedge*smoothstep(.55,.75,water.g+.2*(broad.b-.5));
      pool = max(pool,still);
      soil = mix(soil,vec3(.022,.044,.046),still);
    }
  #endif
`
