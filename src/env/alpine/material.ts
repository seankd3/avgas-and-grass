// The projections on either cliff face have vertical V. Blend height
// gradients in world space before projecting onto the actual tangent plane.
export const slabs = /* glsl */ `
  vec2 slabField(vec3 q, vec3 dqx, vec3 dqy, vec3 w, out vec3 gradient){
    gradient = vec3(0.);
    vec2 val = vec2(0.);
    if(w.x>0.){
      vec4 side = textureGrad(patterns,vec3(q.zy,1.),dqx.zy,dqy.zy);
      gradient += w.x*vec3(0.,side.g-.5,side.r-.5);
      val += w.x*side.ba;
    }
    if(w.y>0.){
      vec4 top = textureGrad(patterns,vec3(q.xz,1.),dqx.xz,dqy.xz);
      gradient += w.y*vec3(top.r-.5,0.,top.g-.5);
      val += w.y*top.ba;
    }
    if(w.z>0.){
      vec4 front = textureGrad(patterns,vec3(q.xy,1.),dqx.xy,dqy.xy);
      gradient += w.z*vec3(front.r-.5,front.g-.5,0.);
      val += w.z*front.ba;
    }
    return val;
  }
  // A pattern laid on from above smears down a steep wall. How much of it to
  // take from the side instead, and how far that side faces east or west.
  vec2 wallShare(vec3 n){
    float flat2 = max(1e-4,dot(n.xz,n.xz));
    return vec2(1.-smoothstep(.36,.66,abs(n.y)),smoothstep(.34,.66,n.x*n.x/flat2));
  }
  // Coverage of a band of half width w at distance d. Bands narrower than
  // a pixel fade to their mean instead of breaking into crawling dashes.
  float strand(float d, float w, float f){
    return (1.-smoothstep(w-f,w+f,d))*min(1.,w/f);
  }
`

