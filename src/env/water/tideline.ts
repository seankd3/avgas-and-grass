import { bank, clamp, smooth, surveyAltitude } from '../../land'

// The sea leaves the same marks on ground and loose rock alike: brown rockweed
// where it stands longest, a pale belt of barnacles, then a black line of lichen
// as high as the spray reaches. Heights are metres above the drawn sea.
export const weedTop = 0.55, barnacleTop = 1.05, lichenTop = 1.8

const f = (n: number) => n.toFixed(3)

/** How steep the land behind a shore must climb before the sea has bared its rock. */
const gentle = 0.085, steep = 0.21

export const tideBands = /* glsl */ `
  // Shares of rockweed, barnacles, black lichen and bare rock. soft is half the
  // height one pixel covers, so far bands melt into their mean instead of crawling.
  vec4 tideBands(float level, float soft){
    vec3 over = vec3(${f(weedTop)},${f(barnacleTop)},${f(lichenTop)});
    over = smoothstep(over-soft,over+soft,vec3(level));
    return vec4(1.-over.x,over.x-over.y,over.y-over.z,over.z);
  }
  float shellHash(vec2 p){
    vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float shellNoise(vec2 u){
    vec2 a = floor(u), b = fract(u);
    b = b*b*(3.-2.*b);
    return mix(mix(shellHash(a),shellHash(a+vec2(1.,0.)),b.x),mix(shellHash(a+vec2(0.,1.)),shellHash(a+1.),b.x),b.y);
  }
  // One scatter of cones. Rows slip past each other, sites stand empty and
  // sizes differ, or the eye would find the grid.
  float cones(vec2 v){
    float row = floor(v.y);
    v.x += 7.3*shellHash(vec2(row,3.));
    vec2 c = floor(v);
    float size = shellHash(c+13.);
    float r = length(fract(v)-.5-(.5-.36*size)*(vec2(shellHash(c),shellHash(c+71.))-.5))/(.16+.30*size);
    return step(.34,shellHash(c+29.))*(1.-smoothstep(.72,1.,r))*smoothstep(.04,.36,r)*(.55+.45*shellHash(c+47.));
  }
  // Barnacles crowd in ragged patches, each a pale cone with a dark mouth.
  // 0 where the rock is bare. px is the size of a pixel in metres.
  float shells(vec2 p, float px){
    mat2 turn = mat2(.8,.6,-.6,.8);
    float crowd = .50*shellNoise(p*2.7)+.30*shellNoise(turn*p*7.9)+.20*shellNoise(p*21.);
    float sharp = 1.-smoothstep(.004,.016,px), one = .46;
    if(sharp>0.) one = mix(one,max(cones(p*31.),max(.9*cones(turn*p*43.+5.7),.8*cones(p.yx*57.+9.1))),sharp);
    return smoothstep(.36,.68,crowd)*(.18+.82*one);
  }
  // speck is a fine pattern from 0 to 1 that breaks the belts into tufts and crusts.
  vec3 tideTone(vec3 rock, vec4 band, float speck){
    // Fronds lie in dark wet clumps. Only their tips are olive.
    vec3 weed = mix(vec3(.010,.009,.004),vec3(.082,.062,.018),speck*speck);
    vec3 barnacle = mix(rock*.62,vec3(.205,.196,.170),smoothstep(.36,.78,speck));
    vec3 lichen = rock*.22+vec3(.009,.010,.011);
    return band.x*weed+band.y*barnacle+band.z*lichen+band.w*rock;
  }
`

/** Declared before the ground is composed. Sets \`shore\` aside where rock takes its place. */
export const coastline = /* glsl */ `
  // How near the sea this is, and how much of it is rock rather than beach.
  float coast = (1.-smoothstep(36.,72.,land.x+26.*(rough.b-.5)+9.*(grain.b-.5)))*(1.-smoothstep(6.5,10.,ground.y));
  float crag = 0.;
  if(coast>0.){
    float climb = .5*sqrt(max(0.,1.-slope*slope));
    #ifdef TERRAIN_FIELDS
      // The beach itself always slopes gently. The land behind it, averaged
      // over some 60 m, tells a fjord wall from the head of a bay.
      vec2 back = textureLod(worldRelief,reliefUV,2.6).rg*2.-1.;
      climb = mix(climb,length(back),reliefRegion);
    #endif
    crag = coast*smoothstep(${f(gentle)},${f(steep)},climb+.16*(rough.b-.5)+.10*(broad.b-.5));
    shore *= 1.-crag;
  }
`

