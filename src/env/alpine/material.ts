// The projections on either cliff face have vertical V. Blend height
// gradients in world space before projecting onto the actual tangent plane.
export const slabs = /* glsl */ `
  uniform sampler2D joints;
  vec2 slabField(sampler2D relief, vec3 q, vec3 dqx, vec3 dqy, vec3 w, out vec3 gradient){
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
    // Gullies etch the face along the fall line. Pair macro mountain-scale
    // rock buttresses and couloirs (sharp out to 18 km) with mid-scale bedding
    // strata and close fracture chips without duplicate mid-range fetches.
    q.xz += vec2(.17,-.09)*q.y;
    vec3 gDx = vec3(pDx.x,yDx,pDx.y);
    vec3 gDy = vec3(pDy.x,yDy,pDy.y);
    vec3 qDx = vec3(pDx.x+.17*yDx,yDx,pDx.y-.09*yDx);
    vec3 qDy = vec3(pDy.x+.17*yDy,yDy,pDy.y-.09*yDy);
    vec3 macroScale = vec3(520.,220.,520.);
    vec2 slab = slabField(joints,q/macroScale,qDx/macroScale,qDy/macroScale,planes,fracture);
    vec3 strataGrad = vec3(0.);
    vec2 strata = vec2(.62,.5);
    if(dist<3800.){
      vec3 strataScale = vec3(105.,54.,105.);
      vec2 mid = slabField(joints,q/strataScale,qDx/strataScale,qDy/strataScale,planes,strataGrad);
      float midRock = 1.-smoothstep(2000.,3800.,dist);
      strata = mix(strata,mid,midRock);
      strataGrad *= midRock;
    }
    vec3 chips = vec3(0.);
    vec2 chip = vec2(.72,.5);
    if(dist<780.){
      vec3 fineScale = vec3(22.,14.,22.);
      vec2 fine = slabField(joints,ground/fineScale+.033*(rough.b-.5),gDx/fineScale,gDy/fineScale,planes,chips);
      float nearRock = 1.-smoothstep(350.,780.,dist);
      chip = mix(chip,fine,nearRock);
      chips *= nearRock;
    }
    float hollow = smoothstep(.02,.65,species.z);
    float crest = smoothstep(.04,.75,-species.z);
    float blocks = .56*(slab.y-.5)+.46*(rough.b-.5)+.48*(strata.y-.5);
    float cliff = 1.-smoothstep(.56,.87,slope+.12*blocks);
    float fault = 1.-smoothstep(.08,.48,slab.x*.65+strata.x*.40+.24*(rough.b-.5));
    float ledge = clamp(.40+.85*blocks+.50*(slab.x-.45)+.38*(strata.x-.5),0.,1.);
    // Weathering follows aspect, elevation and water. Alluvial river cutbanks
    // show stratified silt and cobble; high peaks expose dark slate and iron-oxide ribs.
    float cutbank = (1.-upland)*(1.-smoothstep(.66,.92,slope));
    float chute = smoothstep(.34,.66,seams+.28*blocks+.36*hollow+.30*(1.-slab.x)+.18*(1.-strata.x));
    float fan = (1.-cliff)*(1.-smoothstep(.85,.992,slope))*(.41+.59*chute);
    float oxide = clamp(.16+.46*south+.64*(broad.b-.5)+.68*(slab.y-.5)+.42*(strata.y-.5)+.28*blocks-.25*dampSlope,0.,1.);
    vec3 darkSlate = vec3(.036,.042,.050);
    vec3 warmRock = vec3(.262,.192,.130);
    vec3 stone = mix(darkSlate,warmRock,oxide);
    vec3 bluffSoil = mix(vec3(.105,.084,.060),vec3(.238,.192,.134),clamp(.45+.85*(strata.y-.5)+.55*(chip.y-.5),0.,1.));
    stone = mix(stone,bluffSoil*(.72+.44*chip.x),cutbank*.86);
    stone = mix(stone,vec3(.168,.146,.118)*(.60+.72*rough.b),fan*(1.-cutbank*.65));
    // Strong macro couloir and crevice cavity AO sculpts steep faces cleanly
    // while keeping gentler subalpine shoulders free of dark polygon seams.
    float macroAO = mix(.72+.28*slab.x, .48+.52*slab.x, cliff);
    float creviceAO = macroAO*(.68+.32*strata.x)*(.76+.24*chip.x)*(1.-.26*fault*cliff)*(1.-.22*hollow);
    stone *= (1.+.72*blocks+.36*(slab.x-.48)-.20*cliff)*creviceAO*(1.-.14*dampSlope+.22*crest);
    // Subalpine dwarf-alder draws and alpine lichen break up lower mountain flanks.
    float subalpine = (1.-smoothstep(420.,840.,h))*(1.-cliff)*(1.-cutbank);
    float alderDraw = subalpine*smoothstep(.25,.75,dampSlope+.45*hollow+.35*(1.-slab.x));
    stone = mix(stone,vec3(.048,.066,.032),alderDraw*.62);
    float tundraMat = subalpine*(1.-alderDraw)*smoothstep(.35,.78,slab.y*.55+broad.b*.45+.25*south);
    stone = mix(stone,vec3(.165,.092,.048),tundraMat*.44);
    // Dark undercut turf lip where forest floor meets a steep river cutbank.
    float turfLip = cutbank*smoothstep(.58,.86,slope)*smoothstep(.15,.7,land.z);
    stone *= 1.-.38*turfLip;
    fracture = fracture*(1.08+.88*cliff)
             + strataGrad*(.76+.56*cliff+.38*cutbank)
             + chips*(.62+.46*fan+.36*cutbank)
             + vec3(rough.r-.5,0.,rough.g-.5)*.46;

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    // The 2 m grain fades out with distance (233 * .52 = 121.16 in terrain.ts).
    // Remove its exact contribution from the snow line so snowfields stay fixed on approach.
    float line = ground.y+233.*m-121.16*(grain.b-.5)-181.*axis.z+195.*hollow+130.*chute
               - 345.*(1.-slope)-235.*crest+332.*cornice+115.*(slab.x-.5)+60.*(strata.x-.5);
    float lip = slope+.24*blocks+.22*cornice+.22*hollow-.12*ledge+.18*(slab.y-.5);
    snow = smoothstep(855.,952.,line+64.*blocks-56.*ledge)
         * smoothstep(.515,.725,lip+.26*(rough.b-.5)+.20*(slab.x-.5)-.10*fault);
    #ifdef TERRAIN_FIELDS
      snow = mix(snow,coverMap.r*smoothstep(.46,.71,lip+.16*(slab.x-.5)),.68*region);
    #endif
    // Carve dark rocky arêtes and steep buttresses boldly through the snowpack,
    // packing bright drifts deep into macro couloirs and strata benches.
    float drifts = .76*(.52-slab.x)+.52*blocks+.48*chute+.34*(1.-strata.x)-.54*crest-.44*cliff;
    snow = smoothstep(.20,.80,snow+2.15*snow*(1.-snow)*drifts);
    snow *= 1.-.84*cliff*smoothstep(.12,.62,crest+.55*slab.x);
    wetRock = dampSlope*chute*(1.-snow)*(1.-extent);
    float firn = smoothstep(930.,1530.,line);
    vec3 crust = mix(vec3(.60,.675,.74),vec3(.88,.92,.96),firn);
    crust *= .86+.18*rough.b+.12*cornice-.18*hollow-.12*(1.-slab.x);
    // Keep sculpted wind-carved sastrugi and macro couloir relief inside snowfields.
    vec2 cups = (rough.rg-.5)*.24-(grain.rg-.5)*(.24-.16*firn)+(grit.rg-.5)*.08;
    vec3 snowNormal = vec3(cups.x,0.,cups.y) + fracture*.30*(1.-.38*firn) + strataGrad*.22*(1.-.45*firn);
    fracture = mix(fracture,snowNormal,snow);
    stone = mix(stone,crust,snow)*(1.-.20*hollow)*(1.-.28*chute*(1.-snow));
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
      vec3 iceScale = vec3(715.,128.,169.);
      vec3 iceQ = vec3(flow.x,ground.y,flow.y)/iceScale + vec3(.026,.091,.058)*(rough.b-.5);
      vec3 iceDx = vec3(flowDx.x,yDx,flowDx.y)/iceScale;
      vec3 iceDy = vec3(flowDy.x,yDy,flowDy.y)/iceScale;
      vec2 split = slabField(joints,iceQ,iceDx,iceDy,planes,frost);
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