export const highCountry = /* glsl */ `
  float iceLight = 0.;
  float iceBlend = extent;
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
    vec3 gDx = vec3(pDx.x,yDx,pDx.y), gDy = vec3(pDy.x,yDy,pDy.y);
    vec3 qDx = vec3(pDx.x+.17*yDx,yDx,pDx.y-.09*yDx);
    vec3 qDy = vec3(pDy.x+.17*yDy,yDy,pDy.y-.09*yDy);

    // Keep the 640 m talus and 220 m stochastic bedrock projections fixed.
    // Their cavity channels also drive snow cover and the treeline.
    vec2 macroUv = q.xz/640.;
    vec4 macroPbr = vec4(0.);
    if(sheer.x<1.) macroPbr = textureGrad(pbrAlbedo,vec3(macroUv,1.),qDx.xz/640.,qDy.xz/640.);
    if(sheer.x>0.){
      vec4 face = vec4(0.);
      if(sheer.y>0.) face += sheer.y*textureGrad(pbrAlbedo,vec3(ground.zy/640.,1.),gDx.zy/640.,gDy.zy/640.);
      if(sheer.y<1.) face += (1.-sheer.y)*textureGrad(pbrAlbedo,vec3(ground.xy/640.,1.),gDx.xy/640.,gDy.xy/640.);
      macroPbr = mix(macroPbr,face,sheer.x);
    }

    vec3 rockPlanes = trimWeights(planes,.05);
    vec3 midScale = vec3(93.,70.,93.);
    vec3 midGrad = vec3(0.);
    vec4 midPbr = triHexPbr(q/midScale,qDx/midScale,qDy/midScale,rockPlanes,0.,midGrad);

    vec3 fineGrad = vec3(0.);
    vec2 finePbr = vec2(.67,.159);
    float nearRock = 1.-smoothstep(650.,1500.,dist);
    if(nearRock>0.){
      // Keep this cavity projection fixed. It drives fault, bedding
      // and the post-attenuation snow fetch threshold below.
      vec3 fineScale = vec3(19.,14.,19.);
      vec3 fineQ = ground/fineScale+.03*(rough.b-.5);
      vec2 fp = triDetailPbr(fineQ,gDx/fineScale,gDy/fineScale,rockPlanes,fineGrad);
      finePbr = mix(finePbr,fp,nearRock);
      fineGrad *= nearRock;
    }

    float rockCav = clamp(.46*midPbr.a + .36*macroPbr.a + .18*finePbr.x,0.,1.);
    float hollow = smoothstep(.02,.62,worldCurv);
    float crest = smoothstep(.04,.70,-worldCurv);
    float blocks = .55*(midPbr.a-.62)+.45*(macroPbr.a-.58)+.38*(rough.b-.5);
    float cliff = 1.-smoothstep(.56,.86,slope+.10*blocks);
    float fault = 1.-smoothstep(.18,.58,rockCav+.18*(rough.b-.5));
    float ledge = clamp(.42+.80*blocks+.45*(midPbr.a-.55),0.,1.);

    // Weathering follows aspect, elevation and water. Alluvial river cutbanks
    // expose stratified silt and cobble; high peaks expose dark fractured slate
    // and warm iron-oxide ribs modulated by real photogrammetry rock albedo.
    // The sea has long washed the silt from its own cliffs.
    float cutbank = (1.-upland)*(1.-smoothstep(.66,.92,slope))*smoothstep(50.,170.,land.x);
    #ifdef TERRAIN_FIELDS
      // A bank of silt is small. Where the whole side of a valley is steep, it is rock.
      if(cutbank>0.) cutbank *= 1.-smoothstep(.17,.34,length(textureLod(worldRelief,reliefUV,4.).rg*2.-1.));
    #endif
    float chute = smoothstep(.34,.66,seams+.28*blocks+.38*hollow+.34*(1.-macroPbr.a)+.20*(1.-midPbr.a));
    // Loose fans spread below the wall. Older, flatter shoulders hold
    // lichen on the tops of stable blocks, away from the active chutes.
    float apronSlope = slope+.055*(rough.b-.5);
    float fan = (1.-cliff)*(1.-smoothstep(.83,.965,apronSlope))*(.26+.74*chute)*(1.-cutbank);
    float bench = smoothstep(.82,.96,apronSlope)*(1.-dampSlope)*(1.-cutbank);
    float oxide = clamp(.14+.44*south+.58*(broad.b-.5)+.62*(midPbr.a-.55)+.36*blocks-.26*dampSlope,0.,1.);

    // Spend the former 640 m normal tap on the dipping bedding plane.
    // The macro albedo still supplies the original snow placement cavity.
    // Use the same strike and dip to reconstruct its gradient in world space.
    // Broad drainage bends the beds, while smaller fractures stay welded to
    // the rock at every LOD. RG are signed gradients, BA are cavity and mineral.
    vec3 strike = vec3(.81,.09,-.586)/487.;
    vec3 dip = vec3(.21,1.,.13)/184.;
    vec2 beds = vec2(dot(strike,ground),dot(dip,ground))
              + vec2(.41,-.31)*(broad.b-.5)+vec2(.023,.042)*(rough.b-.5);
    float wallRock = smoothstep(.08,.78,cliff+.35*cutbank+.35*(1.-slope));
    // The broad fold stays continuous across the range. Within it, cleave
    // the wall into roughly 14 x 6 m blocks (12 cells per repeat). Scale
    // the footprint with the cells so distant joints filter away.
    vec2 jointsPerBed = vec2(2.9,2.55);
    vec4 joint = textureGrad(patterns,vec3(beds*jointsPerBed,1.),
                             vec2(dot(strike,gDx),dot(dip,gDx))*jointsPerBed,
                             vec2(dot(strike,gDy),dot(dip,gDy))*jointsPerBed);
    vec3 macroGrad = strike*(487.*(joint.r-.5))+dip*(184.*(joint.g-.5));
    float cleft = (1.-smoothstep(.43,.85,joint.b+.19*(midPbr.a-.66)))*wallRock;
    float quartz = smoothstep(.47,.84,joint.a+.32*blocks)*wallRock;
    fan = smoothstep(.09,.81,fan+.12*(finePbr.x-.66)+.11*(joint.a-.5));

    // Normalize photogrammetry rock layers relative to their linear means so
    // real rock fractures, mineral veins, and crevices modulate the Alaskan palette.
    vec3 midRel = clamp(midPbr.rgb/vec3(.232,.145,.083),vec3(.32),vec3(2.1));
    float fineRel = clamp(finePbr.y/.159,.38,1.9);
    float macroLum = clamp(dot(macroPbr.rgb,vec3(.3,.58,.12))/.096,.36,2.0);
    vec3 photoRock = mix(midRel,midRel*fineRel,.52*nearRock) * mix(.82,macroLum,.42);

    vec3 darkSlate = vec3(.083,.089,.098);
    vec3 warmRock = vec3(.262,.216,.166);
    vec3 granite = mix(darkSlate,warmRock,oxide);
    granite = mix(granite,vec3(.372,.354,.320),.73*quartz);
    vec3 stone = granite * photoRock;

    // Subalpine slopes and talus shoulders blend in the real aerial mossy-rock photo.
    // Keep planar macroPbr off steep rock faces so triplanar midPbr and joints stay crisp.
    float subalpine = (1.-smoothstep(420.,880.,h))*(1.-cliff*.82)*(1.-cutbank);
    vec3 subRock = macroPbr.rgb * (.82+.36*south) * mix(vec3(.92,.96,.90),vec3(1.18,.88,.72),clamp(.45+.5*(broad.b-.5)-.45*dampSlope,0.,1.));
    stone = mix(stone,subRock,subalpine*.68*smoothstep(.74,.92,slope));
    float alderDraw = subalpine*smoothstep(.28,.76,dampSlope+.42*hollow+.32*(1.-macroPbr.a));
    stone = mix(stone,vec3(.044,.062,.028)*(.72+.55*midPbr.a),alderDraw*.55);

    // Vertical walls shed the loose silt even below the treeline.
    // Leave it caught in slots between projecting beds.
    float scarp = (1.-smoothstep(.37,.73,slope+.10*blocks))*(1.-.62*cleft);
    vec3 bluffSoil = mix(vec3(.098,.078,.056),vec3(.225,.180,.126),clamp(.45+.75*(midPbr.a-.5)+.5*(finePbr.x-.5),0.,1.)) * fineRel;
    stone = mix(stone,bluffSoil*(.76+.42*finePbr.x),cutbank*(.84-.70*scarp));
    vec3 scree = vec3(.278,.251,.211)*(.74+.46*rough.b)*mix(vec3(1.),photoRock,.54);
    stone = mix(stone,scree,fan);
    stone = mix(stone,vec3(.194,.207,.152)*macroLum,bench*ledge*.82);

    // Cavity AO from both photogrammetry crevices and terrain concavities.
    float macroAO = mix(.66+.42*macroPbr.a,.44+.64*macroPbr.a,cliff);
    float creviceAO = clamp(macroAO*(.62+.46*midPbr.a)*(.74+.32*finePbr.x)*(1.-.28*fault*cliff)*(1.-.22*hollow),.24,1.22);
    // Shape the sampled bedding around the packed cavity midpoint. Keep
    // the floor under deep cracks and lift the sun-facing broken edges.
    float facets = 1.-smoothstep(.65,.94,slope);
    float bedding = smoothstep(.43,.78,rockCav+.24*(midPbr.a-.66));
    float reliefGain = mix(1.,.68+.52*bedding,facets);
    stone *= creviceAO*reliefGain*(1.-.14*dampSlope+.22*crest);
    stone *= 1.+wallRock*(.44*(joint.a-.5)-.42*cleft);
    float pocketAO = clamp(.64*cleft+.42*fault+.56*(.68-rockCav),0.,1.);

    // Dark undercut turf lip where forest floor meets a steep river cutbank.
    float turfLip = cutbank*smoothstep(.58,.86,slope)*smoothstep(.15,.7,land.z);
    stone *= 1.-.38*turfLip;

    fracture = midGrad*(.96+1.08*facets)
             + macroGrad*(.14+wallRock*(.46+.56*cleft))*(1.-fan)
             + fineGrad*(.66+.74*facets+.48*fan+.44*cutbank)
             + vec3(rough.r-.5,0.,rough.g-.5)*.32;

    // A hard bed stands proud above softer slate. Follow the dipping joint
    // field across faces, breaking the lip where the rock has already split.
    // Lower ledges catch pale weathering, with a recessed seam just above.
    float outcropFace = max(upland,scarp)*facets*(1.-fan);
    float ledgeShelf = 0., bedSeam = 0.;
    if(outcropFace>0.){
      float fold = .16*sin(6.2832*(1.37*beds.y+.48*beds.x));
      // Slip along the fractures offsets neighbouring shelves. The packed
      // mineral channel is constant on each slab beneath the broader folds.
      float phase = 11.3*beds.y+fold+.33*(joint.a-.5)+.13*(midPbr.a-.66);
      float footprint = 11.3*(abs(dot(dip,gDx))+abs(dot(dip,gDy)));
      float soften = .014+.6*footprint;
      float intact = smoothstep(.22,.71,joint.a+.34*blocks)*(1.-.76*cleft);
      float width = .031+.046*intact;
      float reveal = outcropFace*(1.-smoothstep(.09,.36,footprint));
      float seam = strand(abs(fract(phase)-.5),width,soften)*reveal;
      float shelf = strand(abs(fract(phase+.13)-.5),.071,soften)*reveal*intact;
      stone *= 1.-.30*seam;
      stone += vec3(.062,.056,.046)*shelf*creviceAO;
      fracture += (dip*184.)*(.44*shelf-.26*seam);
      pocketAO += (1.-pocketAO)*.56*seam;
      ledgeShelf = shelf;
      bedSeam = seam;
    }

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    // Collect snow consistently in rock crevices, joints, bedding seams and
    // horizontal ledges instead of pushing it onto raised stone crowns.
    float rockHollow = .62 - rockCav;
    float crevice = .42*cleft + .24*(.55 - joint.b) + .35*ledgeShelf + .22*bedSeam + .26*(.66 - finePbr.x);
    // The 2 m grain fades out with distance (233 * .52 = 121.16 in terrain.ts).
    // Remove its exact contribution from the snow line so snowfields stay fixed on approach.
    float line = ground.y+233.*m-121.16*(grain.b-.5)-181.*axis.z+205.*hollow+135.*chute
               - 355.*(1.-slope)-245.*crest+335.*cornice+145.*rockHollow+95.*crevice;
    float lip = slope+.24*rockHollow+.22*cornice+.24*hollow+.18*crevice;
    snow = smoothstep(855.,952.,line+72.*rockHollow+55.*crevice-snowlineShiftM)
         * smoothstep(.52,.73,lip+.24*(rough.b-.5)+.18*fault);
    #ifdef TERRAIN_FIELDS
      // Keep blurry 40 m snow survey off steep sheer cliffs so rock ribs stay sharp.
      float surveySnow = coverMap.r*(1.-.72*cliff)*smoothstep(.46,.71,lip+.18*rockHollow+.16*crevice);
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
    float stoneRoughness = .94-.52*wetRock*(1.-fan);
    // On exposed faces the 38 m projection loses individual chips at
    // walking distance. Follow dipping beds at a second scale, with a
    // slight slip at the joints. Leave the snow and talus masks alone.
    float closeWall = facets*(1.-fan)*(1.-snow)*(1.-smoothstep(95.,280.,dist));
    if(closeWall>0.){
      vec3 scale = vec3(5.3,4.1,5.3);
      vec3 chips = ground/scale+.19*(joint.a-.5);
      chips.y += .21*chips.x+.13*chips.z;
      vec3 dx = gDx/scale, dy = gDy/scale;
      dx.y += .21*dx.x+.13*dx.z;
      dy.y += .21*dy.x+.13*dy.z;
      vec3 chipGrad;
      vec2 detail = triDetailPbr(chips,dx,dy,rockPlanes,chipGrad);
      float fresh = smoothstep(.50,.83,detail.x+.48*(detail.y-.159));
      float split = 1.-smoothstep(.26,.63,detail.x);
      stone *= 1.+closeWall*clamp(.44*(detail.y/.159-1.)+.28*(fresh-.5)-.22*split,-.51,.73);
      stone += vec3(.024,.023,.020)*closeWall*fresh*(.28+.72*quartz);
      fracture += chipGrad*closeWall*(.87+.58*split);
      pocketAO += (1.-pocketAO)*closeWall*.48*split;
      stoneRoughness -= .16*closeWall*fresh;
    }
    float crustRoughness = .72+.10*firn;

    vec3 crust = mix(vec3(.62,.69,.76),vec3(.88,.92,.96),firn);
    vec3 snowGrad = vec3(0.);
    if(snow>.02){
      // Broad firn colour over narrow wind-parallel sastrugi. Use only the
      // existing two fetches, after attenuation on crests and bare ribs.
      vec4 snowPbr = textureGrad(pbrAlbedo,vec3(q.xz/260.,4.),qDx.xz/260.,qDy.xz/260.);
      mat2 wind = mat2(.96,-.28,.28,.96);
      vec2 pitch = vec2(93.,19.);
      vec2 scour = (wind*q.xz+vec2(8.,3.)*(rough.b-.5))/pitch;
      vec4 snowN = textureGrad(pbrNormal,vec3(scour,4.),(wind*qDx.xz)/pitch,(wind*qDy.xz)/pitch);
      vec2 ripple = (vec2(snowN.r-.5,.5-snowN.g)*vec2(1.8,5.4))*wind;
      snowGrad = vec3(ripple.x,0.,ripple.y);
      crustRoughness -= .10*smoothstep(.63,.84,snowN.b)*(1.-.6*firn);
      crust *= 1.+.38*(snowN.b-.65);
      float sLum = clamp(dot(snowPbr.rgb,vec3(.3,.58,.12))/.27,.45,1.45);
      // Near the snowline let wind-scoured scree flecks break up thin snow;
      // higher firn stays clean and bright with subtle sastrugi relief.
      float scoured = (1.-firn*.75)*smoothstep(.15,.85,1.-snowPbr.a);
      crust *= mix(.84+.24*sLum,.64+.46*sLum,1.-firn*.6);
      crust = mix(crust,stone*1.15,scoured*.32*(1.-snow*.55));
      crust *= .88+.14*rough.b+.09*cornice-.06*hollow;
      snowGrad *= 1.+.65*max(cornice,hollow);
    }
    surfaceRoughness = mix(surfaceRoughness,mix(stoneRoughness,crustRoughness,snow),rock);
    cavity = pocketAO*rock*(1.-snow);
    vec2 cups = (rough.rg-.5)*.18-(grain.rg-.5)*(.20-.14*firn)+(grit.rg-.5)*.06;
    vec3 snowNormal = vec3(cups.x,0.,cups.y) + snowGrad*(.72-.28*firn) + fracture*.22*(1.-.45*firn);
    fracture = mix(fracture,snowNormal,snow);
    stone = mix(stone,crust,snow)*(1.-.18*hollow)*(1.-.24*chute*(1.-snow));
    soil = mix(soil,stone,rock);
    snow *= rock;
    // Thin marginal ice lodges in the joints but breaks away from the
    // projecting faces. Only pull back ice where rock has already shaded.
    // Leave the survey extent and its sampling thresholds unchanged.
    if(extent>0.){
      float rib = rock*wallRock*smoothstep(.42,.94,joint.b+.39*blocks-.24*fault);
      iceBlend -= 2.6*extent*(1.-extent)*min(extent,.38)*rib;
    }
  }
  if(extent>0.){
    // Follow the valley bend in land.ts. Bow the transverse bands
    // upstream at the margins where the ice drags against the wall.
    float bend = (p.y+13200.)/1950.;
    float crossFlow = p.x-8700.-380.*sin(bend);
    float s = crossFlow+62.*(broad.b-.5)+9.*(rough.b-.5);
    // Only the main glacier bows around this axis. Carry the original
    // parabola to the edge of the tongue, then mirror its curvature
    // until the offset is constant. An unbounded parabola stretches
    // ice in the western cirques into long parallel stripes.
    const float marginM = 1350.;
    float inner = min(abs(s),marginM);
    float wing = clamp(abs(s)-marginM,0.,marginM);
    float bow = .00034*(inner*inner+wing*(2.*marginM-wing));
    float tangent = .00068*sign(s)*(inner-wing);
    vec2 flow = vec2(s,p.y+bow);
    float dsdy = -380.*cos(bend)/1950.;
    vec2 sGrad = vec2(pDx.x+dsdy*pDx.y,pDy.x+dsdy*pDy.y);
    vec2 flowDx = vec2(sGrad.x,pDx.y+tangent*sGrad.x);
    vec2 flowDy = vec2(sGrad.y,pDy.y+tangent*sGrad.y);
    vec4 flutes = textureGrad(field,flow/vec2(128.,885.),flowDx/vec2(128.,885.),flowDy/vec2(128.,885.));
    // Only the main tongue has a known flow frame. Its moraines and bands
    // end at its walls; any other ice keeps the zones and crevasses.
    float trunk = (1.-smoothstep(1000.,marginM,abs(crossFlow)))*(1.-smoothstep(-7700.,-7300.,p.y));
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
    // Give steep glacier domes 3D triplanar fracture relief without stretching
    // planar XZ flutes diagonally down walls.
    float flatIce = smoothstep(.58,.88,slope);
    float steepIce = (1.-smoothstep(.74,.95,slope))*(1.-apron)*(1.-debris);
    float iceRelief = max(fall,steepIce);
    vec3 frost = vec3(0.);
    vec2 split = vec2(.5);
    float crack = 0., serac = 0., rim = 0.;
    if(iceRelief>0.){
      // Keep the transverse splits broad compared to the upright seracs.
      // One world scale avoids sliding seams between projections.
      vec3 iceScale = vec3(172.,85.,106.);
      vec3 iceQ = vec3(flow.x,ground.y,flow.y)/iceScale + vec3(.026,.091,.058)*(rough.b-.5);
      vec3 iceDx = vec3(flowDx.x,yDx,flowDx.y)/iceScale;
      vec3 iceDy = vec3(flowDy.x,yDy,flowDy.y)/iceScale;
      split = slabField(iceQ,iceDx,iceDy,planes,frost);
      // Steep blue slot, chalky broken lip and asymmetric facets share one
      // filtered height sample. Soften subpixel edges on oblique approaches.
      // Melt undercuts one lip more than the other. Reuse the fine
      // terrain grain so clean polygon boundaries break into chipped
      // teeth, then filter back to the broad blue slot in flight.
      float chipping = (grain.b-.5)*(.68+.64*flutes.a);
      float opening = split.x+.18*(flutes.b-.5)*flatIce+.39*chipping;
      // Across-flow width misses a long footprint when looking straight
      // up the valley. Measure both pixel axes in 12-cell slab space.
      float span = 12.*max(length(iceDx),length(iceDy));
      float unresolved = smoothstep(.09,.58,span);
      float soft = .065+.14*unresolved;
      float edgeIce = .53+.09*fall;
      float splitWeight = fall*(1.-unresolved);
      crack = (1.-smoothstep(edgeIce-soft,edgeIce+soft,opening))*splitWeight;
      float scarp = smoothstep(.22,.76,.5+.91*frost.y+.46*frost.z+.66*chipping);
      rim = (1.-smoothstep(.015,.10+soft,abs(opening-edgeIce-.11)))*splitWeight*scarp;
      serac = (split.y-.5)*fall;
      // Pull the gradient back through the curved flow projection.
      frost *= vec3(.59,1.,1.);
      frost.x += tangent*frost.z;
      frost.z += dsdy*frost.x;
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
    float blue = smoothstep(.3,.85,flutes.b*flatIce+.38*(1.-flatIce)*(1.-split.x)+.42*steep+.25*fall+.28*(rough.b-.5));
    vec3 ice = mix(vec3(.44,.495,.53),vec3(.29,.395,.45),blue);
    ice = mix(ice,vec3(.33,.335,.33),.6*smoothstep(.3,1.,below)*(1.-.5*blue));
    ice *= (.94+.2*(rough.b-.5)+.35*serac)*(1.-.14*bands);
    vec3 firn = mix(vec3(.6,.665,.72),vec3(.8,.85,.895),smoothstep(ela+40.,ela+420.,ground.y));
    firn *= .95+.12*(rough.b-.5)+.06*(flutes.b-.5)*flatIce;
    ice = mix(ice,firn,neve);
    // Triplanar fracture and weathered firn facets on steep glacier walls.
    float iceCleft = (1.-smoothstep(.36,.78,split.x+.15*(rough.b-.5)))*steepIce;
    ice = mix(ice,mix(vec3(.22,.32,.40),vec3(.58,.65,.70),smoothstep(.25,.75,split.y)),.38*steepIce*(1.-.42*neve));
    ice *= 1.-.30*iceCleft*(1.-.35*neve);
    // Rotting ice scatters light around a fresh break. Keep clear
    // meltwater and the protected landing surface free of this crust.
    float crust = fall*(1.-crack)*smoothstep(.39,.77,grain.b+.38*serac+.21*(flutes.b-.5)*flatIce);
    ice = mix(ice,vec3(.64,.77,.81),.29*crust);
    ice = mix(ice,vec3(.72,.86,.92),.62*rim);
    ice = mix(ice,mix(vec3(.073,.32,.45),vec3(.012,.071,.128),crack),crack*(1.-.28*neve));
    ice = mix(ice,vec3(.02,.085,.105),stream);
    float rubble = clamp(.5+1.8*(flutes.b-.5)*flatIce+1.4*(grain.b-.5)+.65*(grit.b-.5),0.,1.);
    vec3 moraine = mix(vec3(.053,.06,.066),stones*1.14,rubble);
    ice = mix(ice,moraine,debris*(1.-.85*neve));
    cavity = mix(cavity,max(.69*crack,.44*iceCleft)+.51*debris*(1.-rubble),iceBlend);
    soil = mix(soil,ice,iceBlend);
    // Weathered ablation crust stays matte-to-satin; keep low specular
    // roughness only on meltwater streams and fresh blue crevasse walls.
    float freshBlue = clamp(.55*crack+.25*blue*fall,0.,1.);
    float iceRoughness = mix(.70-.22*freshBlue-.34*stream+.12*crust*(1.-stream),.86,neve);
    surfaceRoughness = mix(surfaceRoughness,mix(iceRoughness,.9,debris),iceBlend);
    vec2 facets = ((flutes.rg-.5)*(.18*flatIce)+(grain.rg-.5)*.34+(rough.rg-.5)*.24)*(1.-.38*neve);
    facets = mix(facets*(1.-stream),(flutes.rg-.5)*(.86*flatIce)+(grain.rg-.5)*1.2+(grit.rg-.5),debris);
    fracture = mix(fracture,vec3(facets.x,0.,facets.y)+frost*(1.24*fall+.64*rim+1.08*steepIce*(1.-.42*neve)),iceBlend);
    iceLight = iceBlend*(1.-debris)*(1.-.75*neve)*(.06+.48*crack+.16*blue*fall+.24*stream);
    snow = mix(snow,neve*(1.-debris),iceBlend);
    rock = max(rock,extent);
  }
`
