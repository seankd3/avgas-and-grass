import { flowLayer } from './flow'

// The face of a glacier, from the grain underfoot to the moraines seen from the
// next range. Everything here hangs on the way the ice flows, which flow.ts
// works out for the land in view. Crevasses are cut into the surface along the
// sightline, so they have walls and a depth from any side.
export const iceLib = /* glsl */ `
  // Stripe of rock, way of the flow (east, south) and pull, as flow.ts left them.
  vec4 iceFlow(vec2 p, float lod){
    #ifdef TERRAIN_FIELDS
      vec4 f = textureLod(cover,vec3((p-landMiddle+22010.)/44020.,${flowLayer}.),lod);
    #else
      vec4 f = vec4(.4,.5,1.,.5);
    #endif
    vec2 way = f.gb*2.-1.;
    float far = length(way);
    return vec4(f.r,far>.05 ? way/far : vec2(0.,1.),f.a);
  }
  // The three cells of a triangular lattice about a place, and the share of each.
  void iceCells(vec2 at, out vec2 cell[3], out vec3 share){
    vec2 sk = vec2(at.x-.57735027*at.y,1.15470054*at.y), id = floor(sk), f = sk-id;
    bool low = f.x>f.y;
    cell[0] = id;
    cell[1] = id+(low ? vec2(1.,0.) : vec2(0.,1.));
    cell[2] = id+1.;
    share = low ? vec3(1.-f.x,f.x-f.y,f.y) : vec3(1.-f.y,f.y-f.x,f.x);
  }
  vec2 iceCentre(vec2 cell){ return vec2(cell.x+.5*cell.y,.8660254*cell.y); }

  // Noise drawn out along the flow. One direction holds for a whole cell, and
  // neighbours melt into each other, so the grain turns with the valley.
  vec4 iceGrain(vec2 p, vec2 dx, vec2 dy, float size, vec2 stretch){
    vec2 cell[3];
    vec3 share;
    iceCells(p/size,cell,share);
    share *= share;
    share = trimWeights(share*share,.08);
    vec4 sum = vec4(0.);
    for(int k=0;k<3;k++){
      if(share[k]<=0.) continue;
      vec2 c = iceCentre(cell[k])*size, way = iceFlow(c,2.).yz;
      mat2 turn = mat2(way.y,way.x,-way.x,way.y);
      vec4 n = textureGrad(field,turn*(p-c)/stretch+pbrHash(cell[k]).xy,turn*dx/stretch,turn*dy/stretch);
      n.rg = (n.rg-.5)*turn;
      sum += share[k]*n;
    }
    return sum;
  }

  // Channels that meltwater has worn down the ice: lines of even height in a smooth relief drawn out
  // along the flow, so each runs on for hundreds of metres and bends with the valley.
  // x: how far into a channel, 0 on the crest between two and 1 in the bed. yz: lean of the banks.
  vec3 iceDrains(vec2 p, float foot, float size, vec2 stretch, float lines){
    vec2 cell[3];
    vec3 share;
    iceCells(p/size,cell,share);
    share *= share;
    share /= share.x+share.y+share.z;
    vec3 sum = vec3(0.);
    for(int k=0;k<3;k++){
      vec2 c = iceCentre(cell[k])*size, way = iceFlow(c,2.).yz;
      mat2 turn = mat2(way.y,way.x,-way.x,way.y);
      // Only the broad swells of the noise. Its grain would chop the channels into strokes.
      vec4 n = textureLod(field,turn*(p-c)/stretch+pbrHash(cell[k]).zx,max(4.,log2(foot*512./stretch.x)));
      sum += share[k]*vec3(n.b,(n.rg-.5)*turn);
    }
    float level = lines*sum.x, off = abs(fract(level)-.5);
    // Where the relief is flat there is no line to follow.
    return vec3((1.-smoothstep(.0,.5,off))*smoothstep(.003,.018,length(sum.yz)),sum.yz*(fract(level)<.5 ? -1. : 1.));
  }

  // Crevasses open square to the pull in lens-shaped cuts, and pinch out before
  // the edge of their cell. x: metres inside the nearest cut, negative outside.
  // y: half its width. z: which side of its middle this is. across: over the cut.
  // Cells much smaller than the bends of the ice share the flow at p, others read their own.
  vec3 iceSplit(vec2 p, float size, float turned, float more, vec4 flow, bool together, out vec2 across, out float reached){
    vec2 cell[3];
    vec3 share;
    iceCells(p/size,cell,share);
    vec3 best = vec3(-1e3,0.,1.);
    across = vec2(1.,0.);
    reached = 0.;
    for(int k=0;k<3;k++){
      if(share[k]<.16) continue;
      vec2 c = iceCentre(cell[k])*size;
      if(!together) flow = iceFlow(c,2.);
      vec3 h = pbrHash(cell[k]+31.*turned);
      float open = smoothstep(.50,.66,flow.w+more+.10*(h.y-.5));
      if(open<=0.) continue;
      float a = turned+.36*(h.x-.5);
      vec2 way = mat2(cos(a),sin(a),-sin(a),cos(a))*flow.yz;
      vec2 r = p-c;
      float side = dot(r,vec2(-way.y,way.x)), along = dot(r,way);
      along += size*(.014*sin(side*7./size+6.28*h.y)+.0022*sin(side*61./size+9.*h.x));
      float gap = size*mix(.10,.17,h.z), row = floor(along/gap);
      vec3 q = pbrHash(vec2(row,7.*h.x)+3.*cell[k]);
      float off = along-(row+.5+.42*(q.x-.5))*gap, widest = .155*gap*open;
      // Out of reach of the widest cut there could be, and of the lip along it.
      if(abs(off)>min(widest-best.x,1.7*widest+.35)) continue;
      float reach = size*mix(.24,.62,q.y), slot = side/reach+q.z, seat = floor(slot);
      vec3 w = pbrHash(vec2(seat+.5,row)+5.*cell[k].yx+17.);
      if(w.x>.28+.62*open) continue;
      float t = 2.*(slot-seat)-1.;
      float wide = gap*mix(.022,.155,w.y*w.y)*open*(1.-t*t)*smoothstep(.16,.42,share[k]);
      if(wide-abs(off)>best.x){
        best = vec3(wide-abs(off),wide,off<0. ? -1. : 1.);
        across = way;
        // Counted from the middle of the cell. From the origin of the world the least turn would shift it by metres.
        reached = side+61.*h.x;
      }
    }
    return best;
  }
  // Blue of the ice a sightline meets some way down a cut, layered by its winters.
  // side: metres along the cut. foot: metres to a pixel.
  // steps: metres down the wall from one pixel to the next.
  vec3 iceWall(float down, float wide, float side, float foot, float steps){
    // Little light gets into a narrow one.
    float ink = 1.-exp(-(down+.25)/(.10+.6*wide));
    // Each winter's layer sags its own way, and slabs have come off the wall between them.
    vec4 broken = textureLod(field,vec2(side/23.,down/9.),max(0.,log2(foot*22.)));
    vec4 rough = textureLod(field,vec2(side/5.3,down/3.1+.37),max(0.,log2(foot*97.)));
    // No two are as thick, so they come from noise drawn out along the wall and never from a wave.
    float bed = down+.9*(broken.b-.5)+.25*sin(side*.21);
    float fine = 1.-smoothstep(.15,.6,foot);
    float winters = textureLod(field,vec2(side/340.,bed/6.3),max(0.,log2(steps*81.))).b-.5;
    float layers = smoothstep(-.05,.22,winters)*fine;
    vec3 tone = mix(vec3(.30,.46,.545),vec3(.008,.040,.075),ink);
    return tone*(1.-.26*layers)*(1.+1.5*(broken.b-.5)+1.3*(rough.b-.5)*fine);
  }

  // Cups the sun melts into old snow and bare ice. x: height above the hollow,
  // 0 to 1. y: near the rim between two. z: a number for each cup.
  // size metres apart. The place is counted from near the eye, and a thousand metres hold a whole number.
  vec3 sunCups(vec2 at, float size, out vec2 lean){
    vec2 p = at/size;
    float round = floor(1000./size+.5);
    vec2 id = floor(p), f = p-id;
    float first = 9., second = 9., name = 0.;
    vec2 near = vec2(0.);
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
      vec2 o = vec2(i,j);
      vec3 h = pbrHash(mod(id+o,round));
      vec2 d = o+.5+.7*(h.xy-.5)-f;
      float r = dot(d,d);
      if(r<first){ second = first; first = r; near = d; name = h.z; }
      else second = min(second,r);
    }
    // The slope eases to nothing on the crest between two, or the light would flip there as on a torn edge.
    float apart = sqrt(second)-sqrt(first);
    lean = -near*smoothstep(0.,.42,apart);
    return vec3(min(1.,first*1.6),1.-smoothstep(0.,.34,apart),name);
  }
  // Relief of old snow at walking scale, from whichever sides the ground faces.
  // xyz: slopes, w: height about its mean.
  vec4 snowGrain(vec3 q, vec3 dx, vec3 dy, vec3 w){
    vec4 sum = vec4(0.);
    if(w.x>0.){ vec4 n = textureGrad(pbrNormal,vec3(q.zy,4.),dx.zy,dy.zy)-vec4(.5,.5,.65,0.); sum += w.x*vec4(0.,-n.g,n.r,n.b); }
    if(w.y>0.){ vec4 n = textureGrad(pbrNormal,vec3(q.xz,4.),dx.xz,dy.xz)-vec4(.5,.5,.65,0.); sum += w.y*vec4(n.r,0.,-n.g,n.b); }
    if(w.z>0.){ vec4 n = textureGrad(pbrNormal,vec3(q.xy,4.),dx.xy,dy.xy)-vec4(.5,.5,.65,0.); sum += w.z*vec4(n.r,-n.g,0.,n.b); }
    return sum;
  }
  // Single crystals that turn a flat face to both sun and eye.
  float iceSparkle(vec2 p, vec3 eye, float range){
    // Keep them near one size on screen, in steps so that none slide.
    float step2 = exp2(floor(log2(max(range,1.)*.0026)));
    vec3 h = pbrHash(floor(p/step2));
    vec3 face = normalize(vec3(h.x-.5,.55,h.y-.5));
    vec3 mid = normalize(sunDir+eye);
    // A lit one is worth a few times the snow around it. In shade there is next to nothing.
    return .75*smoothstep(.990,.999,dot(face,mid))*step(.72,h.z);
  }
`

