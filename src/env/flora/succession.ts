// Apply once to the organic layer, including the treeless centre of a recent
// fire. The survey packs 1 - years/42 (zero is mature). Outside it, grove
// severity stands in for recency, with the freshest ground at the core.
export const succession = /* glsl */ `
  float burn = max(species.y,0.);
  #ifdef TERRAIN_FIELDS
    // Filtered age can bleed across a channel. The grove supplies the
    // finer unburned boundary and exceeds packed recency at all three ages.
    burn = min(burn,mix(burn,coverMap.a,region));
    if(region*coverMap.r>0.) burn = 0.; // surveyed snow below the alpine snowline
  #endif
  if(burn>0. && wet==0. && shore==0. && glacier==0. && rock<.5){
    // The signed bank covers tidal water. Inland, keep the discharge peak
    // even when local relief pulls the blended drainage down in a channel.
    float draw = drainage;
    #ifdef TERRAIN_FIELDS
      draw = max(draw,region*max(water.g,1.15*water.r));
    #endif
    float margin = kind>0. ? min(boundary,max(edge.x,edge.y)) : boundary;
    float dry = (1.-smoothstep(.43,.62,draw))*(1.-smoothstep(.12,.41,bog));
    dry *= smoothstep(12.,38.,land.x)*smoothstep(7.,22.,margin);
    dry *= (1.-smoothstep(.08,.5,rock))*(1.-smoothstep(235.,425.,ground.y));

    // Bend the coarse front at stand and tussock scales. Cap its strength
    // so sheltered pockets of surviving canopy break up even a new scar.
    float front = 1.65*(rough.b-.5)-1.12*(broad.b-.5)+.37*(grain.b-.5);
    float scar = smoothstep(.14,.53,min(.64,burn)+front-.30*land.z);
    scar *= dry*smoothstep(0.,.35,burn);

    // The 2, 9 and 21 year survey centres are .95, .79 and .50.
    float phase = burn+.24*front;
    float mineral = smoothstep(.43,.68,rough.b+.48*(grain.b-.5));
    vec3 charred = mix(vec3(.021,.019,.017),vec3(.151,.096,.058),mineral);
    float flowers = smoothstep(.56,.72,broad.b+.55*(rough.b-.5)+.33*(grain.b-.5));
    vec3 stems = mix(vec3(.142,.064,.029),vec3(.168,.076,.042),flowers);
    float leaves = smoothstep(.08,.83,max(0.,species.x)+.45*land.z+.53*(rough.b-.5));
    vec3 young = mix(vec3(.074,.096,.036),vec3(.168,.154,.058),leaves);
    vec3 regrowth = mix(young,stems,smoothstep(.55,.76,phase));
    burnCover = .87*scar;
    moss = mix(moss,mix(regrowth,charred,smoothstep(.80,.94,phase)),burnCover);
  }
`
