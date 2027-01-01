import { shadeSpan } from '../shade'

// Patterned Alaskan muskeg (string bog) and its shallow peat ponds, by the
// survey's moisture (water.g from fields.ts) and by drainage where there is none.
// Banks, dry scars and landing strips have neither.

export const muskegBog = /* glsl */ `
  float bogMoisture = drainage + .14 * (1. - smoothstep(26., 53., land.x));
  float bogBurn = max(species.y,0.);
  #ifdef TERRAIN_FIELDS
    // pools.ts knows the same moisture and noise, but none of the shading maps.
    bogMoisture = mix(bogMoisture, water.g + .20 * (rough.b - .5), region);
    bogBurn = min(bogBurn, mix(bogBurn, coverMap.a, region));
  #endif
  float bogDryScar = smoothstep(.35, .72, bogBurn) * (1. - smoothstep(.52, .72, bogMoisture));
  float bogBank = smoothstep(18., 40., land.x) * smoothstep(18., 40., toe) * (1. - shore) * (1. - wet);
  // A tile that touches a field knows how far each point lies from it. The
  // drained ground around a field ends raggedly, not with the tile.
  float fieldGap = strip.z == 0. ? 1000. : max(abs(strip.x) - strip.z, abs(strip.y) - (strip.w - kind * 1000.));
  float bogStrip = smoothstep(8., 22., boundary) * smoothstep(35., 95., fieldGap + 70. * (broad.b - .5));
  bog = smoothstep(.46, .70, bogMoisture)
      * smoothstep(.968, .999, slope)
      * (1. - smoothstep(105., 225., h))
      * bogBank * bogStrip * (1. - bogDryScar);
`

export const muskegFloor = /* glsl */ `
  // How far the water stands over the peat, and how much of a pixel it fills.
  float drowned = -1., brim = 1.;
  if(bog > 0.){
    float foot = max(length(pDx), length(pDy));
    // Where the peat has sunk over the centuries. The noise lies on a square
    // grid, so it is turned and bent, or the ponds would have straight sides.
    vec2 bent = p + (rough.b - .5) * vec2(83., 58.) + (broad.b - .5) * vec2(-104., 151.);
    mat2 askew = mat2(.819, -.574, .574, .819);
    float sag = textureGrad(field, askew * bent / 1130., askew * pDx / 1130., askew * pDy / 1130.).b;
    // Braided strings of rust sedge part dark hollows. They lie along the contours
    // of the peat, so they bend, fork and crowd together. Bogs that drain nowhere
    // have none, only hummocks and hollows. Strings are some 50 m apart, and stay
    // to be seen at any height until they are thinner than a pixel.
    vec2 bogWarp = p * .105 + 30. * vec2(sag - .5, .5 - sag) + 3.2 * vec2(rough.b - .5, rough.b - .5);
    float ribFade = 1. - smoothstep(12., 32., foot);
    float drift = .5 + .5 * sin(p.x * .0067 + p.y * .0031 + 7. * (broad.b - .5)) * sin(p.y * .0079 - p.x * .0023 + 1.7);
    float ribs = smoothstep(.38, .72, drift);
    // Slow swells turn them over a couple of hundred metres.
    float swell = p.y * .029 + 1.9 * sin(p.x * .0127);
    float phaseA = bogWarp.x * 1.08 + bogWarp.y * .58 + 4.6 * sin(swell);
    float phaseB = bogWarp.x * -.44 + bogWarp.y * 1.27 + 4. * (rough.b - .5);
    float peatTop = .5 + (.31 * sin(phaseA) + .14 * sin(phaseB)) * ribs * ribFade
      + mix(.5, .3, ribs) * (rough.b - .5) + mix(1.2, .3, ribs) * (.5 - sag) + .30 * (grain.b - .5);
    hummock = smoothstep(.45, .73, peatTop + .16 * (grit.b - .5));

    // Ponds gather where the peat has sunk, on flat wet ground clear of trees.
    // Where any of that gives out the water falls, so a pond draws back into its
    // hollows behind one clean shore. Most of a bog is wet moss, not water.
    float sunk = smoothstep(.49, .62, sag + .20 * (rough.b - .5) + .10 * (grain.b - .5));
    float gap = smoothstep(.50, .80, bog + .16 * (grain.b - .5));
    float clearing = 1. - smoothstep(.25, .50, land.z);
    float flatBed = smoothstep(.9945, .9992, slope);
    float away = smoothstep(18., 40., land.x) * smoothstep(18., 40., toe) * smoothstep(10., 24., boundary) * smoothstep(20., 45., fieldGap);
    float brimful = mix(.42, 1., sunk) * gap * clearing * flatBed * away;
    drowned = .94 * brimful - .36 - peatTop;
    brim = min(.03 + .035 * foot, .45);

    float mossRim = 4. * hummock * (1. - hummock);
    // Tussocks: the bumps of the crown map at the size of a sedge clump, and from
    // further off at the size of a hummock with its dwarf birch.
    vec4 tuft = vec4(.5, .5, .18, .43);
    if(foot < 3.){
      vec2 clump = askew * p, clumpDx = askew * pDx, clumpDy = askew * pDy;
      float far = smoothstep(.2, .8, foot);
      vec4 fine = far < 1. ? textureGrad(patterns, vec3(clump / 47., 0.), clumpDx / 47., clumpDy / 47.) : tuft;
      vec4 lumps = far > 0. ? textureGrad(patterns, vec3(clump / 131., 0.), clumpDx / 131., clumpDy / 131.) : tuft;
      // They crowd on the strings and in patches, with trodden sedge between.
      float crowd = smoothstep(.40, .62, grain.b + .5 * (rough.b - .5)) * mix(.5, 1., hummock);
      tuft = mix(tuft, mix(fine, lumps, far), mix(1., .55, far) * mix(.2, 1.15, crowd) * (1. - smoothstep(1., 3., foot)));
    }
    float mottle = rough.b + .8 * (grain.b - .5) + .5 * (grit.b - .5);
    vec3 peat = mix(vec3(.030, .026, .018), vec3(.070, .060, .028), smoothstep(.42, .78, mottle + .35 * hummock));
    vec3 sedge = mix(vec3(.122, .070, .032), vec3(.216, .150, .066), clamp(mottle + .4 * (sag - .5), 0., 1.));
    // Peat moss is red here, green there and mostly neither.
    vec3 wetMoss = mix(vec3(.082, .100, .034), vec3(.118, .044, .026), smoothstep(.50, .66, broad.b + .7 * (grain.b - .5)));
    vec3 mire = mix(peat, sedge, hummock);
    mire = mix(mire, wetMoss, .55 * mossRim * smoothstep(.36, .62, grain.b + .5 * (rough.b - .5)));
    // The shore is bare black mud for a step or two, then deep green sedge.
    float lap = brimful > 0. ? 1. - smoothstep(0., .10, -drowned) : 0.;
    mire = mix(mire, mix(vec3(.060, .074, .026), vec3(.020, .017, .012), smoothstep(.55, .95, lap)), .85 * lap);
    mire *= clamp(1. + 1.2 * (tuft.b - .18) - .6 * (tuft.a - .43) + .45 * (grit.a - .5), .4, 1.6);
    moss = mix(moss, mire, bog * .91);
    // Strings stand up out of the hollows, and their banks take the light.
    float swing = cos(swell);
    vec2 rise = .31 * ribs * ribFade * cos(phaseA) * vec2(.113 + .111 * swing * cos(p.x * .0127), .061 + .133 * swing)
      + .14 * ribs * ribFade * cos(phaseB) * vec2(-.046, .133) + .04 * (rough.rg - .5);
    groundPbrNorm = mix(groundPbrNorm, 1.2 * (tuft.rg - .5) * askew - rise * (1. + 14. * hummock * (1. - hummock)), bog);
  }
`