/** Runs where \`extent\`, the share of glacier, is above zero. */
export const iceGround = /* glsl */ `
    // Fields hold the ice at 20 m. Break its edge along the relief instead of fading it.
    iceBlend = mix(iceBlend,smoothstep(.40,.60,iceFray+.5*(iceBlend-extent)),1.-smoothstep(12000.,30000.,dist));
    if(iceBlend>0.){
    // The floor's own relief is needles, sedge or gravel, and none of it lies on ice.
    grit = mix(grit,vec4(.5),iceBlend);
    vec3 sight = -toEye/max(length(toEye),.001);
    float foot = max(length(pDx),length(pDy))+.0005;
    vec4 stream4 = iceFlow(p,max(0.,log2(foot/20.)));
    float carried = stream4.x;
    // Keep the ground about an ice strip free of crevasses and streams.
    float apron = kind==4. ? 1.-smoothstep(20.,110.,max(edge.x,edge.y)) : 0.;
    // Snow outlasts the summer above this line, which comes down toward the Arctic.
    // Old firn reaches down the shaded hollows. Sunny, bulging ice melts out first.
    float line = clamp(1750.+.0065*p.y,420.,2300.);
    vec4 flutes = iceGrain(p+vec2(9.,-7.)*(rough.b-.5),pDx,pDy,390.,vec2(61.,330.));
    float ela = line+150.*(broad.b-.5)+90.*(flutes.b-.5)+44.*(rough.b-.5)+90.*south-110.*hollowGround;
    float neve = smoothstep(ela-60.,ela+70.,ground.y+9.*(grain.b-.5));
    #ifdef TERRAIN_FIELDS
      neve = max(neve,smoothstep(.10,.34,coverMap.r+.16*(rough.b-.5))*region);
      float inside = textureLod(cover,vec3(regionUV,1.),3.4).g;
    #else
      float inside = glacier;
    #endif
    float below = clamp((ela-ground.y)/800.,0.,1.);
    float margin = 1.-smoothstep(.52,.97,inside);
    float steep = 1.-smoothstep(.80,.95,slope);

    flutes = mix(vec4(0.,0.,.5,.5),flutes,smoothstep(.35,.62,slope));

    // Rock that fell on the ice far above rides down in stripes, and melts out
    // below the snow line. More gathers along the walls and at the snout.
    float load = carried+.10*(flutes.b-.5)+.07*(rough.b-.5)+.045*(grain.b-.5);
    float need = .655-.045*below-.09*margin-.07*smoothstep(.75,1.,below)*margin;
    float debris = smoothstep(need-.030-.5*min(.06,foot*.001),need+.055+.5*min(.06,foot*.001),load);
    debris *= smoothstep(.02,.12,below)*(1.-.9*apron)*(1.-.8*steep);
    // Beside each stripe the ice is grey with its dust.
    float dust = smoothstep(need-.13,need+.02,load)*smoothstep(0.,.2,below)*(1.-.6*apron);

    float iceVis = (1.-apron)*(1.-debris);
    float pull = stream4.w;
    // Cuts of three sizes. The smaller ones only where they can be seen.
    vec2 across = vec2(1.,0.), across2;
    float cutRun = 0., cutRun2;
    // Ice is thin and frozen fast on a crest and on a steep face, and does not crack there as a glacier does.
    float fast = -.16*steep-.22*smoothstep(.08,.5,-worldCurv);
    vec3 cut = vec3(-1e3,0.,1.);
    vec2 cutAt = p+vec2(2.,-1.6)*(rough.b-.5)+vec2(.5,.7)*(grain.b-.5)*(1.-smoothstep(300.,900.,dist));
    float blockIce = 0.;
    // Ice that is not pulled anywhere near here has none, so do not look for them.
    float torn = iceFlow(p,3.).w;
    if(iceVis>.02 && dist<14000. && max(pull,torn)>.42){
      cut = iceSplit(cutAt,210.,0.,fast,stream4,false,across,cutRun);
      if(dist<5200. && pull>.52){
        // Where it is torn hardest the slabs split again the other way, into seracs.
        vec3 cross2 = iceSplit(cutAt,120.,1.25,-.14+fast,stream4,false,across2,cutRun2);
        // From high up two sets read as crossed strokes of ink, so only the wider one is left.
        cross2.xy *= 1.-smoothstep(900.,2400.,dist);
        blockIce = smoothstep(.55,.75,pull);
        if(cross2.x>cut.x){ cut = cross2; across = across2; cutRun = cutRun2; }
      }
      if(dist<700. && max(pull,torn)>.46){
        vec3 fine = iceSplit(cutAt+40.,34.,.25,.02+fast,iceFlow(p,2.),true,across2,cutRun2);
        fine.xy *= 1.-smoothstep(420.,700.,dist);
        if(fine.x>cut.x && fine.y>.05){ cut = fine; across = across2; cutRun = cutRun2; }
      }
    }
    // Above the snow line drifts still bridge the narrow ones here and there.
    cut.x -= neve*1.6*cut.y*smoothstep(.34,.52,rough.b+.4*(grain.b-.5))*(1.-smoothstep(1.6,4.,cut.y));
    // On walls they would be drawn out into bands of paint, so they pinch shut. There the ice breaks in slabs, below.
    float upClose = 1.-smoothstep(120.,500.,dist);
    cut.x -= 1.05*cut.y*(1.-smoothstep(mix(.62,.70,upClose),mix(.80,.81,upClose),slope));
    float grainAcross = abs(dot(pDx,across))+abs(dot(pDy,across))+.0008;
    float crack = cut.y>0. ? smoothstep(-.7*grainAcross,.7*grainAcross,cut.x)*min(1.,2.*cut.y/grainAcross)*iceVis : 0.;
    // Kilometres off, drifts close the lone cracks of the snowfields.
    crack *= 1.-.85*neve*smoothstep(1800.,5000.,dist);
    // Follow the sightline down to whichever wall it meets.
    vec3 over = normalize(vec3(across.x,-dot(axis.xz,across)/max(axis.y,.2),across.y));
    float run = dot(sight,over), offWall = run*cut.z>0. ? cut.x : 2.*cut.y-cut.x;
    float down = max(0.,offWall)/max(abs(run),.06)*max(-dot(sight,axis),.05);
    float deepest = 1.5+11.*cut.y;
    float floorOf = smoothstep(.8*deepest,1.1*deepest,down);
    // The lip above a cut is rounded and rotten, and sags toward it.
    float lip = (cut.y>0. ? 1.-smoothstep(0.,.35+.7*cut.y,-cut.x) : 0.)*(1.-crack)*iceVis*(1.-smoothstep(.5,2.5,grainAcross))*smoothstep(.1,.5,cut.y);

    // Walls and domes of ice too steep for a map from above.
    float flatIce = smoothstep(.58,.88,slope);
    float steepIce = (1.-smoothstep(.74,.93,slope))*(1.-apron)*(1.-debris);
    vec3 frost = vec3(0.);
    float iceCleft = 0., serac = 0.;
    if(steepIce>0.){
      vec3 iceScale = vec3(96.,130.,96.);
      vec3 iceQ = ground/iceScale+vec3(.036,.051,.058)*(rough.b-.5);
      vec3 iceDx = vec3(pDx.x,yDx,pDx.y)/iceScale, iceDy = vec3(pDy.x,yDy,pDy.y)/iceScale;
      vec2 split = slabField(iceQ,iceDx,iceDy,planes,frost);
      float fall = steepIce*(1.-.55*neve);
      // Across-flow width misses a long footprint when looking straight
      // up the valley. Measure both pixel axes in 12-cell slab space.
      float span = 12.*max(length(iceDx),length(iceDy));
      float unresolved = smoothstep(.09,.58,span);
      float splitWeight = fall*(1.-unresolved);
      iceCleft = (1.-smoothstep(.40,.72,split.x+.2*(rough.b-.5)+.2*(grain.b-.5)))*splitWeight;
      serac = (split.y-.5)*fall;
      frost *= fall;
    }

    // A stream follows the line between two loads, so it winds as the ice does.
    float stream = 0.;
    #ifdef TERRAIN_FIELDS
    if(dist<3000. && slope>.9 && below>.08 && iceVis>.1 && crack<.5){
      vec2 around = vec2(iceFlow(p+vec2(16.,0.),.6).x-iceFlow(p-vec2(16.,0.),.6).x,iceFlow(p+vec2(0.,16.),.6).x-iceFlow(p-vec2(0.,16.),.6).x)/32.;
      float rise = length(around);
      float wander = carried-.47+.016*(rough.b-.5)+.007*(grain.b-.5);
      // It runs down the ice. Where the line would close into a ring there is no stream.
      float turned = abs(dot(around,stream4.yz))/max(rise,.00001);
      float away = abs(wander)/max(rise,.0004);
      // Its bank is a slope of wet ice, a few hands wide, and no two reaches are as broad.
      stream = strand(away,(.35+.9*below)*(.55+.9*grain.b),max(foot,.3+.5*below))*smoothstep(.0002,.0007,rise)*(1.-smoothstep(.4,.8,turned))*(1.-neve)*iceVis*smoothstep(.08,.25,below);
      // Where the ice is torn the first crack swallows it.
      stream *= 1.-smoothstep(.44,.54,max(pull,torn));
    }
    #endif

    // Bare ice weathers to a white crust of loose crystals. Dense blue ice
    // shows in bands along the flow, on steep faces and where it broke lately.
    float blue = smoothstep(.44,.90,flutes.b+.20*(flutes.a-.5)+.42*steep+.22*(rough.b-.5)+.12*(grain.b-.5));
    vec3 ice = mix(vec3(.56,.615,.645),vec3(.27,.415,.485),.82*blue);
    ice = mix(ice,vec3(.295,.292,.280),dust*(.42+.4*grain.b));
    ice = mix(ice,vec3(.40,.405,.395),.45*smoothstep(.35,1.,below)*(1.-.6*blue));
    ice *= .90+.26*(rough.b-.5)+.30*(grain.b-.5)+.3*serac+.10*(flutes.b-.5);
    vec3 firn = mix(vec3(.55,.605,.65),vec3(.60,.655,.715),smoothstep(ela-10.,ela+330.,ground.y));
    // Each winter ends in a dirty layer, which outcrops along the slope.
    float winters = .5+.5*sin(.21*ground.y+5.*(rough.b-.5)+3.*(flutes.b-.5));
    firn *= .97+.22*(rough.b-.5)+.26*(flutes.b-.5)+.20*(grain.b-.5)-.10*smoothstep(.72,1.,winters)*(1.-smoothstep(ela+120.,ela+420.,ground.y));
    ice = mix(ice,firn,neve);
    ice = mix(ice,mix(vec3(.20,.37,.47),ice,.35+.4*neve),.72*iceCleft);
    // The slabs of a steep face are lost to the eye at a few kilometres. What is left of them are the steps
    // where the ice has broken across, blue and in shade, running out to either side.
    float away = smoothstep(1800.,4500.,dist)*steepIce*(1.-.55*neve);
    if(away>.01){
      float stepped = ground.y/150.+5.*(broad.b-.5)+1.8*(rough.b-.5)+.5*(grain.b-.5);
      float face = smoothstep(.58,.92,.5+.5*sin(6.2832*stepped))*smoothstep(.44,.58,.65*rough.b+.35*flutes.b);
      ice = mix(ice,vec3(.215,.365,.455),.62*away*face);
    }

    // What a pilot sees from low over it. Most of the ice is a quiet white crust. Here and there
    // melt has worn long channels down it, wet, blue and dirty in the bed.
    vec2 ribs = vec2(0.);
    float runnel = 0., bared = (1.-neve)*(1.-debris)*(1.-crack)*smoothstep(.5,.78,slope);
    if(kind==4.) bared *= smoothstep(1.,16.,max(edge.x,edge.y)+8.*(grain.b-.5));
    float carved = bared*(1.-smoothstep(900.,2200.,dist))*(.35+.65*smoothstep(0.,.2,below));
    // Some stretches are cut deep and others lie smooth.
    carved *= smoothstep(.46,.62,.5*rough.b+.5*broad.b+.2*(flutes.a-.5));
    if(carved>.02){
      vec2 drift = p+vec2(7.,-5.)*(rough.b-.5)+vec2(1.1,-.9)*(grain.b-.5);
      vec3 wide = iceDrains(drift,foot,430.,vec2(150.,1500.),5.);
      float bed = smoothstep(.84,.96,wide.x+.08*(grain.b-.5));
      runnel = carved*bed;
      ribs = wide.yz*1.5*carved*smoothstep(.45,.8,wide.x)*(1.-bed);
      float rills = carved*(1.-smoothstep(90.,260.,dist));
      if(rills>.02){
        vec3 thin = iceDrains(drift+90.,foot,140.,vec2(34.,420.),4.);
        float bed2 = smoothstep(.70,.95,thin.x+.16*(grain.b-.5));
        runnel = max(runnel,.55*rills*bed2);
        ribs += thin.yz*.9*rills*smoothstep(.4,.8,thin.x)*(1.-bed2);
      }
      ice *= 1.+.10*carved*(wide.x-.5);
      ice = mix(ice,mix(vec3(.17,.35,.44),vec3(.19,.25,.275),smoothstep(.45,.75,rough.b)),.6*runnel);
    }
    // The bands lie level, so they cross a tongue in arcs, close together where it is steep.
    // Nor every year, nor everywhere, or the whole glacier would wear one fingerprint.
    float season = ground.y/2.9+3.4*(broad.b-.5)+1.1*(rough.b-.5)+.9*(flutes.b-.5)+.7*(grain.b-.5);
    float dusty = smoothstep(.50,.66,.55*broad.b+.45*rough.b+.10*(flutes.a-.5))*(1.-smoothstep(.9925,.9985,slope));
    dusty *= .35+.65*smoothstep(.35,.65,fract(sin(floor(season+.75)*12.9898)*43758.5));
    float bandFoot = (abs(yDx)+abs(yDy))/2.9;
    float summer = smoothstep(.55,.92,.5+.5*sin(6.2832*season))*(1.-smoothstep(.12,.45,bandFoot));
    ice *= mix(vec3(1.),vec3(.70,.69,.66),bared*dusty*summer*smoothstep(.03,.25,below)*(.45+.55*smoothstep(.3,.6,grain.b+.4*(rough.b-.5))));

    // Underfoot: cups between dirty rims, wells where dark grit has sunk in,
    // coarse crystals, and the flash of single faces.
    vec2 cupLean = vec2(0.);
    vec3 crystal = vec3(0.);
    float iceNear = 1.-smoothstep(38.,110.,dist), pit = 0.;
    if(iceNear>0. && crack<.9){
      vec2 lean2;
      float clear = iceNear*(1.-stream)*(1.-debris)*(1.-.7*apron);
      vec3 cup = sunCups(nearEye+.13*sin(nearEye.yx*2.5133+2.1*sin(nearEye*1.2566)),.8,lean2);
      float bowl = clear*(1.-smoothstep(.3,1.1,foot));
      cupLean = lean2*.62*bowl;
      ice *= 1.+bowl*(.17*(cup.x-.45)-.10*cup.y*(1.-.4*neve)*(.6+.8*grain.b));
      if(dist<26. && neve<.9){
        vec2 lean3;
        // No hole is quite round, and most run together with the next.
        vec3 well = sunCups(nearEye+.016*sin(nearEye.yx*50.2655+2.*sin(nearEye*31.4159)),.1,lean3);
        // They gather where dust has, and most of the ice has none.
        float dirty = smoothstep(.56,.78,grain.b+.9*(rough.b-.5)+.5*dust);
        float mouth = .012+.23*pow(fract(17.*well.z),3.);
        pit = step(1.-.42*dirty*dirty,well.z)*(1.-smoothstep(.5*mouth,mouth,well.x))*(1.-stream)*(.35+.65*fract(29.*well.z))*clear*(1.-neve)*(1.-smoothstep(12.,26.,dist))*smoothstep(.02,.3,below);
        // Black grit under a hand of meltwater. Its far wall catches the light, the near one hides the floor.
        float wall = smoothstep(.25*mouth,.8*mouth,well.x)*max(0.,dot(normalize(lean3+1e-5),normalize(sight.xz+1e-5)));
        ice = mix(ice,mix(vec3(.060,.080,.086),vec3(.20,.30,.345),.8*wall),.78*pit);
      }
      ice *= 1.+clear*(.5*(grit.b-.5)+.16*(grit.a-.5));
      if(dist<70.){
        vec4 g = snowGrain(drawnHere/2.,drawnDx/2.,drawnDy/2.,planes)*clear*(1.-smoothstep(35.,70.,dist));
        crystal = g.xyz*2.6;
        ice *= 1.+1.1*g.w;
      }
      if(dist<60.) ice += iceSparkle(p,-sight,dist)*max(0.,dot(axis,sunDir))*clear*(1.-pit)*(1.-smoothstep(35.,60.,dist))*step(.02,sunDir.y);
    }
    // A lip lets the light through before it lets go.
    ice = mix(ice,vec3(.60,.74,.79),.16*lip);
    vec3 wallTone = mix(iceWall(down,cut.y,cutRun,foot,foot/max(abs(run),.06)),vec3(.006,.030,.055),floorOf);
    wallTone = mix(wallTone,vec3(.13,.29,.39),.65*smoothstep(1500.,6000.,dist));
    // Snow still bridges the narrow ones above the snow line.
    ice = mix(ice,wallTone,crack);
    // Clear water in a trough it has melted for itself: pale blue where it is thin, deep blue over the middle.
    ice = mix(ice,mix(vec3(.16,.36,.43),mix(vec3(.030,.17,.24),vec3(.014,.085,.13),smoothstep(.3,1.,below)),smoothstep(.35,.95,stream)),smoothstep(0.,.4,stream));

    // The load itself: a hand of grit over ice, under boulders the size of cars.
    vec2 stonesLean = vec2(0.);
    float rubble = clamp(.5+.4*(flutes.b-.5)+1.5*(grain.b-.5)+.95*(grit.b-.5)+.6*(rough.b-.5),0.,1.);
    vec3 moraine = mix(vec3(.066,.068,.070),stones*.98,rubble);
    if(debris>.02 && dist<900.){
      // Blocks a few metres across, then the grit between them.
      // Two lays of the scan, turned and sized apart, take turns in patches, so that no
      // stone comes round again in rows. The taller stones win where they meet.
      const mat2 lay1 = mat2(.8,.6,-.6,.8), lay2 = mat2(-.34,.94,-.94,-.34);
      // They drift apart slowly, over hundreds of metres. Any quicker and the stones would run like marble.
      vec2 sway = 17.*vec2(landNoise(p/310.),landNoise(p.yx/270.+7.));
      vec2 at1 = lay1*(p+sway)/19., at2 = lay2*(p-sway)/30.7;
      vec4 block = textureGrad(pbrAlbedo,vec3(at1,5.),lay1*pDx/19.,lay1*pDy/19.);
      vec4 other = textureGrad(pbrAlbedo,vec3(at2,5.),lay2*pDx/30.7,lay2*pDy/30.7);
      float swap = smoothstep(.38,.62,.5+1.7*(grain.b-.5)+.9*(rough.b-.5)+.5*(other.a-block.a));
      vec2 lean1 = photoNormal(textureGrad(pbrNormal,vec3(at1,5.),lay1*pDx/19.,lay1*pDy/19.).rg,5.)*lay1;
      vec2 lean2 = photoNormal(textureGrad(pbrNormal,vec3(at2,5.),lay2*pDx/30.7,lay2*pDy/30.7).rg,5.)*lay2;
      block = mix(block,other,swap);
      stonesLean = mix(lean1,lean2,swap)*(1.-smoothstep(350.,900.,dist));
      vec4 chips = textureGrad(pbrAlbedo,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5);
      // The scan is laid eight times too large to show blocks from the air. Underfoot those
      // would be smears, so gravel at its own size takes over and real stones lie on it.
      float underfoot = 1.-smoothstep(14.,48.,dist);
      vec3 scan = clamp(mix(block.rgb,chips.rgb,max(.86*underfoot,.5*(1.-smoothstep(60.,200.,dist))))/vec3(.270,.231,.181),vec3(.25),vec3(2.4));
      stonesLean = mix(stonesLean,1.2*photoNormal(textureGrad(pbrNormal,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5).rg,5.),.86*underfoot);
      block.a = mix(block.a,chips.a,.8*underfoot);
      float near2 = 1.-smoothstep(350.,900.,dist);
      moraine = mix(moraine,vec3(.200,.188,.172)*scan*(.45+.95*block.a),.85*near2);
      rubble = mix(rubble,block.a,near2);
    }
    ice = mix(ice,moraine,debris*(1.-.85*neve));
    // Meltwater keeps the last metre of ice dark and glassy.
    float rot = 4.*iceBlend*(1.-iceBlend)*(1.-smoothstep(300.,1200.,dist));
    ice *= 1.-.30*rot;
    // From afar the gap between ice and rock still draws a dark line.
    ice *= 1.-.9*iceBlend*(1.-iceBlend)*smoothstep(600.,2000.,dist);
    soil *= 1.-.34*smoothstep(.0,.5,iceBlend)*(1.-smoothstep(300.,1200.,dist));

    cavity = mix(cavity,max(max(.45*crack,.6*iceCleft),.7*pit)+.45*debris*(1.-rubble),iceBlend);
    soil = mix(soil,ice,iceBlend);
    float freshBlue = clamp(.6*crack+.22*blue*steep,0.,1.);
    // Wet in the runnels, glassy where it is blue, and a dull crust on the ribs.
    float iceRoughness = mix(.74-.24*freshBlue-.36*stream-.20*rot-.40*runnel+.10*(grain.a-.5),.86,neve);
    iceRoughness = mix(iceRoughness,.8,crack);
    iceRoughness = max(iceRoughness,mix(.16,.50,smoothstep(.02,.25,foot)));
    iceRoughness = mix(iceRoughness,max(.07,.5*smoothstep(.02,.4,foot)),max(smoothstep(.3,.6,stream),.8*pit));
    surfaceRoughness = mix(surfaceRoughness,mix(iceRoughness,.92,debris),iceBlend);
    vec2 facets = (flutes.rg*.14*flatIce+(grain.rg-.5)*.30+(rough.rg-.5)*.28+(grit.rg-.5)*.5*iceNear)*(1.-.30*neve)+cupLean+ribs;
    // Water over uneven ice shivers where it runs, and its banks lean in.
    facets = mix(facets*(1.-.6*stream)+stream*(.30*(rough.rg-.5)+.42*(grain.rg-.5)),flutes.rg*.2*flatIce+(rough.rg-.5)*.9+(grain.rg-.5)*.9+(grit.rg-.5)+1.1*stonesLean,debris);
    // Lips roll over into the cut, and its walls face each other.
    vec2 turnIn = across*cut.z;
    // Sun only reaches the top of a wall. Below that the light is what comes down between the two, the same on both.
    float lit = exp(-down/(.25+.7*cut.y));
    facets = mix(facets-turnIn*.75*lip,-across*(run>0. ? .85 : -.85)*lit,crack);
    fracture = mix(fracture,vec3(facets.x,0.,facets.y)+frost*1.05+crystal*(1.-crack),iceBlend);
    iceLight = iceBlend*(1.-debris)*(1.-.7*neve)*(.05+.07*crack*exp(-down/(.3+cut.y))+.05*lip+.10*blue+.18*stream+.25*iceCleft);
    snow = mix(snow,neve*(1.-debris)*(1.-crack),iceBlend);
    icy = iceBlend*(1.-debris);
    }
    rock = max(rock,extent);
`
