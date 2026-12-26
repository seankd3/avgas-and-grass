// Patterned Alaskan muskeg (string bog) and intermittent shallow peat pools.
// Replaces the original flat bog tint and pool mask in terrain.ts.
// Approximates Art 20's wetSite() in GLSL using the available terrain channels
// (survey moisture water.g from fields.ts, drainage, concavity and bank distance),
// excluding Art 21 banks, Art 23 dry scars and landing strips.

export const muskegBog = /* glsl */ `
  float bogMoisture = drainage + .14 * (1. - smoothstep(26., 53., land.x));
  float bogBurn = species.y;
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
    vec2 bogWarp = p * .16 + vec2(3.1, -2.7) * (rough.rg - .5) + vec2(1.4, 1.9) * (broad.rg - .5);
    float ribFade = 1. - smoothstep(850., 1650., dist);
    // Slow swells bend the strings over a couple of hundred metres.
    float bendA = 3.4 * sin(p[1] * .029 + 1.9 * sin(p[0] * .0127));
    float bendB = 3.4 * sin(p[0] * .0257 + 2.1 * sin(p[1] * .0109));
    float ribA = sin(bogWarp.x * 1.08 + bogWarp.y * .58 + bendA + 2.8 * (rough.b - .5) + 1.5 * (broad.b - .5));
    float ribB = sin(bogWarp.x * -.44 + bogWarp.y * 1.27 + bendB + 2.3 * (broad.r - .5));
    float ribC = sin(bogWarp.x * .97 - bogWarp.y * .83 + bendA - bendB + 2.5 * (rough.r - .5));
    // No bog keeps one grain. Each set of strings leads for a stretch, and
    // where two are even they close into a net.
    float leadA = .12 + pow(.5 + .5 * sin(p[0] * .0083 + 1.7 * sin(p[1] * .0061)), 2.);
    float leadB = .12 + pow(.5 + .5 * sin(p[1] * .0071 + 2.2 * sin(p[0] * .0049) + 2.), 2.);
    float leadC = .12 + pow(.5 + .5 * sin((p[0] + p[1]) * .0057 + 4.), 2.);
    float strings = (ribA * leadA + ribB * leadB + ribC * leadC) / (leadA + leadB + leadC);
    float stringField = clamp(.5 + .52 * strings * ribFade
      + .38 * (grain.b - .5) + .22 * (grit.b - .5), 0., 1.);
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
  if(bog > .44 && slope > .9945 && fieldGap > 30. && shore == 0. && wet == 0.){
    // Confine shallow pools to flat, saturated peat hollows inside canopy gaps
    // so an ordinary damp clearing stays solid while true flarks glint at grazing angles.
    float hollow = 1. - smoothstep(.18, .44, hummock);
    float gap = smoothstep(.56, .82, bog + .22 * (grain.b - .52) + .16 * hollowGround);
    float clearing = 1. - smoothstep(.04, .21, land.z);
    float flatBed = smoothstep(.9945, .9997, slope);
    float away = smoothstep(18., 40., land.x) * smoothstep(18., 40., toe) * smoothstep(10., 24., boundary);
    // Ponds gather where peat has sunk. Most of a bog is wet moss, not water.
    float sunk = smoothstep(.52, .64, broad.b + .30 * (rough.b - .5) + .10 * (grain.b - .5));
    pool = hollow * gap * clearing * flatBed * away * mix(.05, 1., sunk);
    soil = mix(soil, vec3(.022, .044, .046), pool);
  }
`