export const muskegPool = /* glsl */ `
  flark = smoothstep(-brim, brim, drowned);
  if(flark > 0.){
    pool = flark;
    // Peat stains the water like tea: brown over the shallows, then black.
    float depth = smoothstep(0., .20, drowned);
    soil = mix(soil, mix(vec3(.040, .029, .015), vec3(.007, .007, .006), depth), flark);
    groundPbrNorm *= 1. - flark;
  }
`

/** What a bog pond mirrors: the sky, the sun, and low down the trees around it. */
export const muskegSky = /* glsl */ `
  flark = min(flark, pool);
  if(flark > 0.){
    // Water lies level, whatever the ground it is painted on does.
    vec3 look = wxRay / max(dist, .001);
    vec3 still = normalize(vec3(.02 * (grit.r - .5), 1., .02 * (grit.g - .5)));
    vec3 away = reflect(look, still);
    away = normalize(vec3(away.x, max(away.y, .01), away.z));
    float edge = 1. - clamp(-dot(look, still), 0., 1.);
    float mirror = .021 + .979 * edge * edge * edge * edge * edge;
    vec3 above = mix(skyScatter(away) * gain, wxLight * wxAirColor(0.), wxHaze.w);
    // Low down it mirrors the land: hills as high as they stand round about, in the
    // haze, and before them the wood on the far side. The crest goes by where one
    // looks, and hardly by where the water is, or it breaks up into blots.
    vec2 heading = normalize(away.xz + 1e-5);
    float steep = away.y / max(length(away.xz), .05);
    float hills = .10;
    #ifdef TERRAIN_FIELDS
      float openSky = textureLod(worldRelief, reliefUV, 4.).a;
      hills = clamp(1.6 * sqrt(max(0., 1. - openSky) / max(openSky, .2)), .14, .7);
    #endif
    hills *= .7 + .6 * textureLod(field, p / 9100. + .6 * heading, 3.).b;
    above = mix(above, mix(above, wxLight * vec3(.050, .072, .080), .72), 1. - smoothstep(.75 * hills, 1.2 * hills, steep));
    // A look that leaves the water passes below the treetops this far, and meets the
    // trees that stand there: those of the shade map, and a few wherever that ends.
    // Looked down on steeply, water mirrors too little to show them.
    if(steep < .6){
      float under = min(15. / max(steep, .01), 600.), wood = 0.;
      for(float k = .12; k < 1.; k += .25){
        vec2 there = p + k * under * heading;
        float seen = 1. - smoothstep(470., 570., distance(there, cameraPosition.xz));
        float crowns = 1. - textureLod(shadows, there / ${shadeSpan}., log2(max(1., .17 * under))).g;
        wood += mix(.02, crowns, seen) * (1. - k);
      }
      above = mix(above, wxLight * vec3(.020, .030, .021), .8 * (1. - exp(-.11 * under * wood)) * (1. - smoothstep(.35, .6, steep)));
    }
    outgoingLight = mix(outgoingLight, above * lightResponse.x, flark * mirror);
  }
`
