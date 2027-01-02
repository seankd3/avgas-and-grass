import { iceGround, iceLib } from './ice'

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
  ${iceLib}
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
  // Rock that lies wholly under ice is never seen, and it is the dearest thing here.
  float iceFray = extent+.36*(seams-.5)+.42*(rough.b-.5)+.5*(grain.b-.5)+.26*(grit.b-.5);
  float iceOver = mix(extent,smoothstep(.40,.60,iceFray-.05),1.-smoothstep(2000.,7000.,dist));
  if(rock>0. && iceOver<.985){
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
    // Soil and frost hide the joints of level ground, and working them out is dear.
    float jointed = 1.-smoothstep(.86,.94,slope);
    if(jointed>0.) inRock += wander(inRock);
    float foot = .5*(length(drawnDx)+length(drawnDy));
    // No joint runs dead straight. Chips have come off along every edge.
    float chipped = jointed>0. ? 1.-smoothstep(.08,.26,foot) : 0.;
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
    for(int k=0;k<4 && jointed>0.;k++){
      float seen = jointed-jointed*smoothstep(.09,.3,foot/min(blockSize.x,min(blockSize.y,blockSize.z)));
      if(seen<=0.) break;
      Cut cut = cutRock(inRock,faceInRock,blockSize,habit.x,habit.y,40*k,foot);
      // Great joints open only here and there on a mountain. Close to, the
      // smaller ones show everywhere.
      float close = k==1 ? 1.-smoothstep(.15,.5,foot) : 0.;
      if(k<2 && close<1.) seen *= max(smoothstep(.45,.8,landNoise((inRock.xy+.8*inRock.z)/(k==0 ? 190. : 67.))),close);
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

    // Joints show where the rock stands bare and steep. Laid over a gentle slope,
    // their straight edges would cut snow and stones into squares.
    if(slope>.80+.07*(rough.b-.5)+.04*(grain.b-.5)){
      piece = great = vec3(0.);
      blockTone = bedTone = 0.;
    }
    // Blocks a few pixels wide would lie on a mountain like the pieces of a puzzle.
    blockTone *= 1.-.8*smoothstep(.05,.30,foot);
    // A photograph of a cliff gives the grain. Each block shows another part of
    // it. Before its repeat could show, a larger print takes over, shifted
    // from one great block to the next, and that one runs out in its turn.
    // On the flanks of ribs the mesh turns far from the smooth slope that lights it, and a print laid by that
    // slope would run down them in streaks. There, some 30 degrees off and more, it is
    // laid by the way the rock is really drawn. Nothing else may ask that: colour or snow judged so comes out in triangles.
    vec3 drawnFace = cross(drawnDx,drawnDy);
    drawnFace /= max(1e-12,length(drawnFace));
    vec3 rockPlanes = mix(face*face,drawnFace*drawnFace,smoothstep(.13,.36,1.-abs(dot(face,drawnFace))));
    rockPlanes = trimWeights(rockPlanes*rockPlanes*rockPlanes,.05);
    vec4 midPbr = vec4(.233,.145,.084,.669);
    vec3 midGrad = vec3(0.);
    float larger = smoothstep(.045,.14,foot), grained = 1.-smoothstep(4.,11.,foot);
    // From a low airplane the great print is only a smear, so a middling one stands between.
    // Past a kilometre one of cliffs and chutes takes over, or a mountain would look like clay.
    float greatest = smoothstep(.16,.42,foot), widest = smoothstep(.5,1.4,foot);
    if(larger<1.){
      vec3 print;
      midPbr = mix(midPbr,cliffPhoto(drawnHere/10.+7.*piece,drawnDx/10.,drawnDy/10.,rockPlanes,print),1.-larger);
      midGrad += .55*(1.-larger)*print;
    }
    if(larger*grained>0.){
      vec4 scan = vec4(0.);
      vec3 lean3 = vec3(0.), print;
      // Shift the prints by a slow drift, so that their repeats do not line up. Anything quicker
      // would shear them into brush strokes.
      vec3 strayed = drawn+45.*vec3(landNoise(ground.xz/310.),landNoise(ground.zx/270.+7.),landNoise(ground.xz/340.-13.));
      if(greatest<1.){
        scan += (1.-greatest)*cliffPhoto(strayed.zxy/25.,drawnDx.zxy/25.,drawnDy.zxy/25.,rockPlanes.zxy,print);
        lean3 += (1.-greatest)*print.yzx;
      }
      if(greatest>0. && widest<1.){
        scan += greatest*(1.-widest)*cliffPhoto(strayed.yzx/61.,drawnDx.yzx/61.,drawnDy.yzx/61.,rockPlanes.yzx,print);
        lean3 += greatest*(1.-widest)*print.zxy;
      }
      if(widest>0.){
        scan += widest*cliffPhoto(.00535*strayed,.00535*drawnDx,.00535*drawnDy,rockPlanes,print);
        lean3 += widest*1.35*print;
      }
      midPbr += larger*(mix(vec4(.233,.145,.084,.669),scan,grained)-vec4(.233,.145,.084,.669));
      midGrad += .80*larger*grained*lean3;
    }

    vec3 fineGrad = vec3(0.);
    vec2 finePbr = vec2(.67,.159);
    float nearRock = 1.-smoothstep(.018,.06,foot);
    if(nearRock>0.){
      vec3 fineScale = vec3(2.5);
      vec3 fineQ = drawnHere/fineScale+3.*piece.yzx;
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
    #ifdef TERRAIN_FIELDS
      // A bank of silt is small. Where the whole side of a valley is steep, it is rock.
      if(cutbank>0.) cutbank *= 1.-smoothstep(.17,.34,length(textureLod(worldRelief,reliefUV,4.).rg*2.-1.));
    #endif
    float chute = smoothstep(.34,.66,seams+.28*blocks+.38*hollow+.34*(1.-macroPbr.a)+.20*(1.-midPbr.a));
    // Loose fans spread below the wall. Older, flatter shoulders hold
    // lichen on the tops of stable blocks, away from the active chutes.
    float apronSlope = slope+.055*(rough.b-.5);
    float fan = (1.-cliff)*(1.-smoothstep(.83,.965,apronSlope))*(.26+.74*chute)*(1.-cutbank);
    fan = max(fan,.62*rubble);
    float bench = smoothstep(.82,.96,apronSlope)*(1.-dampSlope)*(1.-cutbank)*(1.-.7*rubble);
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
    float photoRock = mix(midRel,midRel*fineRel,.78*nearRock)*mix(mix(.82,macroLum,.42),1.,.75*cliff);

    vec3 colour = vec3(.256,.236,.212)*rockTone(country)*mix(vec3(.93,.98,1.05),vec3(1.09,1.,.89),oxide);
    if(country==0) colour *= mix(vec3(.50,.54,.60),vec3(1.24,1.15,1.02),smoothstep(-.42,.42,bedTone));
    else if(country==2) colour *= mix(vec3(.66,.74,.78),vec3(1.26,1.22,1.12),smoothstep(-.4,.4,bedTone));
    else if(country==3) colour *= mix(vec3(1.),vec3(1.35,1.02,.9),smoothstep(.25,.6,bedTone));
    colour *= 1.+.32*blockTone;
    // Where a block has come away the rock is clean and pale. The rest has stood for ages: black
    // crust where water seeps, grey-green lichen in the lee, and a rare splash of orange.
    float broke = smoothstep(.80,.88,piece.z)*wallRock*(1.-smoothstep(1.2,3.,foot));
    float crusted = (1.-broke)*(1.-.75*fan)*(1.-smoothstep(1500.,2600.,h));
    float spots = .55*rough.b+.45*grain.b+.55*(midPbr.a-.669);
    float grown = crusted*smoothstep(.50,.62,spots+.10*dampSlope-.08*south);
    float black = (1.-broke)*smoothstep(.54,.68,.6*(1.-rough.b)+.4*grain.b+.16*dampSlope+.3*(.62-rockCav));
    colour = mix(colour,min(colour,vec3(.085,.082,.077)),.5*black*wallRock);
    colour = mix(colour,mix(vec3(.142,.150,.104),vec3(.205,.208,.165),grain.a),.58*grown);
    colour = mix(colour,vec3(.33,.150,.045),.55*grown*smoothstep(.64,.72,spots)*smoothstep(.56,.64,broad.b+.3*(grain.a-.5)));
    colour *= 1.+.42*broke;
    colour = mix(colour,vec3(.40,.385,.355),.75*quartz);
    // Water off each ledge leaves dark streaks down the face.
    float washed = cliff*(1.-smoothstep(.3,1.2,foot)), trickle = 0.;
    if(washed>0.){
      float runs = landNoise(vec2(.83*(inRock.x+inRock.y),.055*inRock.z))+.5*landNoise(vec2(2.9*(inRock.x-inRock.y),.13*inRock.z));
      trickle = washed*smoothstep(.78,1.12,runs);
      colour *= 1.-.34*trickle;
    }
    vec3 stone = colour*photoRock;

    // Subalpine slopes and talus shoulders blend in the real aerial mossy-rock photo.
    // Keep planar macroPbr off steep rock faces so triplanar midPbr and joints stay crisp.
    float subalpine = (1.-smoothstep(420.,880.,h))*(1.-cliff*.82)*(1.-cutbank)*(1.-.85*rubble);
    vec3 subRock = macroPbr.rgb * (.82+.36*south) * mix(vec3(.92,.96,.90),vec3(1.18,.88,.72),clamp(.45+.5*(broad.b-.5)-.45*dampSlope,0.,1.));
    stone = mix(stone,subRock,subalpine*.68*smoothstep(.74,.92,slope));
    float alderDraw = subalpine*smoothstep(.28,.76,dampSlope+.42*hollow+.32*(1.-macroPbr.a));
    stone = mix(stone,vec3(.044,.062,.028)*(.72+.55*midPbr.a),alderDraw*.55);

    // Vertical walls shed the loose silt even below the treeline.
    // Leave it caught in slots between projecting beds.
    float scarp = (1.-smoothstep(.37,.73,slope+.10*blocks))*(1.-.62*cleft);
    vec3 bluffSoil = mix(vec3(.098,.078,.056),vec3(.225,.180,.126),clamp(.45+.75*(midPbr.a-.5)+.5*(finePbr.x-.5),0.,1.)) * fineRel;
    stone = mix(stone,bluffSoil*(.76+.42*finePbr.x),cutbank*(.84-.70*scarp));
    vec3 scree = vec3(.236,.213,.182)*(.74+.46*rough.b)*mix(1.,photoRock,.54+.3*nearRock)*mix(vec3(1.),rockTone(country),.8);
    stone = mix(stone,scree,fan);
    // Level stony ground creeps downhill each thaw and piles up in low steps along
    // the slope. Old stones grow dark lichen, and plants keep to the damp lines
    // and to the lee under each step.
    if(rubble>.01){
      float across = max(1e-4,sqrt(max(0.,1.-slope*slope))/max(slope,.1));
      #ifdef TERRAIN_FIELDS
        // The lie of the whole hillside, not of each bump on it.
        across = length(textureLod(worldRelief,reliefUV,3.).rg*2.-1.);
      #endif
      float tall = ground.y+across*(34.*landNoise(ground.xz/71.)+13.*landNoise(ground.zx/23.));
      // Steps lie 25 to 50 m apart on any slope, so their height follows it.
      float octave = log2(max(.02,across*25.)), high = exp2(floor(octave)), pixel = max(abs(yDx),abs(yDy));
      vec2 steps = high*vec2(1.,2.), cut = fract(tall/steps);
      vec2 front = smoothstep(vec2(.0),vec2(.07),cut)*(1.-smoothstep(vec2(.10),vec2(.45),cut))*(1.-smoothstep(vec2(.12),vec2(.4),pixel/steps));
      float lobe = mix(front.x,front.y,smoothstep(.3,.7,fract(octave)))*smoothstep(.03,.08,across)*smoothstep(.36,.56,landNoise(ground.xz/190.+7.));
      float lichened = smoothstep(.46,.62,.6*rough.b+.4*broad.r+.18*(grain.b-.5));
      float damp = smoothstep(.36,.62,drainage+.5*hollow+.22*(grain.b-.5)-.1*lichened);
      vec3 cloth = mix(vec3(.060,.082,.026),vec3(.176,.088,.032),smoothstep(.35,.65,rough.r+.3*(grain.b-.5)))*(.7+.6*midPbr.a);
      stone *= mix(vec3(1.),mix(vec3(1.22,1.16,1.06),vec3(.46,.49,.47),lichened),rubble);
      // Neither near the lasting snow nor on a steep place does anything green hold.
      float grows = (1.-smoothstep(-480.,-160.,ground.y-clamp(1750.+.0065*ground.z,420.,2300.)))*smoothstep(.80,.92,slope);
      stone = mix(stone,cloth,grows*rubble*clamp(.9*damp+.75*lobe,0.,.92));
    }
    stone = mix(stone,vec3(.194,.207,.152)*macroLum,bench*ledge*.82);

    // Cavity AO from both photogrammetry crevices and terrain concavities.
    float macroAO = mix(.66+.42*macroPbr.a,.44+.64*macroPbr.a,cliff);
    float creviceAO = clamp(macroAO*(.62+.46*midPbr.a)*(.74+.32*finePbr.x)*(1.-.28*fault*cliff)*(1.-.22*hollow),.40,1.22);
    // Shape the sampled bedding around the packed cavity midpoint. Keep
    // the floor under deep cracks and lift the sun-facing broken edges.
    float facets = 1.-smoothstep(.65,.94,slope);
    float bedding = smoothstep(.43,.78,rockCav+.24*(midPbr.a-.66));
    float reliefGain = mix(1.,.68+.52*bedding,facets);
    // The light finds the hollows dark as well (terrain.ts), so the stone itself takes only part of it.
    stone *= mix(1.,creviceAO,.5)*reliefGain*(1.-.14*dampSlope+.22*crest);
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
    // The print of the rock jumps at the edge of a block, and snow must not be cut off there with it.
    float laidCav = clamp(.36*macroPbr.a+.43+.24*(rough.b-.5)+.20*(grain.b-.5),0.,1.);
    float rockHollow = .62 - laidCav;
    float crevice = .2*cleft + .24*(.55 - joint.b) + .35*ledgeShelf + .22*bedSeam + .26*(.5 - grain.b);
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
    float baseDrifts = .82*(.62-laidCav)+.62*(.60-macroPbr.a)+.48*chute-.62*crest-.54*cliff;
    float cliffShed = .88*cliff*smoothstep(.08,.56,crest+.58*laidCav);
    float baseSnow = smoothstep(.38,.62,snow+1.75*snow*(1.-snow)*baseDrifts)*(1.-cliffShed);
    float leeBias = .55*hollow+.65*cornice-.33*windward;
    snow = clamp(baseSnow+smoothstep(.02,.22,baseSnow)*(1.-baseSnow)*leeBias,0.,1.);
    float bareRib = smoothstep(.18,.77,windward+.36*(bedding-.5));
    snow *= min(1.,(1.-.91*bareRib)/max(1.-cliffShed,.001));
    stone *= 1.-.22*bareRib;
    // No snow stays on a face too steep to stand on, however level the ledge its corner reaches.
    snow *= 1.-sheerFace;
    float wetRock = dampSlope*chute;
    float firn = smoothstep(930.,1530.,line);
    // Dry rock still turns the light of the sun at every facet. Slate and schist part into
    // smooth plates, granite is crystals, and whatever lies in a hollow is dull with grit.
    float stoneRoughness = (country==2 ? .60 : country==1 ? .72 : country==3 ? .70 : .77)
      -.12*(midPbr.a-.669)-.10*(finePbr.x-.67)-.07*blockTone+.20*fault+.10*fan;
    stoneRoughness = clamp(stoneRoughness,.58,.95);
    // Where water runs or stands on it, it shines.
    stoneRoughness = mix(stoneRoughness,.26,max(.62*wetRock*(1.-fan),trickle*smoothstep(.15,.6,dampSlope)));
    // At walking distance a second, closer scale shows individual chips.
    // Leave the snow and talus masks alone.
    float closeWall = max(facets,.75)*(1.-.3*fan)*(1.-snow)*(1.-smoothstep(95.,280.,dist));
    closeWall *= 1.-smoothstep(.006,.02,foot);
    if(closeWall>0.){
      vec3 scale = vec3(1.);
      vec3 chips = drawnHere/scale+5.*piece;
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
    // How deep the snow lies, before its edge is broken along the stones.
    float pack = snow;

    vec3 crust = mix(vec3(.56,.62,.68),vec3(.72,.765,.815),firn);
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
    // Melt creeps out from under a patch of snow and wets the rock below it, in tongues.
    stoneRoughness = mix(stoneRoughness,.27,.85*smoothstep(.10,.34,pack)*smoothstep(.40,.60,rough.b+.5*(grain.b-.5)+.6*(.62-rockCav))*(1.-smoothstep(1500.,4000.,dist)));
    // Facets too small for a pixel spread its reflection. Left sharp, each would flash white by itself.
    stoneRoughness = max(stoneRoughness,mix(.22,.60,smoothstep(.012,.11,foot)));
    surfaceRoughness = mix(surfaceRoughness,mix(stoneRoughness,crustRoughness,snow),rock);
    // Underfoot the snow ends in a frayed edge among the stones, not in a mist.
    // On bare rock and turf it melts back in smooth bays.
    float crisp = 1.-smoothstep(25.,90.,dist);
    if(crisp>0.) snow = mix(snow,smoothstep(.36,.64,snow+.9*snow*(1.-snow)*(2.4*(grain.b-.5)+mix(.35,2.,screeNear)*(.5-grit.b))),crisp);
    cavity = pocketAO*rock*(1.-snow);
    vec2 cups = (rough.rg-.5)*.18-(grain.rg-.5)*(.20-.14*firn)+(grit.rg-.5)*.06;
    // Meltwater from a patch darkens the stones around it.
    float seep = smoothstep(.04,.40,pack)*(1.-smoothstep(300.,1500.,dist));
    stone *= 1.-.36*seep;
    if(snow>.01){
      // Old snow is grey with a summer of dust, most in the hollows where it has
      // melted down on itself, and here and there red with algae.
      float grime = (1.-.8*firn)*smoothstep(.34,.80,.42*rough.b+.20*broad.b+.44*grain.b+.22*hollow);
      crust = mix(crust,crust*vec3(.70,.655,.60),.62*grime);
      crust = mix(crust,crust*vec3(1.06,.86,.83),.5*(1.-firn)*smoothstep(.56,.74,broad.b)*smoothstep(.5,.7,rough.b));
      // The last hand of snow at the edge is wet ice, blue grey over dark ground.
      float rim = (1.-smoothstep(.40,.86,pack))*(1.-smoothstep(500.,2200.,dist));
      crust *= mix(vec3(1.),vec3(.64,.70,.76),rim);
      crustRoughness -= .22*rim;
      float walked = 1.-smoothstep(40.,120.,dist);
      if(walked>0.){
        vec2 bowl;
        float level = walked*smoothstep(.55,.8,slope);
        vec3 cup = sunCups(nearEye+.15*sin(nearEye.yx*2.5133+2.1*sin(nearEye*1.2566)),.8,bowl);
        float shown = level*(1.-smoothstep(.25,.9,max(length(pDx),length(pDy))))*(1.-.6*firn);
        cups += bowl*.66*shown;
        // Dirt melts out on the rims. The hollows keep a blue shade.
        crust *= 1.+shown*(.15*(cup.x-.45)-.17*cup.y*(.35+grain.b)*(1.-firn));
        crust *= mix(vec3(1.),vec3(.90,.96,1.03),shown*(1.-cup.x));
        if(dist<70.){
          vec4 g = snowGrain(drawnHere/2.,drawnDx/2.,drawnDy/2.,planes)*(1.-smoothstep(35.,70.,dist));
          snowGrad += g.xyz*3.2;
          crust *= 1.+1.1*g.w;
        }
        // Coarse wet grains, and the odd stone or needle blown in.
        crust *= 1.+walked*(.40*(grit.b-.5)-.42*smoothstep(.66,.84,grit.a)*(1.-firn));
        if(dist<60.) crust += iceSparkle(ground.xz,normalize(toEye),dist)*max(0.,dot(axis,sunDir))*(1.-smoothstep(35.,60.,dist))*(1.-.7*rim)*step(.02,sunDir.y);
      }
    }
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
${iceGround}  }
  #ifdef TERRAIN_FIELDS
    // Both old snow on rock and the snow above the glacier's melt line are
    // fluted. Fade before a neighbouring cell can fall outside the survey.
    float fluting = snowFluting(snow,slope,max(length(pDx),length(pDy)))
                  * (1.-smoothstep(21100.,21400.,max(abs(off.x),abs(off.y))));
    if(kind>0.) fluting *= smoothstep(20.,110.,max(edge.x,edge.y));
    if(fluting>0.){
      vec2 snowAt = p+vec2(22.,-18.)*(broad.b-.5)+vec2(5.,4.)*(rough.b-.5);
      vec3 bank = alignedGrain(snowAt,pDx,pDy,300.,vec2(250.,1700.),normalize(axis.xz)).xyz;
      fracture.xz += fluting*bank.xy;
      // The banks screen direct sun. The floor sees mostly blue skylight.
      float slot = fluting*bank.z;
      cavity += (1.-cavity)*.83*slot;
      soil *= 1.-vec3(.34,.24,.15)*slot;
    }
  #endif
`
