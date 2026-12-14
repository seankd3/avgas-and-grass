// The projections on either cliff face have vertical V. Blend height
// gradients in world space before projecting onto the actual tangent plane.
export const slabs = /* glsl */ `
  uniform sampler2D joints;
  vec2 slabField(sampler2D relief, vec3 q, vec3 w, out vec3 gradient){
    // Scale screen-space derivatives by 2^0.42 to match texture2D(..., .42)
    // mip bias cleanly across dynamic per-axis skips with no quad artifacts.
    vec3 dqx = dFdx(q)*1.338, dqy = dFdy(q)*1.338;
    gradient = vec3(0.);
    vec2 val = vec2(0.);
    if(w.x>0.){
      vec4 side = textureGrad(relief,q.zy,dqx.zy,dqy.zy);
      gradient += w.x*vec3(0.,side.g-.5,side.r-.5);
      val += w.x*side.ba;
    }
    if(w.y>0.){
      vec4 top = textureGrad(relief,q.xz,dqx.xz,dqy.xz);
      gradient += w.y*vec3(top.r-.5,0.,top.g-.5);
      val += w.y*top.ba;
    }
    if(w.z>0.){
      vec4 front = textureGrad(relief,q.xy,dqx.xy,dqy.xy);
      gradient += w.z*vec3(front.r-.5,front.g-.5,0.);
      val += w.z*front.ba;
    }
    return val;
  }
`

