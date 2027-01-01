// Patterned Alaskan muskeg (string bog) and intermittent shallow peat pools.
// Replaces the original flat bog tint and pool mask in terrain.ts.
// Approximates Art 20's wetSite() in GLSL using the available terrain channels
// (survey moisture water.g from fields.ts, drainage, concavity and bank distance),
// excluding Art 21 banks, Art 23 dry scars and landing strips.

export const muskegBog = /* glsl */ `
  float bogMoisture = drainage + .14 * (1. - smoothstep(26., 53., land.x));
  float bogBurn = max(species.y,0.);
  float bogChannel = 0.;
  #ifdef TERRAIN_FIELDS
    bogMoisture = max(bogMoisture, region * (water.g + .18 * hollowGround));
    bogBurn = min(bogBurn, mix(bogBurn, coverMap.a, region));
    bogChannel = region * smoothstep(.58, .84, water.r);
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
      * bogBank * bogStrip * (1. - bogChannel) * (1. - bogDryScar);
`

export const muskegFloor = /* glsl */ `
  if(bog > 0.){
    // World-space braided strings of rust sedge separating dark peat hollows.
    // Fade the periodic ribs far away to avoid aliasing while keeping hummocks
    // locked across cruise (800 ft), low pass (150 ft) and walking views.
    // Strings lie along the contours of the peat, so they bend, fork and crowd
    // together. Bogs that drain nowhere have none, only hummocks and hollows.
    vec2 bogWarp = p * .105 + 30. * vec2(broad.b - .5, .5 - broad.b) + 3.2 * vec2(rough.b - .5, rough.b - .5);
    float ribFade = 1. - smoothstep(850., 1650., dist);
    float drift = .5 + .5 * sin(p.x * .0067 + p.y * .0031 + 7. * (broad.b - .5)) * sin(p.y * .0079 - p.x * .0023 + 1.7);
    float ribs = smoothstep(.38, .72, drift);
    // Slow swells turn them over a couple of hundred metres.
    float bend = 4.6 * sin(p.y * .029 + 1.9 * sin(p.x * .0127));
    float ribA = sin(bogWarp.x * 1.08 + bogWarp.y * .58 + bend);
    float ribB = sin(bogWarp.x * -.44 + bogWarp.y * 1.27 + 4. * (rough.b - .5));
    float stringField = clamp(.5 + (.31 * ribA + .14 * ribB) * ribs * ribFade
      + mix(.5, .3, ribs) * (rough.b - .5) + mix(1.2, .2, ribs) * (.5 - broad.b) + .38 * (grain.b - .5) + .22 * (grit.b - .5), 0., 1.);
    // Beyond the ribs only their share of open water remains.
    hummock = mix(.38, smoothstep(.45, .73, stringField), ribFade);
    float mossRim = 4. * hummock * (1. - hummock);
    vec3 peat = vec3(.027, .026, .021);
    vec3 sedge = mix(vec3(.142, .076, .031), vec3(.224, .134, .052),
      clamp(rough.b + .55 * (grit.b - .5), 0., 1.));
    vec3 rim = vec3(.074, .128, .034);
    vec3 mire = mix(mix(peat, sedge, hummock), rim, .68 * mossRim);
    moss = mix(moss, mire, bog * .91);
  }
`

export const muskegPool = /* glsl */ `
  if(bog > .44 && slope > .9945 && fieldGap > 30. && shore < .28 && wet < .24){
    // Confine shallow pools to flat, saturated peat hollows inside canopy gaps
    // so an ordinary damp clearing stays solid while true flarks glint at grazing angles.
    float hollow = 1. - smoothstep(.10, .48, hummock);
    float gap = smoothstep(.44, .60, bog) * smoothstep(.56, .82, bog + .22 * (grain.b - .52) + .16 * hollowGround);
    float clearing = 1. - smoothstep(.04, .21, land.z);
    float flatBed = smoothstep(.9945, .9997, slope);
    float away = smoothstep(18., 40., land.x) * smoothstep(18., 40., toe) * smoothstep(10., 24., boundary);
    // Taper through the outer bank and the drainage around a strip. A
    // trace of bank in a filtered texel must not empty the whole hollow.
    away *= smoothstep(30., 54., fieldGap) * (1. - smoothstep(0., .28, shore)) * (1. - smoothstep(0., .24, wet));
    float basin = gap * clearing * flatBed * away;
    float level = broad.b + .30 * (rough.b - .5) + .10 * (grain.b - .5);
    float sunk = smoothstep(.50, .69, level);
    pool = hollow * basin * mix(.05, 1., sunk);
    // Sedge and moss occupy the saturated shelf above the tea-coloured
    // water. Individual tufts break up the rim, averaging away in flight.
    float rim = basin * smoothstep(.50, .59, level) * (1. - smoothstep(.34, .66, hummock));
    vec3 mat = mix(vec3(.036,.044,.019), vec3(.118,.096,.033), smoothstep(.31,.68,grit.b+.4*(grain.a-.5)));
    soil = mix(soil, mat, .72 * rim);
    soil = mix(soil, mix(vec3(.042,.034,.016),vec3(.013,.023,.022),sunk), pool);
  }
`
