// The projections on either cliff face have vertical V. Blend height
// gradients in world space before projecting onto the actual tangent plane.
export const slabs = /* glsl */ `
  uniform sampler2D joints;
  vec2 slabField(vec3 q, vec3 w, out vec3 gradient){
    vec4 side = texture2D(joints,q.zy);
    vec4 top = texture2D(joints,q.xz);
    vec4 front = texture2D(joints,q.xy);
    gradient = w.x*vec3(0.,side.g-.5,side.r-.5)
             + w.y*vec3(top.r-.5,0.,top.g-.5)
             + w.z*vec3(front.r-.5,front.g-.5,0.);
    return w.x*side.ba+w.y*top.ba+w.z*front.ba;
  }
`

export const highCountry = /* glsl */ `
  float iceLight = 0.;
  float extent = smoothstep(.22,.88,land.w+.22*(rough.b-.5))*smoothstep(.29,.79,slope+.22*(rough.b-.5));
  vec3 planes = axis*axis;
  planes *= planes;
  planes /= dot(planes,vec3(1.));
  if(rock>0. && extent<1.){
    // 12 m joint sets and 1.7 m frost-shattered blocks. Dip the faces
    // without tilting the top projection, which also covers the talus.
    vec3 q = ground;
    q.y += dot(p,vec2(.18,-.09));
    vec2 slab = slabField(q/vec3(195.,88.,195.)+vec3(.12,-.08,.063)*(rough.b-.5),planes,fracture);
    vec3 chips = vec3(0.);
    vec2 chip = vec2(.69,.5);
    if(dist<510.){
      vec2 fine = slabField(ground/27.+.033*(rough.b-.5),planes,chips);
      float nearRock = 1.-smoothstep(225.,510.,dist);
      chip = mix(chip,fine,nearRock);
      chips *= nearRock;
    }
    float blocks = .37*(slab.y-.5)+.85*(rough.b-.5);
    float fresh = smoothstep(.35,.67,rough.b+.23*(chip.y-.5));
    float fault = 1.-smoothstep(.02,.25,slab.x+.47*(rough.b-.5));
    float hollow = smoothstep(.025,.72,species.z);
    float crest = smoothstep(.05,.82,-species.z);
    float cliff = 1.-smoothstep(.59,.84,slope+.12*blocks);
    vec2 bedding = vec2(dot(p,vec2(.74,-.57)),q.y);
    vec4 beds = texture2D(field,bedding/vec2(530.,82.)+vec2(m*.13,broad.b*.53+blocks*.13));
    float ledge = smoothstep(.42,.63,beds.b+.13*blocks);
    // Loose rock collects below the gully mouths near the angle of repose.
    float chute = smoothstep(.54,.74,seams+.14*blocks+.25*hollow);
    float fan = (1.-cliff)*(1.-smoothstep(.86,.993,slope))*(.41+.59*chute);
    float oxide = smoothstep(.34,.92,broad.b+.32*blocks+.42*(beds.b-.5));
    vec3 stone = mix(vec3(.069,.08,.096),vec3(.217,.17,.135),oxide);
    stone *= (.75+.46*ledge+.33*blocks)*(1.-.23*cliff)*(1.-.31*fault*fresh);
    stone = mix(stone,vec3(.219,.194,.16)*(.56+.74*rough.b+.3*blocks),fan);
    stone *= (.76+.29*chip.x+.33*(chip.y-.5))*(.77+.46*rough.b);
    float lichen = (1.-smoothstep(540.,1020.,h))*(1.-cliff)
                 * smoothstep(.57,.84,rough.b+.45*(chip.y-.5)+.27*blocks);
    stone = mix(stone,vec3(.174,.164,.066),lichen*.65);
    fracture = fracture*(.13+.31*fresh)*(.47+.53*cliff)+chips*(.5+.51*fan)
             + vec3(beds.r-.5,beds.g-.5,rough.r-.5)*.51;

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    float line = ground.y+233.*m-181.*axis.z+167.*hollow+91.*chute
               - 302.*(1.-slope)-184.*crest+332.*cornice;
    float lip = slope+.23*blocks+.21*cornice+.17*hollow-.079*ledge;
    snow = smoothstep(849.,967.,line+52.*blocks-48.*ledge)
         * smoothstep(.458,.699,lip+.29*(rough.b-.5)-.018*fault);
    float firn = smoothstep(930.,1530.,line);
    vec3 crust = mix(vec3(.55,.628,.685),vec3(.814,.876,.927),firn);
    crust *= .92+.15*rough.b+.09*cornice-.11*hollow;
    // Invert the cushion normals for ablation cups in old snow.
    vec2 cups = (rough.rg-.5)*.19-(grain.rg-.5)*(.24-.16*firn)+(grit.rg-.5)*.08;
    fracture = mix(fracture,vec3(cups.x,0.,cups.y),snow);
    stone = mix(stone,crust,snow)*(1.-.29*hollow)*(1.-.32*chute*(1.-snow));
    soil = mix(soil,stone,rock);
  }
  if(extent>0.){
    // Follow the valley bend in land.ts. Bow the transverse crevasses
    // upstream at the margins where the ice drags against the wall.
    float crossFlow = p.x-8700.-380.*sin((p.y+13200.)/1950.);
    float s = crossFlow+62.*(broad.b-.5)+9.*(rough.b-.5);
    vec2 flow = vec2(s,p.y+.00034*s*s);
    vec4 flutes = texture2D(field,flow/vec2(128.,885.));
    // Project fractured ice onto the walls too. Let bare rock break
    // through the ice along the steepest sides of the cirque.
    vec3 frost;
    vec2 split = slabField(vec3(flow.x,ground.y,flow.y)/vec3(715.,128.,169.)
                          +vec3(.026,.091,.058)*(rough.b-.5),planes,frost);
    float toeIce = smoothstep(-11300.,-8590.,p.y);
    float margin = 1.-smoothstep(.47,.92,land.w);
    float tension = broad.b+.11*toeIce+.24*(1.-slope)+.34*(flutes.b-.5);
    float fall = smoothstep(.47,.77,tension+.49*(rough.b-.5));
    float crack = (1.-smoothstep(.02,.16+.13*fall,split.x+.22*(flutes.b-.5)))*fall;
    float serac = (split.y-.5)*fall;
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