export const highCountry = /* glsl */ `
  float iceLight = 0.;
  vec3 planes = axis*axis;
  planes *= planes;
  planes /= dot(planes,vec3(1.));
  // Drop negligible (<1.5%) triplanar axes continuously so flat ground and
  // cardinal cliffs execute 1-2 texture fetches instead of all 3.
  planes = max(vec3(0.),planes-.015);
  planes /= dot(planes,vec3(1.));
  if(rock>0. && extent<1.){
    // Offset each projection with terrain-scale relief. A single
    // world-space coordinate keeps the three faces welded at ridges.
    vec3 q = ground + vec3(drift.x,43.*(broad.b-.5),drift.y);
    // Gullies etch the face along the fall line. Reserve polygonal
    // fracture cells for close chips and ice, where the joints are real.
    q.xz += vec2(.17,-.09)*q.y;
    vec2 slab = slabField(field,q/vec3(127.,214.,127.),planes,fracture);
    slab.x = .43+2.25*(slab.x-.5);
    vec3 chips = vec3(0.);
    vec2 chip = vec2(.69,.5);
    if(dist<325.){
      vec2 fine = slabField(joints,ground/27.+.033*(rough.b-.5),planes,chips);
      float nearRock = 1.-smoothstep(120.,325.,dist);
      chip = mix(chip,fine,nearRock);
      chips *= nearRock;
    }
    float hollow = smoothstep(.025,.72,species.z);
    float crest = smoothstep(.05,.82,-species.z);
    float blocks = .42*(slab.y-.5)+.76*(rough.b-.5);
    float cliff = 1.-smoothstep(.57,.85,slope+.12*blocks);
    float fault = 1.-smoothstep(.03,.34,slab.x+.35*(rough.b-.5));
    float ledge = clamp(.42+.82*blocks+.36*(slab.x-.4),0.,1.);
    // Weathering follows aspect and water. Fresh blue-grey fractures
    // break through the oxidised shoulders, with rubble below the chutes.
    float chute = smoothstep(.42,.69,seams+.19*blocks+.31*hollow);
    float fan = (1.-cliff)*(1.-smoothstep(.86,.993,slope))*(.41+.59*chute);
    float oxide = clamp(.20+.55*south+.75*(broad.b-.5)+.43*blocks-.27*dampSlope,0.,1.);
    vec3 stone = mix(vec3(.078,.084,.091),vec3(.251,.191,.135),oxide);
    stone = mix(stone,vec3(.193,.168,.137)*(.72+.51*rough.b),fan);
    stone *= (1.+.69*blocks+.27*(slab.x-.43)-.19*cliff-.21*fault)
           * (.83+.25*chip.x+.33*(chip.y-.5))*(1.-.11*hollow-.14*dampSlope+.12*crest);
    float lichen = (1.-smoothstep(480.,960.,h))*(1.-cliff)*dampSlope;
    stone = mix(stone,vec3(.109,.116,.042),lichen*.44);
    fracture = fracture*(.61+.42*cliff)+chips*(.5+.51*fan)
             + vec3(rough.r-.5,0.,rough.g-.5)*.52;

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    float line = ground.y+233.*m-181.*axis.z+167.*hollow+91.*chute
               - 302.*(1.-slope)-184.*crest+332.*cornice;
    float lip = slope+.23*blocks+.21*cornice+.17*hollow-.079*ledge;
    snow = smoothstep(849.,967.,line+52.*blocks-48.*ledge)
         * smoothstep(.458,.699,lip+.29*(rough.b-.5)-.018*fault);
    #ifdef TERRAIN_FIELDS
      snow = mix(snow,coverMap.r*smoothstep(.39,.66,lip),.68*region);
    #endif
    wetRock = dampSlope*chute*(1.-snow)*(1.-extent);
    float firn = smoothstep(930.,1530.,line);
    vec3 crust = mix(vec3(.55,.628,.685),vec3(.814,.876,.927),firn);
    crust *= .92+.15*rough.b+.09*cornice-.11*hollow;
    // Invert the relief for ablation cups in old snow.
    vec2 cups = (rough.rg-.5)*.19-(grain.rg-.5)*(.24-.16*firn)+(grit.rg-.5)*.08;
    fracture = mix(fracture,vec3(cups.x,0.,cups.y),snow);
    stone = mix(stone,crust,snow)*(1.-.17*hollow)*(1.-.23*chute*(1.-snow));
    soil = mix(soil,stone,rock);
  }
  if(extent>0.){
    // Follow the valley bend in land.ts. Bow the transverse crevasses
    // upstream at the margins where the ice drags against the wall.
    float crossFlow = p.x-8700.-380.*sin((p.y+13200.)/1950.);
    float s = crossFlow+62.*(broad.b-.5)+9.*(rough.b-.5);
    vec2 flow = vec2(s,p.y+.00034*s*s);
    vec4 flutes = texture2D(field,flow/vec2(128.,885.));
    float toeIce = smoothstep(-11300.,-8590.,p.y);
    float margin = 1.-smoothstep(.47,.92,glacier);
    float tension = broad.b+.11*toeIce+.24*(1.-slope)+.34*(flutes.b-.5);
    float fall = smoothstep(.47,.77,tension+.49*(rough.b-.5));
    // Project fractured ice onto the walls too, skipping the triplanar joint
    // fetches where the ice is unfractured (fall == 0).
    vec3 frost = vec3(0.);
    float crack = 0., serac = 0.;
    if(fall>0.){
      vec2 split = slabField(joints,vec3(flow.x,ground.y,flow.y)/vec3(715.,128.,169.)
                            +vec3(.026,.091,.058)*(rough.b-.5),planes,frost);
      crack = (1.-smoothstep(.02,.16+.13*fall,split.x+.22*(flutes.b-.5)))*fall;
      serac = (split.y-.5)*fall;
    }
    float braid = min(abs(s+242.+69.*sin(p.y*.0022)),abs(s-331.+91.*sin(p.y*.0014)));
    float debris = smoothstep(.42,.76,margin+.59*toeIce+.94*(flutes.b-.5)
                  +.61*(1.-smoothstep(2.,51.+43.*toeIce,braid))+.75*(rough.b-.5));
    float rill = abs(s-136.-51.*sin(p.y*.0041)-14.*sin(p.y*.016)-11.*(flutes.b-.5));
    float stream = (1.-smoothstep(.68,3.3,rill))*smoothstep(-14900.,-12500.,p.y);
    float bare = smoothstep(.28,.86,flutes.b+.28*toeIce+.32*(rough.b-.5));
    vec3 ice = mix(vec3(.822,.878,.92),vec3(.388,.561,.644),bare);
    ice *= .94+.47*(rough.b-.5)+.48*serac;
    ice = mix(ice,vec3(.022,.13,.207),crack);
    ice = mix(ice,vec3(.024,.212,.281),stream);
    ice = mix(ice,stones*(.31+.62*flutes.b+.37*(grain.b-.5)),debris);
    soil = mix(soil,ice,extent);
    vec2 facets = (flutes.rg-.5)*.14+(grain.rg-.5)*.22+(rough.rg-.5)*.16;
    facets = mix(facets*(1.-stream),grain.rg-.5,debris);
    fracture = mix(fracture,vec3(facets.x,0.,facets.y)+frost*fall*.71*(1.-debris),extent);
    iceLight = extent*(1.-debris)*(.24+.49*crack+.35*bare+.21*stream);
    snow *= 1.-extent;
    rock = max(rock,extent);
  }
`
