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
  float strand(float d, float w, float f){
    return (1.-smoothstep(w-f,w+f,d))*min(1.,w/f);
  }
`

export const highCountry = /* glsl */ `
  float iceLight = 0.;
  vec3 planes = abs(axis);
  vec3 planes2 = planes*planes;
  planes = planes2*planes2*planes2;
  // Normalize before thresholding so steep 3-axis diagonal normals stay on the
  // unit simplex (max >= 1/3 > .06) and never collapse to zero weights.
  planes /= max(1e-4,dot(planes,vec3(1.)));
  planes = max(vec3(0.),planes-.06);
  planes /= max(1e-4,dot(planes,vec3(1.)));
  if(rock>0. && extent<1.){
    // Offset each projection with terrain-scale relief. A single
    // world-space coordinate keeps the three faces welded at ridges.
    vec3 q = ground + vec3(drift.x,43.*(broad.b-.5),drift.y);
    q.xz += vec2(.17,-.09)*q.y;
    vec3 gDx = vec3(pDx.x,yDx,pDx.y);
    vec3 gDy = vec3(pDy.x,yDy,pDy.y);
    vec3 qDx = vec3(pDx.x+.17*yDx,yDx,pDx.y-.09*yDx);
    vec3 qDy = vec3(pDy.x+.17*yDy,yDy,pDy.y-.09*yDy);

    // Three distance-adaptive photogrammetry octaves:
    //   1) 640 m planar macro crag/talus (Layer 1: aerial_rocks_04) keeps 10-20 km peaks sculpted (2 fetches).
    //   2) 220 m hex-tiled cliff bedrock (Layer 0: rock_face_03) eliminates tiling seams.
    //   3) 38 m fine fracture detail (Layer 0) sharpens close cliffs and river cutbanks (<1.5 km).
    vec2 macroUv = q.xz/640.;
    vec4 macroPbr = textureGrad(pbrAlbedo,vec3(macroUv,1.),qDx.xz/640.,qDy.xz/640.);
    vec4 macroN = textureGrad(pbrNormal,vec3(macroUv,1.),qDx.xz/640.,qDy.xz/640.);
    vec3 macroGrad = vec3(2.*macroN.r-1.,0.,1.-2.*macroN.g);

    vec3 midScale = vec3(220.,145.,220.);
    vec3 midGrad = vec3(0.);
    vec4 midPbr = triHexPbr(q/midScale,qDx/midScale,qDy/midScale,planes,0.,midGrad);

    vec3 fineGrad = vec3(0.);
    vec4 finePbr = vec4(.232,.145,.083,.67);
    float nearRock = 1.-smoothstep(650.,1500.,dist);
    if(nearRock>0.){
      vec3 fineScale = vec3(38.,26.,38.);
      vec4 fp = triDetailPbr(ground/fineScale+.03*(rough.b-.5),gDx/fineScale,gDy/fineScale,planes,0.,fineGrad);
      finePbr = mix(finePbr,fp,nearRock);
      fineGrad *= nearRock;
    }

    float rockCav = clamp(.46*midPbr.a + .36*macroPbr.a + .18*finePbr.a,0.,1.);
    float hollow = smoothstep(.02,.62,worldCurv);
    float crest = smoothstep(.04,.70,-worldCurv);
    float blocks = .55*(midPbr.a-.62)+.45*(macroPbr.a-.58)+.38*(rough.b-.5);
    float cliff = 1.-smoothstep(.56,.86,slope+.10*blocks);
    float fault = 1.-smoothstep(.18,.58,rockCav+.18*(rough.b-.5));
    float ledge = clamp(.42+.80*blocks+.45*(midPbr.a-.55),0.,1.);

    // Weathering follows aspect, elevation and water. Alluvial river cutbanks
    // expose stratified silt and cobble; high peaks expose dark fractured slate
    // and warm iron-oxide ribs modulated by real photogrammetry rock albedo.
    float cutbank = (1.-upland)*(1.-smoothstep(.66,.92,slope));
    float chute = smoothstep(.34,.66,seams+.28*blocks+.38*hollow+.34*(1.-macroPbr.a)+.20*(1.-midPbr.a));
    // Loose fans spread below the wall. Older, flatter shoulders hold
    // lichen on the tops of stable blocks, away from the active chutes.
    float apronSlope = slope+.055*(rough.b-.5);
    float fan = (1.-cliff)*(1.-smoothstep(.83,.965,apronSlope))*(.26+.74*chute)*(1.-cutbank);
    float bench = smoothstep(.82,.96,apronSlope)*(1.-dampSlope)*(1.-cutbank);
    float oxide = clamp(.14+.44*south+.58*(broad.b-.5)+.62*(midPbr.a-.55)+.36*blocks-.26*dampSlope,0.,1.);

    // Normalize photogrammetry rock layers relative to their linear means so
    // real rock fractures, mineral veins, and crevices modulate the Alaskan palette.
    vec3 midRel = clamp(midPbr.rgb/vec3(.232,.145,.083),vec3(.32),vec3(2.1));
    vec3 fineRel = clamp(finePbr.rgb/vec3(.232,.145,.083),vec3(.38),vec3(1.9));
    float macroLum = clamp(dot(macroPbr.rgb,vec3(.3,.58,.12))/.096,.36,2.0);
    vec3 photoRock = mix(midRel,midRel*fineRel,.52*nearRock) * mix(.82,macroLum,.42);

    vec3 darkSlate = vec3(.038,.045,.055);
    vec3 warmRock = vec3(.228,.176,.126);
    vec3 stone = mix(darkSlate,warmRock,oxide) * photoRock;

    // Subalpine slopes and talus shoulders blend in the real aerial mossy-rock photo.
    float subalpine = (1.-smoothstep(420.,880.,h))*(1.-cliff*.82)*(1.-cutbank);
    vec3 subRock = macroPbr.rgb * (.82+.36*south) * mix(vec3(.92,.96,.90),vec3(1.18,.88,.72),clamp(.45+.5*(broad.b-.5)-.45*dampSlope,0.,1.));
    stone = mix(stone,subRock,subalpine*.72);
    float alderDraw = subalpine*smoothstep(.28,.76,dampSlope+.42*hollow+.32*(1.-macroPbr.a));
    stone = mix(stone,vec3(.044,.062,.028)*(.72+.55*midPbr.a),alderDraw*.55);

    // River cutbanks and talus fans.
    vec3 bluffSoil = mix(vec3(.098,.078,.056),vec3(.225,.180,.126),clamp(.45+.75*(midPbr.a-.5)+.5*(finePbr.a-.5),0.,1.)) * fineRel;
    stone = mix(stone,bluffSoil*(.76+.42*finePbr.a),cutbank*.84);
    vec3 scree = vec3(.278,.251,.211)*(.74+.46*rough.b)*mix(vec3(1.),photoRock,.54);
    stone = mix(stone,scree,fan);
    stone = mix(stone,vec3(.194,.207,.152)*macroLum,bench*ledge*.82);

    // Cavity AO from both photogrammetry crevices and terrain concavities.
    float macroAO = mix(.66+.42*macroPbr.a,.44+.64*macroPbr.a,cliff);
    float creviceAO = clamp(macroAO*(.62+.46*midPbr.a)*(.74+.32*finePbr.a)*(1.-.28*fault*cliff)*(1.-.22*hollow),.24,1.22);
    // Shape the sampled bedding around the packed cavity midpoint. Keep
    // the floor under deep cracks and lift the sun-facing broken edges.
    float facets = 1.-smoothstep(.65,.94,slope);
    float bedding = smoothstep(.43,.78,rockCav+.24*(midPbr.a-.66));
    float reliefGain = mix(1.,.68+.52*bedding,facets);
    stone *= creviceAO*reliefGain*(1.-.14*dampSlope+.22*crest);

    // Dark undercut turf lip where forest floor meets a steep river cutbank.
    float turfLip = cutbank*smoothstep(.58,.86,slope)*smoothstep(.15,.7,land.z);
    stone *= 1.-.38*turfLip;

    float farBoost = 1.+.42*smoothstep(2500.,9500.,dist);
    fracture = midGrad*(.96+1.08*facets)
             + macroGrad*(.76+.68*cliff+.30*subalpine)*farBoost
             + fineGrad*(.66+.74*facets+.48*fan+.44*cutbank)
             + vec3(rough.r-.5,0.,rough.g-.5)*.32;

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    // The 2 m grain fades out with distance (233 * .52 = 121.16 in terrain.ts).
    // Remove its exact contribution from the snow line so snowfields stay fixed on approach.
    float line = ground.y+233.*m-121.16*(grain.b-.5)-181.*axis.z+205.*hollow+135.*chute
               - 355.*(1.-slope)-245.*crest+335.*cornice+125.*(midPbr.a-.55)+85.*(macroPbr.a-.55);
    float lip = slope+.22*blocks+.22*cornice+.24*hollow-.14*ledge+.20*(midPbr.a-.55);
    snow = smoothstep(855.,952.,line+64.*blocks-56.*ledge-snowlineShiftM)
         * smoothstep(.52,.73,lip+.24*(rough.b-.5)+.22*(midPbr.a-.55)-.12*fault);
    #ifdef TERRAIN_FIELDS
      // Keep blurry 40 m snow survey off steep sheer cliffs so rock ribs stay sharp.
      float surveySnow = coverMap.r*(1.-.72*cliff)*smoothstep(.46,.71,lip+.18*(midPbr.a-.55));
      snow = mix(snow,surveySnow,.64*region);
    #endif
    // Carve dark rocky arêtes and steep buttresses boldly through the snowpack,
    // packing crisp drifts into couloirs and rock ledges without fuzzy grey halos
    // or expanding snow texture fetches into previously bare pixels.
    float windward = crest*(1.-lee);
    float baseDrifts = .82*(.62-midPbr.a)+.62*(.60-macroPbr.a)+.48*chute-.62*crest-.54*cliff;
    float cliffShed = .88*cliff*smoothstep(.08,.56,crest+.58*midPbr.a);
    float baseSnow = smoothstep(.38,.62,snow+1.75*snow*(1.-snow)*baseDrifts)*(1.-cliffShed);
    float leeBias = .55*hollow+.65*cornice-.33*windward;
    snow = clamp(baseSnow+smoothstep(.02,.22,baseSnow)*(1.-baseSnow)*leeBias,0.,1.);
    float bareRib = smoothstep(.18,.77,windward+.36*(bedding-.5));
    snow *= min(1.,(1.-.91*bareRib)/max(1.-cliffShed,.001));
    stone *= 1.-.22*bareRib;
    float wetRock = dampSlope*chute;
    float firn = smoothstep(930.,1530.,line);
    float stoneRoughness = .92-.10*fan-.38*wetRock;
    surfaceRoughness = mix(surfaceRoughness,mix(stoneRoughness,.76+.08*firn,snow),rock);

    vec3 crust = mix(vec3(.62,.69,.76),vec3(.88,.92,.96),firn);
    vec3 snowGrad = vec3(0.);
    if(snow>.02){
      vec2 sUv = q.xz/260.;
      vec4 snowPbr = textureGrad(pbrAlbedo,vec3(sUv,4.),qDx.xz/260.,qDy.xz/260.);
      vec4 snowN = textureGrad(pbrNormal,vec3(sUv,4.),qDx.xz/260.,qDy.xz/260.);
      snowGrad = vec3(2.*snowN.r-1.,0.,1.-2.*snowN.g);
      float sLum = clamp(dot(snowPbr.rgb,vec3(.3,.58,.12))/.27,.45,1.45);
      // Near the snowline let wind-scoured scree flecks break up thin snow;
      // higher firn stays clean and bright with subtle sastrugi relief.
      float scoured = (1.-firn*.75)*smoothstep(.15,.85,1.-snowPbr.a);
      crust *= mix(.84+.24*sLum,.64+.46*sLum,1.-firn*.6);
      crust = mix(crust,stone*1.15,scoured*.32*(1.-snow*.55));
      crust *= .88+.14*rough.b+.09*cornice-.06*hollow;
      snowGrad *= 1.+.65*max(cornice,hollow);
    }
    vec2 cups = (rough.rg-.5)*.18-(grain.rg-.5)*(.20-.14*firn)+(grit.rg-.5)*.06;
    vec3 snowNormal = vec3(cups.x,0.,cups.y) + snowGrad*(.72-.28*firn) + fracture*.22*(1.-.45*firn);
    fracture = mix(fracture,snowNormal,snow);
    stone = mix(stone,crust,snow)*(1.-.18*hollow)*(1.-.24*chute*(1.-snow));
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
    // Approximate band footprint from the pre-branch world derivatives.
    float pixel = abs(sGrad.x)+abs(sGrad.y)+.001;
    float medial = max(strand(abs(s+305.*squeeze+wobble)+ragged,wide,pixel),
                       strand(abs(s-255.*squeeze+.7*wobble)+ragged,.8*wide,pixel));
    medial = max(medial,strand(abs(s-640.*squeeze-.5*wobble)+ragged,.6*wide,pixel)*smoothstep(-12600.,-11400.,p.y));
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
      crack = (1.-smoothstep(.34,.50+.14*fall,split.x+.22*(flutes.b-.5)))*fall;
      serac = (split.y-.5)*fall;
    }
    // Supraglacial streams run only on bare ice.
    float rill = abs(s-136.-51.*sin(p.y*.0041)-14.*sin(p.y*.016)-11.*(flutes.b-.5));
    float stream = strand(rill,1.3,pixel)*smoothstep(-14900.,-12500.,p.y)*(1.-neve)*(1.-apron)*(1.-debris);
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
    float iceRoughness = mix(.47-.16*blue-.09*stream,.82,neve);
    surfaceRoughness = mix(surfaceRoughness,mix(iceRoughness,.9,debris),extent);
    vec2 facets = ((flutes.rg-.5)*.14+(grain.rg-.5)*.22+(rough.rg-.5)*.16)*(1.-.45*neve);
    facets = mix(facets*(1.-stream),grain.rg-.5,debris);
    fracture = mix(fracture,vec3(facets.x,0.,facets.y)+frost*fall*.71*(1.-debris),extent);
    iceLight = extent*(1.-debris)*(1.-.7*neve)*(.12+.45*crack+.2*blue+.2*stream);
    snow = mix(snow,neve*(1.-debris),extent);
    rock = max(rock,extent);
  }
`