/** Laid over the finished ground, rock and soil alike. */
export const tideline = /* glsl */ `
  if(coast>0.){
    float dry = 1.-pool;
    // Turf and moss soak the sea up. Only bare stone and sand keep a film of it.
    wet *= mix(1.,max(.15,max(shore,crag)),coast);
    // Seen from afar every stone turns another way, and no strip of shore shines as one.
    float across = max(length(pDx),length(pDy)), matte = smoothstep(.04,.7,across);
    float soft = .07+.5*heightPixel;
    float level = ground.y+.62*(rough.b-.5)+.55*(grain.b-.5)+.22*(grain.a-.5);
    float ledge = crag*dry*(1.-smoothstep(3.1-soft,4.5+soft,level+1.4*(rough.b-.5)));
    if(ledge>0.){
      // Joints 3 m apart show from a boat, blocks of 14 m from the air.
      const mat2 lie = mat2(.88,.47,-.47,.88);
      vec2 q = lie*p, qx = lie*pDx, qy = lie*pDy;
      vec2 bend = .05*(rough.rg-.5);
      const vec2 fineCell = vec2(.0246,.0455), broadCell = vec2(.0058,.0098);
      vec4 slab = textureGrad(patterns,vec3(q*fineCell+bend,1.),qx*fineCell,qy*fineCell);
      vec4 mass = textureGrad(patterns,vec3(q*broadCell+.4*bend,1.),qx*broadCell,qy*broadCell);
      float crack = 1.-smoothstep(.34,.72,slab.b);
      float cleft2 = 1.-smoothstep(.38,.74,mass.b);
      vec2 tilt = ((slab.rg-.5)*1.25+(mass.rg-.5)*.7)*lie;
      vec4 scan = textureGrad(pbrAlbedo,vec3(p/17.,0.),pDx/17.,pDy/17.);
      float luma = dot(scan.rgb,vec3(.3,.58,.12))/.164;
      float speck = clamp(.5+.9*(scan.a-.55)+.5*(slab.a-.5),0.,1.);
      vec4 lumps = textureGrad(pbrNormal,vec3(p/17.,0.),pDx/17.,pDy/17.);
      tilt += 1.1*photoNormal(lumps.rg,0.);
      if(dist<220.){
        float close = 1.-smoothstep(90.,220.,dist);
        vec2 chipped, laid, next;
        float seam = carpetPatch(nearEye,laid,next);
        vec4 chip = patchScan(nearEye,pDx,pDy,6.,laid,next,seam,chipped);
        luma *= mix(1.,clamp(dot(chip.rgb,vec3(.3,.58,.12))/.159,.35,1.9),close);
        speck = mix(speck,clamp(.5+2.4*(chip.a-.57)+.5*(speck-.5),0.,1.),close);
        tilt += 1.5*chipped*close;
      }
      vec3 bare = mix(vec3(.076,.074,.071),vec3(.170,.154,.129),clamp(.25+.7*slab.a+.7*(mass.a-.5),0.,1.));
      bare *= .30+.70*clamp(luma,.2,1.9);
      // Old rock out of reach of the spray greys over with lichen.
      bare = mix(bare,vec3(.205,.204,.178)*(.6+.4*luma),.45*smoothstep(2.1,3.2,level)*smoothstep(.45,.7,speck));
      // Walls keep the rock already laid on them from the side.
      bare = mix(soil*.8,bare,smoothstep(.55,.80,slope));
      // Weed and shells sit in tufts and crusts, not in a painted stripe.
      vec4 band = tideBands(level-.45*(slab.a-.5)+.55*(speck-.5)+.30*(grit.b-.5),soft);
      speck *= mix(.62,1.12,smoothstep(.25,.65,slab.a+.5*(mass.a-.5)));
      if(dist<60. && band.y>.02) speck = mix(speck,shells(p,max(length(pDx),length(pDy))),band.y*(1.-smoothstep(30.,60.,dist)));
      vec3 tone = tideTone(bare,band,speck)*(1.-.58*crack)*(1.-.42*cleft2);
      // Moss creeps down the joints from the forest edge.
      float turf2 = smoothstep(2.2,4.2,level+1.5*crack+.8*cleft2);
      ledge *= 1.-turf2*(.35+.65*crack);
      soil = mix(soil,tone,ledge);
      groundPbrNorm = mix(groundPbrNorm,tilt,ledge);
      grit = mix(grit,vec4(.5),.9*ledge);
      grain.rg = mix(grain.rg,vec2(.5),.7*ledge);
      rock *= 1.-ledge*smoothstep(.55,.80,slope);
      snow *= 1.-ledge;
      wet = max(wet,.8*band.x*ledge*(1.-.7*matte));
      cavity = mix(cavity,.7*crack,ledge);
      surfaceRoughness = mix(surfaceRoughness,mix(.92-.50*band.x-.24*band.z,.88,matte),ledge);
      crownWeight *= 1.-ledge;
    }
    // Up a river the shingle of the beach gives way to the gravel of the bars.
    float sandy = shore*dry*(1.-crag)*coast;
    if(sandy>0.){
      // Sand the last tide wetted lies dark and smooth. Above it each tide has
      // dropped a line of weed, and the winter storms one more, higher up.
      float damp2 = 1.-smoothstep(.30-soft,.62+soft,level);
      // Washed gravel, finer than the cobbles that the water lays along its edge
      // (shader.ts), sorted in bands along the beach with grit between them. From
      // further off its print would line up, so a turned and larger one takes over,
      // and past that the bands alone tell.
      float woven = smoothstep(.012,.06,across);
      vec4 pebble = vec4(.5), pebbleN = vec4(.5);
      if(woven<1.){
        pebble = textureGrad(pbrAlbedo,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5);
        pebbleN = textureGrad(pbrNormal,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5);
      }
      vec2 lumps2 = photoNormal(pebbleN.rg,5.);
      if(woven>0.){
        const mat2 lie2 = mat2(.071,.045,-.045,.071);
        vec4 wide = textureGrad(pbrAlbedo,vec3(lie2*p,5.),lie2*pDx,lie2*pDy);
        vec2 lean = photoNormal(textureGrad(pbrNormal,vec3(lie2*p,5.),lie2*pDx,lie2*pDy).rg,5.)*lie2/.084;
        pebble = mix(pebble,wide,woven);
        lumps2 = mix(lumps2,lean,woven)*(1.-.7*matte);
      }
      float lumaP = mix(dot(pebble.rgb,vec3(.3,.58,.12))/.237,1.,smoothstep(.25,1.2,across));
      float bands = .5+.5*sin(level*7.5+3.*(broad.b-.5));
      float stony = smoothstep(.30,.62,.42*bands+.36*rough.b+.24*grain.b+.12*(1.-damp2));
      vec3 cobble2 = mix(vec3(.186,.170,.140),vec3(.236,.217,.180),grain.b)*clamp(lumaP,.3,2.2);
      vec3 grit2 = mix(vec3(.128,.112,.086),vec3(.182,.162,.126),grain.a)*(.86+.28*grit.b)*mix(1.,clamp(lumaP,.5,1.5),.35);
      soil = mix(soil,mix(grit2,cobble2,stony),.92*sandy);
      soil *= 1.-.42*damp2*sandy;
      groundPbrNorm = mix(groundPbrNorm,lumps2*(.35+.65*stony),sandy);
      // Water sinks between the stones and stands in none of them.
      grit = mix(grit,vec4(.5),.85*sandy);
      surfaceRoughness = mix(surfaceRoughness,mix(.56,.90,matte),.85*damp2*sandy);
      float frayed = .20*(grain.b-.5)+.34*(rough.b-.5)+.10*(grit.b-.5);
      float torn = smoothstep(.36,.62,grain.a+.5*(grit.a-.5));
      float line = strand(abs(ground.y+frayed-.86),.045,.02+.5*heightPixel)
                 + .7*strand(abs(ground.y+1.3*frayed-1.12),.030,.02+.5*heightPixel)
                 + .8*strand(abs(ground.y+1.6*frayed-1.72),.075,.03+.5*heightPixel);
      soil = mix(soil,vec3(.034,.026,.015),min(1.,line)*torn*sandy*.85);
    }
    // The film still darkens what it no longer polishes.
    float dull = .75*matte*wet*coast;
    soil *= 1.-.48*dull;
    wet -= dull;
  }
`

let nx = 0, nz = 0
/** The way inland from a point by the sea, in the units of the returned array. */
export function inlandFrom(x: number, z: number): readonly [number, number] {
  nx = bank(x + 8, z) - bank(x - 8, z)
  nz = bank(x, z + 8) - bank(x, z - 8)
  const l = Math.hypot(nx, nz) || 1
  return [nx / l, nz / l]
}

/** How rocky the shore is here, 0 for a beach and 1 for bare ledges. The ground shader judges alike. */
export function cragginess(x: number, z: number, d = bank(x, z), way = inlandFrom(x, z)) {
  let sum = 0
  for (const reach of [28, 52]) {
    const t = Math.max(0, surveyAltitude(x + way[0] * (reach - d), z + way[1] * (reach - d))) / reach
    sum += t / Math.hypot(1, t)
  }
  // Half of what the shader averages is level sea.
  return smooth(gentle, steep, clamp(sum / 4))
}
