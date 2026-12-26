// Both inserts run in terrain's main(). Positive grove curvature is a hollow.
// Reuse the drainage colours and the westerly lee aspect from highCountry.
export const groundDusting = /* glsl */ `
  float wxDust = 0.;
  // The wind has sorted the snow, and the water has found the low ground.
  // On dry bare ground there is nothing to sort, and none of it is worked out.
  vec3 wxHere = wxLying.x>0. || wxLying.y>0. ? laying(lying,wxLying.zw,land.z,wxLying.y) : vec3(1.,0.,0.);
  float wxDeep = wxLying.x*wxHere.x;
  if((wxSnow>0. || wxDeep>0.) && wet==0. && pool==0. && ground.y>.1){
    float pocket = smoothstep(.025,.72,species.z);
    float crest = smoothstep(.05,.82,-species.z);
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float lip = crest*lee*rock;
    float sun = exposure*max(0.,dot(axis,wxSun));
    float seams = .68*rough.b+.32*broad.b+.18*(grain.b-.5);
    float shelter = seams+.28*pocket+.19*lip-.22*(crest-lip)-.14*sun;
    // Only narrow gullies hold powder on the steeper faces. The leading
    // edge moves through the relief as the squall builds.
    float bench = smoothstep(.56,.94,slope+.09*pocket+.06*lip);
    float catchment = smoothstep(.53,.78,shelter+.37*wxSnow-.18*rock*(1.-bench));
    wxDust = .62*wxSnow*bench*catchment*(1.-max(snow,land.w));
    // What has fallen stays. A few centimetres fill the hollows first, and a
    // hand's depth covers all but the steep faces and the knobs of the relief.
    float lain = smoothstep(.12,.62,10.*wxDeep+min(1.,40.*wxDeep)*.5*(shelter-.45));
    wxDust = max(wxDust,.97*lain*smoothstep(.5,.8,slope)*(1.-max(snow,land.w)));
    vec3 powder = vec3(.67,.74,.82)*mix(1.,exposure,.55)*(1.+.065*lip);
    // Drifts stand bright and full. Wet snow is grey, and a glaze shows blue where the wind has polished it.
    powder *= (1.-.2*wxLain.y)*mix(vec3(1.),vec3(.84,.93,1.02),.7*wxLain.z)*(1.+.05*clamp(wxHere.x-1.,-1.,1.));
    // Isolate the non-crown ground contribution so autumn canopy keeps its exact
    // weight and receives zero powder while dry layer weights stay unchanged.
    vec3 crownPart = crownWeight*crown*shadeScale;
    vec3 groundPart = max(vec3(0.),diffuseColor.rgb-crownPart);
    diffuseColor.rgb = crownPart+mix(groundPart,powder*(1.-crownWeight),wxDust);
  }
`

// Wetness already decays in Atmosphere. Raised gravel loses its film early,
// while hollows remain dark through the tail of that same drying curve.
export const groundRain = /* glsl */ `
  float wxDamp = max(wxHaze.z,.85*wxHere.z);
  if(wxDamp>0.){
    float retention = clamp(.58*rough.b+.42*grain.b+.42*species.z+.24*(1.-exposure),0.,1.);
    float drain = gravel*(1.-retention);
    float film = smoothstep(.42*drain,1.,wxDamp);
    float absorption = .14+.16*retention+.05*rock-.05*drain;
    float visibleDust = wxDust*(1.-crownWeight);
    gl_FragColor.rgb *= 1.-film*absorption*(1.-max(snow,land.w))*(1.-visibleDust)*(1.-pool);
  }
`
