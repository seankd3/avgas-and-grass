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
  // Coverage of a band of half width w at distance d. Bands narrower than
  // a pixel fade to their mean instead of breaking into crawling dashes.
  float strand(float d, float w){
    float f = fwidth(d)+.001;
    return (1.-smoothstep(w-f,w+f,d))*min(1.,w/f);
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
    // The 2 m grain fades out with distance (233 * .52 = 121.16 in terrain.ts).
    // Remove its exact contribution from the snow line so snowfields stay fixed on approach.
    float line = ground.y+233.*m-121.16*(grain.b-.5)-181.*axis.z+167.*hollow+91.*chute
               - 302.*(1.-slope)-184.*crest+332.*cornice;
    float lip = slope+.23*blocks+.21*cornice+.17*hollow-.079*ledge;
    snow = smoothstep(849.,967.,line+52.*blocks-48.*ledge)
         * smoothstep(.458,.699,lip+.29*(rough.b-.5)-.018*fault);
    #ifdef TERRAIN_FIELDS
      snow = mix(snow,coverMap.r*smoothstep(.39,.66,lip),.68*region);
    #endif
    // Thin cover drifts into the fall-line gullies and leaves the ribs
    // between them scoured. Partial snow breaks into fingers, not a grey veil.
    float drifts = .55*(slab.x-.43)+.5*blocks+.32*chute-.3*crest;
    snow = smoothstep(.12,.88,snow+1.7*snow*(1.-snow)*drifts);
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
    // Follow the valley bend in land.ts. Bow the transverse bands
    // upstream at the margins where the ice drags against the wall.
    float bend = (p.y+13200.)/1950.;
    float crossFlow = p.x-8700.-380.*sin(bend);
    float s = crossFlow+62.*(broad.b-.5)+9.*(rough.b-.5);
    vec2 flow = vec2(s,p.y+.00034*s*s);
    float dsdy = -380.*cos(bend)/1950.;
    vec2 sGrad = vec2(pDx.x+dsdy*pDx.y,pDy.x+dsdy*pDy.y);
    vec2 flowDx = vec2(sGrad.x,pDx.y+.00068*s*sGrad.x);
    vec2 flowDy = vec2(sGrad.y,pDy.y+.00068*s*sGrad.y);
    vec4 flutes = textureGrad(field,flow/vec2(128.,885.),flowDx/vec2(128.,885.),flowDy/vec2(128.,885.));
    // Only the main tongue has a known flow frame. Its moraines and bands
    // end at its walls; any other ice keeps the zones and crevasses.
    float trunk = (1.-smoothstep(1000.,1350.,abs(crossFlow)))*(1.-smoothstep(-7700.,-7300.,p.y));
    // Keep the Blue Tongue landing area free of crevasses and streams.
    vec2 fromStrip = p-vec2(8700.,-13200.);
    vec2 onStrip = abs(vec2(fromStrip.x*.98769-fromStrip.y*.15643,fromStrip.y*.98769+fromStrip.x*.15643))-vec2(25.,270.);
    float apron = 1.-smoothstep(20.,120.,max(onStrip.x,onStrip.y));
    // Equilibrium line near 1300 m. Old firn reaches down the shaded
    // hollows in tongues along the flow; sunny, convex ice melts out first.
    float ela = 1295.+95.*(broad.b-.5)+64.*(flutes.b-.5)+28.*(rough.b-.5)+55.*south-80.*hollowGround;
    float neve = smoothstep(ela-22.,ela+46.,ground.y);
    float below = clamp((ela-ground.y)/950.,0.,1.);
    float toeIce = smoothstep(-11300.,-8590.,p.y)*trunk;
    float margin = 1.-smoothstep(.47,.92,glacier);
    // Medial moraines leave the spurs between the tributaries, melt out
    // below the equilibrium line, widen and crowd together as the tongue
    // narrows toward the toe.
    float squeeze = 1.-.52*below;
    float wobble = 23.*sin(p.y*.0019+1.3)+9.*sin(p.y*.0071)+16.*(broad.b-.5);
    float wide = max(1.5,(3.5+44.*below)*(.55+.9*flutes.a)+9.*(flutes.b-.5));
    float ragged = 13.*(flutes.b-.5)+7.*(rough.b-.5);
    float medial = max(strand(abs(s+305.*squeeze+wobble)+ragged,wide),
                       strand(abs(s-255.*squeeze+.7*wobble)+ragged,.8*wide));
    medial = max(medial,strand(abs(s-640.*squeeze-.5*wobble)+ragged,.6*wide)*smoothstep(-12600.,-11400.,p.y));
    // Icefalls shed their debris. Lateral moraines line the walls and the
    // last kilometre of the tongue turns grey.
    float steep = 1.-smoothstep(.9,.975,slope);
    medial *= trunk*smoothstep(0.,.09,below)*(1.-apron)*(1.-.6*steep);
    float cover = .58*margin+.55*smoothstep(.7,1.05,below)+.3*toeIce;
    float debris = smoothstep(.46,.82,cover+.5*(flutes.b-.5)+.4*(rough.b-.5))*(1.-.85*apron)*(1.-.75*steep);
    debris = max(debris,medial);
    // Crevasses open only where the ice is pulled apart: over steps in the
    // bed, in the shear along the walls and around the outside of the bend.
    // They close before the ice meets rock.
    float shear = smoothstep(.12,.5,margin)*(1.-smoothstep(.72,1.,margin));
    float outer = clamp(s*sin(bend)/650.,0.,1.)*trunk;
    float tension = max(steep,max(.72*shear,.66*outer))+.3*(flutes.b-.5)+.24*(rough.b-.5);
    float fall = smoothstep(.36,.7,tension)*smoothstep(.8,.97,extent)*(1.-apron)*(1.-debris);
    vec3 frost = vec3(0.);
    float crack = 0., serac = 0.;
    if(fall>0.){
      vec2 split = slabField(joints,vec3(flow.x,ground.y,flow.y)/vec3(715.,128.,169.)
                            +vec3(.026,.091,.058)*(rough.b-.5),planes,frost);
      crack = (1.-smoothstep(.02,.16+.13*fall,split.x+.22*(flutes.b-.5)))*fall;
      serac = (split.y-.5)*fall;
    }
    // Supraglacial streams run only on bare ice.
    float rill = abs(s-136.-51.*sin(p.y*.0041)-14.*sin(p.y*.016)-11.*(flutes.b-.5));
    float stream = strand(rill,1.3)*smoothstep(-14900.,-12500.,p.y)*(1.-neve)*(1.-apron)*(1.-debris);
    // Dirt bands arch downstream and crowd together around each bend.
    float phase = (flow.y*1.18-487.*sin(2.*bend))/138.;
    float bands = smoothstep(.2,.9,.5+.5*sin(6.2832*phase+3.*(flutes.b-.5)))
                * trunk*(1.-neve)*(.35+.65*sin(bend)*sin(bend))*smoothstep(0.,.15,below);
    // Weathered white crust on clean ice, dense blue ice where it is steep
    // and freshly broken, grey cryoconite toward the toe.
    float blue = smoothstep(.3,.85,flutes.b+.5*steep+.25*fall+.3*(rough.b-.5));
    vec3 ice = mix(vec3(.44,.495,.53),vec3(.29,.395,.45),blue);
    ice = mix(ice,vec3(.33,.335,.33),.6*smoothstep(.3,1.,below)*(1.-.5*blue));
    ice *= (.94+.2*(rough.b-.5)+.35*serac)*(1.-.14*bands);
    vec3 firn = mix(vec3(.6,.665,.72),vec3(.8,.85,.895),smoothstep(ela+40.,ela+420.,ground.y));
    firn *= .95+.12*(rough.b-.5)+.06*(flutes.b-.5);
    ice = mix(ice,firn,neve);
    ice = mix(ice,vec3(.035,.1,.145),crack*(1.-.3*neve));
    ice = mix(ice,vec3(.02,.085,.105),stream);
    ice = mix(ice,stones*(.75+.4*(flutes.b-.5)+.2*(rough.b-.5)),debris*(1.-.85*neve));
    soil = mix(soil,ice,extent);
    vec2 facets = ((flutes.rg-.5)*.14+(grain.rg-.5)*.22+(rough.rg-.5)*.16)*(1.-.45*neve);
    facets = mix(facets*(1.-stream),grain.rg-.5,debris);
    fracture = mix(fracture,vec3(facets.x,0.,facets.y)+frost*fall*.71*(1.-debris),extent);
    iceLight = extent*(1.-debris)*(1.-.7*neve)*(.12+.45*crack+.2*blue+.2*stream);
    snow = mix(snow,neve*(1.-debris),extent);
    rock = max(rock,extent);
  }
`
