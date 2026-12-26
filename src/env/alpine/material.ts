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

    // The rock itself, cut by its own beds and joints (strata.ts). Each cut is
    // a quarter of the last and goes once its blocks are too small to see.
    int country = rockAt(ground.xz);
    mat3 grid;
    vec3 block, habit;
    rockFrame(country,grid,block,habit);
    // Up close the slope is that of the ground worked out there.
    vec3 face = normalize(vec3(axis.x-closeAt.x*axis.y,axis.y,axis.z-closeAt.y*axis.y));
    vec3 inRock = drawn*grid, faceInRock = face*grid;
    inRock.z += 34.*landNoise(ground.xz/vec2(430.,390.))+7.*landNoise(ground.xz/vec2(137.,121.));
    float foot = .5*(length(drawnDx)+length(drawnDy));
    // No joint runs dead straight. Chips have come off along every edge.
    float chipped = 1.-smoothstep(.08,.26,foot);
    if(chipped>0.){
      vec2 chip = vec2(landNoise(inRock.xy*1.1+inRock.z*.6),landNoise(inRock.yx*1.3-inRock.z*.8))-.5
        +.35*(landNoise(inRock.xy*4.9+inRock.z*3.7)-.5);
      // The same few centimetres along the face, however it meets the joint.
      inRock += .17*chipped*vec3(chip,chip.x+chip.y)*sqrt(max(vec3(.02),1.-faceInRock*faceInRock));
    }
    vec3 lean = vec3(0.), great = vec3(0.), piece = vec3(0.);
    float cleft = 0., ledgeShelf = 0., bedSeam = 0., blockTone = 0., bedTone = 0., vein = 0., garden = 0.;
    vec3 blockSize = block*54.8;
    float broken = 1.;
    for(int k=0;k<4;k++){
      float seen = 1.-smoothstep(.09,.3,foot/min(blockSize.x,min(blockSize.y,blockSize.z)));
      if(seen<=0.) break;
      Cut cut = cutRock(inRock,faceInRock,blockSize,habit.x,habit.y,40*k,foot);
      // Some blocks stand whole and others are shattered through.
      seen *= broken;
      broken *= mix(.3,1.,smoothstep(.3,.62,cut.dice.z));
      float share = k==0 ? .55 : k==3 ? .6 : .9;
      lean += seen*share*cut.tilt;
      cleft = max(cleft,seen*cut.cleft*(k==3 ? .6 : 1.));
      ledgeShelf = max(ledgeShelf,seen*cut.shelf);
      bedSeam = max(bedSeam,seen*cut.shade);
      blockTone += seen*share*(cut.dice.x-.5);
      bedTone += seen*share*(cut.hard-.5);
      vein = max(vein,seen*smoothstep(.93,.95,cut.hard)*step(1.5,float(k)));
      if(k==0) great = cut.dice;
      if(k<2){ piece = cut.dice; garden = max(garden,seen*cut.shelf); }
      blockSize *= .25;
    }

    // A photograph of a cliff gives the grain. Each block shows another part of
    // it. Before its repeat could show, a larger print takes over, shifted
    // from one great block to the next, and that one runs out in its turn.
    vec3 rockPlanes = face*face;
    rockPlanes = trimWeights(rockPlanes*rockPlanes*rockPlanes,.05);
    vec4 midPbr = vec4(.233,.145,.084,.669);
    vec3 midGrad = vec3(0.);
    float larger = smoothstep(.045,.14,foot), grained = 1.-smoothstep(.45,1.5,foot);
    if(larger<1.){
      vec3 print;
      midPbr = mix(midPbr,cliffPhoto(drawn/9.3+7.*piece,drawnDx/9.3,drawnDy/9.3,rockPlanes,print),1.-larger);
      midGrad += .55*(1.-larger)*print;
    }
    if(larger*grained>0.){
      vec3 print;
      midPbr += larger*(mix(vec4(.233,.145,.084,.669),cliffPhoto(drawn.yzx/61.+5.*great,drawnDx.yzx/61.,drawnDy.yzx/61.,rockPlanes.yzx,print),grained)-vec4(.233,.145,.084,.669));
      midGrad += .55*larger*grained*print.zxy;
    }

    vec3 fineGrad = vec3(0.);
    vec2 finePbr = vec2(.67,.159);
    float nearRock = 1.-smoothstep(.018,.06,foot);
    if(nearRock>0.){
      vec3 fineScale = vec3(2.9);
      vec3 fineQ = drawn/fineScale+3.*piece.yzx;
      vec2 fp = triDetailPbr(fineQ,drawnDx/fineScale,drawnDy/fineScale,rockPlanes,fineGrad);
      finePbr = mix(finePbr,fp,nearRock);
      fineGrad *= .5*nearRock;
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
    float chute = smoothstep(.34,.66,seams+.28*blocks+.38*hollow+.34*(1.-macroPbr.a)+.20*(1.-midPbr.a));
    // Loose fans spread below the wall. Older, flatter shoulders hold
    // lichen on the tops of stable blocks, away from the active chutes.
    float apronSlope = slope+.055*(rough.b-.5);
    float fan = (1.-cliff)*(1.-smoothstep(.83,.965,apronSlope))*(.26+.74*chute)*(1.-cutbank);
    float bench = smoothstep(.82,.96,apronSlope)*(1.-dampSlope)*(1.-cutbank);
    float oxide = clamp(.14+.44*south+.58*(broad.b-.5)+.62*(midPbr.a-.55)+.36*blocks-.26*dampSlope,0.,1.);

    float wallRock = smoothstep(.08,.78,cliff+.35*cutbank+.35*(1.-slope));
    // Cracks weather out on bare walls. Gentler ground hides them in soil.
    float bare = .08+.92*wallRock;
    cleft *= bare*(1.-.6*cutbank);
    vec4 joint = vec4(0.,0.,1.-.45*cleft,clamp(.5+.8*blockTone+.35*bedTone,0.,1.));
    vec3 macroGrad = grid*lean;
    float quartz = vein*wallRock*(country==2 ? 1. : country==1 ? .5 : 0.);
    // Stones end where the rock starts, not in a blur.
    fan = smoothstep(.27,.60,fan+.12*(finePbr.x-.66)+.45*(midPbr.a-.669)+.18*(joint.a-.5));

    // The photographs give light and dark. The kind of rock gives the colour,
    // the same one its fallen pieces wear.
    float midRel = clamp(dot(midPbr.rgb,vec3(.3,.58,.12))/.164,.45,1.8);
    float fineRel = clamp(finePbr.y/.154,.38,1.9);
    float macroLum = clamp(dot(macroPbr.rgb,vec3(.3,.58,.12))/.096,.36,2.0);
    float photoRock = mix(midRel,midRel*fineRel,.52*nearRock)*mix(mix(.82,macroLum,.42),1.,.75*cliff);

    vec3 colour = vec3(.256,.236,.212)*rockTone(country)*mix(vec3(.93,.98,1.05),vec3(1.09,1.,.89),oxide);
    if(country==0) colour *= mix(vec3(.50,.54,.60),vec3(1.24,1.15,1.02),smoothstep(-.42,.42,bedTone));
    else if(country==2) colour *= mix(vec3(.66,.74,.78),vec3(1.26,1.22,1.12),smoothstep(-.4,.4,bedTone));
    else if(country==3) colour *= mix(vec3(1.),vec3(1.35,1.02,.9),smoothstep(.25,.6,bedTone));
    colour *= 1.+.5*blockTone;
    colour = mix(colour,vec3(.40,.385,.355),.75*quartz);
    // Water off each ledge leaves dark streaks down the face.
    float washed = cliff*(1.-smoothstep(.3,1.2,foot));
    if(washed>0.){
      float runs = landNoise(vec2(.83*(inRock.x+inRock.y),.055*inRock.z))+.5*landNoise(vec2(2.9*(inRock.x-inRock.y),.13*inRock.z));
      colour *= 1.-.42*washed*smoothstep(.78,1.12,runs);
    }
    vec3 stone = colour*photoRock;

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
    vec3 scree = vec3(.236,.213,.182)*(.74+.46*rough.b)*mix(1.,photoRock,.54)*mix(vec3(1.),rockTone(country),.8);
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
    stone *= 1.-.62*cleft*(1.-fan);
    float pocketAO = clamp(.64*cleft+.42*fault+.56*(.68-rockCav),0.,1.);

    // Dark undercut turf lip where forest floor meets a steep river cutbank.
    float turfLip = cutbank*smoothstep(.58,.86,slope)*smoothstep(.15,.7,land.z);
    stone *= 1.-.38*turfLip;

    fracture = midGrad*(.96+1.08*facets)
             + macroGrad*(.16+.84*wallRock)*(1.-fan)
             + fineGrad*(.66+.74*facets+.48*fan+.44*cutbank)
             + vec3(rough.r-.5,0.,rough.g-.5)*.32;

    float outcropFace = max(upland,scarp)*facets*(1.-fan);
    ledgeShelf *= outcropFace;
    bedSeam *= outcropFace;
    // Shade lies under each overhang. Rubble and, lower down, plants hold on
    // the ledges.
    stone *= 1.-.68*bedSeam;
    float growth = (1.-smoothstep(500.,1050.,h))*smoothstep(.45,.75,garden*outcropFace+.5*(rough.b-.5)+.3*(midPbr.a-.6));
    vec3 lodged = mix(scree*1.12,mix(vec3(.052,.066,.026),vec3(.128,.112,.042),rough.b),growth);
    stone = mix(stone,lodged,.9*smoothstep(.3,.55,ledgeShelf+.8*(midPbr.a-.669)));
    fracture += grid[2]*(.62*ledgeShelf-.3*bedSeam);
    pocketAO += (1.-pocketAO)*.7*bedSeam;

    // Prevailing westerlies scour exposed crests and load the lee lip.
    float lee = smoothstep(-.14,.47,axis.x+.23*axis.z);
    float cornice = crest*lee;
    // Collect snow consistently in rock crevices, joints, bedding seams and
    // horizontal ledges instead of pushing it onto raised stone crowns.
    float rockHollow = .62 - rockCav;
    float crevice = .2*cleft + .24*(.55 - joint.b) + .35*ledgeShelf + .22*bedSeam + .26*(.66 - finePbr.x);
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
    // At walking distance a second, closer scale shows individual chips.
    // Leave the snow and talus masks alone.
    float closeWall = facets*(1.-fan)*(1.-snow)*(1.-smoothstep(95.,280.,dist));
    closeWall *= 1.-smoothstep(.006,.02,foot);
    if(closeWall>0.){
      vec3 scale = vec3(.93);
      vec3 chips = drawn/scale+5.*piece;
      chips.y += .21*chips.x+.13*chips.z;
      vec3 dx = drawnDx/scale, dy = drawnDy/scale;
      dx.y += .21*dx.x+.13*dx.z;
      dy.y += .21*dy.x+.13*dy.z;
      vec3 chipGrad;
      vec2 detail = triDetailPbr(chips,dx,dy,rockPlanes,chipGrad);
      float fresh = smoothstep(.50,.83,detail.x+.48*(detail.y-.154));
      float split = 1.-smoothstep(.26,.63,detail.x);
      stone *= 1.+closeWall*clamp(.44*(detail.y/.154-1.)+.28*(fresh-.5)-.22*split,-.51,.73);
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
