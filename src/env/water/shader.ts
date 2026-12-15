import { localWind, windSea } from './wind'
import { reflectionUV } from '../../render/reflection'

export const vertexShader = /* glsl */ `
  uniform mat4 textureMatrix;
  attribute vec4 flow;
  attribute vec2 lane;
  varying vec4 mirror, channel;
  varying vec3 world;
  varying vec2 across, wind;
  uniform sampler2D waves, field;
  ${localWind}
  ${windSea}
  void main(){
    wind = windAt(position.xz);
    world = position;
    // Displace only the near, two-metre grid. Keep the LOD seam and
    // the exact shoreline flat, including the submerged gravel decal.
    float lift = smoothstep(3.,16.,length(wind))*smoothstep(.25,1.6,flow.z)
               * (1.-smoothstep(20.,39.,distance(position,cameraPosition)));
    if(flow.w>=0. && lift>0.) world.y += breakers(position.xz).b * lift * .88;
    // Reflector has local +Z up, terrain patches have world +Y up.
    mirror = textureMatrix * vec4(position.x,-position.z,position.y,1.);
    channel = flow;
    across = lane;
    gl_Position = projectionMatrix * (modelViewMatrix * vec4(world,1.));
  }
`

export const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse, field, waves, stones;
  uniform mat4 textureMatrix;
  uniform vec3 sun;
  uniform float time, direct;
  varying vec3 world;
  varying vec2 across, wind;
  varying vec4 mirror, channel;

  uniform sampler2D mirrorDepth;
  uniform vec4 inverseRow, eyeOffset;
  ${reflectionUV}
  ${windSea}
  float beam, wxReflW;
  vec3 wxReflCol;
  vec3 gravel(vec2 p, vec2 dx, vec2 dy){
    vec4 sand = textureGrad(field,p*.36,dx*.36,dy*.36);
    vec4 stone = textureGrad(stones, (p+.017*(sand.rg-.5))*.35, dx*.35, dy*.35);
    vec3 normal = normalize(vec3(stone.b-.5, .72, stone.a-.5));
    vec3 rock = mix(vec3(.16,.18,.21),vec3(.32,.225,.135),stone.g);
    return rock * stone.r * (.52+beam*max(0.,dot(sun,normal))) * (.62+.72*sand.a);
  }

  // Reset each advected patch while it has zero weight, bounding distortion
  // in shearing water without a visible jump or a single pulsing wave front.
  vec4 drift(vec2 p, vec2 dx, vec2 dy, vec2 velocity, float phase){
    vec2 t = fract(phase+vec2(0.,.5));
    vec4 a = textureGrad(waves,p-velocity*(t.x-.5),dx,dy);
    vec4 b = textureGrad(waves,p-velocity*(t.y-.5)+.37,dx,dy);
    vec2 blend = 1.-abs(2.*t-1.);
    blend = normalize(blend);
    return (a-.5)*blend.x+(b-.5)*blend.y;
  }

  // Oblique pixels cover longer stretches of the wave field. Move lost
  // normal variance into the reflected mip and the sun lobe together.
  float unresolvedWaves(float dist, float elevation){
    return smoothstep(280.,4200.,dist / max(.28,elevation));
  }

  vec4 surface(vec3 view, float dist, float depth, vec4 reach, float depthPixel, float grade, vec2 pDx, vec2 pDy, vec2 aDx, vec2 aDy){
    vec2 p = world.xz;
    vec2 velocity = channel.xy;
    float speed = length(velocity);
    float river = smoothstep(.03,.34,channel.w);
    float wake = max(0.,channel.w-.35);
    float mainStem = 1.-smoothstep(1.,1.4,abs(across.x));
    float shallow = 1.-smoothstep(.75,2.85,depth);
    float knots = length(wind)*1.94384;
    vec2 down = wind/max(.01,length(wind));
    vec4 swell = textureGrad(field,(p-windDrift*.17)*.024,pDx*.024,pDy*.024);
    // Long low-contrast wind lanes ride the current of air. A passing
    // gust roughens dark patches of the otherwise specular surface.
    vec2 q = p-windDrift*.074;
    vec2 stretch = vec2(.034,.0036);
    float lanes = sector<.01 ? textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b-.5
                : sector>.99 ? textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b-.5
                : mix(textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b,
                      textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b,sector)-.5;
    float gust = .65*(swell.b-.5)+.7*lanes+.42*(reach.b-.5);
    float breeze = smoothstep(.2,20.,knots*(1.+gust));
    float gale = smoothstep(13.,32.,knots);
    float energy = smoothstep(.02,.85,depth)*(1.-.34*river);
    float white = smoothstep(12.,19.,knots)*energy;
    vec4 train = ((.28*breeze+.37*gale)*energy>.001 || white>0.) ? breakersGrad(p,pDx,pDy) : vec4(0.);

    vec4 shoal = textureGrad(field,p/61.,pDx/61.,pDy/61.);
    float riffle = river*shallow*smoothstep(.34,.66,shoal.b+.65*wake)*smoothstep(.18,1.2,speed+wake);

    // Eddies roll the edge of the current into slower water. The shear
    // is strongest where a shallow bar drops away into a fast channel.
    float shear = river*min(1.,wake+smoothstep(.45,1.8,depth)*(1.-smoothstep(2.,4.,depth)));
    vec2 curl = (shoal.gr-.5)*vec2(-1.,1.);
    velocity += curl * shear * 1.22;
    float lateral = mix(across.y,across.x*62.,mainStem);
    float latDx = mix(aDx.y,aDx.x*62.,mainStem);
    float latDy = mix(aDy.y,aDy.x*62.,mainStem);
    // Recirculating pockets wind the silt line back on itself. Fade the
    // rotation to zero before each pocket's edge for a continuous flow map.
    float stream = 0.;
    vec4 standing = vec4(0.);
    if(river>0.){
      vec2 cell = vec2(lateral,p.y)*vec2(.043,.035)+.23*(reach.b-.5);
      vec3 spin = textureLod(field,(floor(cell)+.5)/37.,0.).rgb-.5;
      vec2 radius = fract(cell)-.5-.29*spin.rg;
      float turn = (1.-smoothstep(.0,.35,length(radius)))*spin.b*(7.+18.*shear);
      lateral += dot(radius,vec2(cos(turn)-1.,sin(turn)))*22.;
      lateral += (reach.b-.5)*10. + (shoal.b-.5)*3.1 + (swell.b-.5)*.74;
      lateral += shear * (shoal.r-.5)*1.3;
      // Stretch entrained silt and foam into ribbons. Each phase transports
      // the same pattern for several metres before fading, even in backflow.
      vec2 lane = vec2(lateral,p.y);
      vec2 t = fract(.086*time + vec2(0.,.5) + reach.b*.35);
      vec2 weight = normalize(1.-abs(2.*t-1.));
      vec2 transport = vec2(.27*curl.x*shear,velocity.y)/.086;
      vec2 threadScale = vec2(.056,.0082);
      vec2 uvA = (lane-transport*(t.x-.5))*threadScale;
      vec2 uvB = (lane-transport*(t.y-.5))*threadScale+.37;
      vec2 laneDx = vec2(latDx,pDx.y)*threadScale;
      vec2 laneDy = vec2(latDy,pDy.y)*threadScale;
      float thread = (textureGrad(field,uvA,laneDx,laneDy).b-.5)*weight.x
                   + (textureGrad(field,uvB,laneDx,laneDy).b-.5)*weight.y;
      stream = thread*river;
      // Shallow standing waves stay over the same gravel while the water
      // and broken crests slide over them.
      if(riffle>0.) standing = textureGrad(waves,vec2(lateral*.014,(p.y+shoal.b*3.)*.051),vec2(latDx*.014,pDx.y*.051),vec2(latDy*.014,pDy.y*.051))-.5;
    }
    float phase = time*.31 + reach.b*.48;
    vec4 wave, chop = vec4(0.);
    mat2 rot = mat2(.8,.6,-.6,.8);
    vec2 ripples = p-windDrift*.055;
    vec2 catspawUv = (p - vec2(time*.9, -time*.45)) * vec2(.0021, .0036) + (swell.rg - .5) * .16;
    float catspawField = textureGrad(field, catspawUv, pDx*vec2(.0021,.0036), pDy*vec2(.0021,.0036)).b;
    // Distinct katabatic air puffs carve glassy mirror-calm streaks beside
    // rippled wind-ruffled patches across alpine lakes.
    float catspaw = (1.-river)*smoothstep(.35,1.8,depth)
      * smoothstep(.42,.64,.5+.95*(catspawField-.5)+.42*(swell.b-.5)+.38*lanes);
    if(river>0.){
      wave = drift(ripples*.114,pDx*.114,pDy*.114,velocity*(.114/.31),phase);
      if(dist<1400.) chop = drift(rot*ripples*.53,(rot*pDx)*.53,(rot*pDy)*.53,rot*velocity*(.53/.31),phase+.27)*(1.-smoothstep(550.,1400.,dist));
    }else{
      // Three crossed anisotropic wave octaves keep open lakes visibly rippled
      // from close shoreline out to 1.8 km instead of flattening into plastic.
      vec2 lakeDriftA = vec2(time*.035, -time*.022);
      vec2 lakeDriftB = vec2(-time*.024, time*.031);
      vec2 broadScale = vec2(.028, .062);
      vec2 midScale = vec2(.095, .175);
      vec4 wBroad = textureGrad(waves,ripples*broadScale+lakeDriftA*.45,pDx*broadScale,pDy*broadScale)-.5;
      vec4 wMid = textureGrad(waves,(rot*ripples)*midScale+lakeDriftB,(rot*pDx)*midScale,(rot*pDy)*midScale)-.5;
      wave = wBroad*.64 + wMid*.58;
      if(dist<1400.) chop = (textureGrad(waves,(rot*ripples)*.46-lakeDriftA*1.6,(rot*pDx)*.46,(rot*pDy)*.46)-.5)*(1.-smoothstep(500.,1400.,dist));
    }
    vec4 capillary = dist<320.
      ? (textureGrad(waves,(p-windDrift*.028)*2.1+vec2(time*.07,-time*.05),pDx*2.1,pDy*2.1)-.5)*(1.-smoothstep(140.,320.,dist))
      : vec4(0.);
    vec2 tilt = (swell.rg-.5)*.088 + wave.rg*.235 + chop.rg*rot*.21 + capillary.rg*.145;
    tilt += .45*down*dot(tilt,down);
    tilt *= (.24 + .62*catspaw + breeze*(1.38+gust) + .36*speed + .58*riffle + .88*stream);
    tilt += standing.rg * riffle * .54;
    tilt += train.rg * (.28*breeze+.37*gale)*energy;
    float variance = unresolvedWaves(dist,abs(view.y));
    tilt *= 1.-.38*variance;
    vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
    float nv = clamp(dot(n,view),0.,1.);
    float fresnel = .0204+.9796*pow(1.-nv,5.);

    // Project the change in reflection direction through the cached mirror
    // camera so distant peaks slice into crisp horizontal ripple bands.
    vec3 reflected = reflect(-view,n);
    vec3 delta = reflected - vec3(-view.x,view.y,-view.z);
    vec4 offset = textureMatrix * vec4(delta.x,-delta.z,delta.y,0.);
    float lever = min(dist,260.)*.52 + max(0.,dist-260.)*.15;
    vec4 ray = mirror + offset * lever;
    vec2 uv = reproject(ray);
    float fast = smoothstep(.28,1.9,speed);
    float surfaceRough = clamp(.28*catspaw + .75*breeze + .70*riffle + .35*river*fast, 0., 1.);
    // Keep calm mirror lanes razor-sharp; blur only where catspaws, wind or
    // riffles genuinely scatter the reflected rays.
    float blur = .02 + .58*riffle + .82*breeze + .46*catspaw + .32*surfaceRough*smoothstep(60.,480.,dist) + .40*variance;
    vec3 rawSky = textureLod(tDiffuse,clamp(uv,.001,.999),blur).rgb;
    vec3 sky = rawSky * (1. - .12*catspaw*(1.-fresnel));

    // Snell's law at the air/water boundary. Approximate the local bottom
    // with a horizontal plane at the interpolated terrain depth.
    vec3 transmitted = refract(-view,n,1./1.333);
    float path = depth / max(.4,-transmitted.y);
    // Glacial flour stays in suspension across the whole channel, slack
    // margins included. Shallow fast riffles scour clearer so stones still read.
    float load = smoothstep(.0,.95,river*(.5+.5*fast+.28*stream));
    float riffleClear = 1.-.36*riffle*(1.-smoothstep(.12,1.3,depth));
    vec3 extinction = mix(vec3(.88,.66,.82),vec3(2.85,1.80,1.65),load)*riffleClear;
    vec3 transmission = exp(-extinction*path);
    float plume = smoothstep(.19,.79,.65*reach.b+.35*shoal.b+.55*stream+.12*wave.b);
    vec3 pool = mix(vec3(.006,.020,.030),vec3(.019,.044,.050),plume);
    vec3 flour = mix(vec3(.042,.098,.082),vec3(.122,.198,.156),plume);
    vec3 outwash = mix(vec3(.076,.106,.090),vec3(.168,.178,.152),plume);
    float grey = min(1.,.52*shallow+.40*(1.-mainStem));
    vec3 silt = mix(pool,mix(flour,outwash,grey),load);
    silt *= (.52+.48*beam)*(1.-.36*smoothstep(1.5,10.,depth));
    vec3 body = silt;
    if(depth<8. && max(transmission.r,max(transmission.g,transmission.b))>.008){
      // Wet stone at the toe of the bank, then fine sediment settles over
      // it in slack shallows. Silty water buries the stones sooner, and
      // fast riffles scour them clean.
      float shelf = (1.-smoothstep(.08,.52,grade))*(1.-fast);
      float sediment = .16 + .54*shelf*(1.-.6*load);
      float settle = smoothstep(.04-.5*depthPixel,sediment+.5*depthPixel,depth)*(1.-fast);
      vec3 sand = vec3(.235,.200,.118)*(.52+.48*beam);
      vec3 meanStone = vec3(.24,.20,.17)*.55*(.52+beam*max(0.,sun.y));
      vec3 bottom = mix(meanStone*.66,sand*(.78+.9*dot(meanStone,vec3(.3,.4,.3))),settle)*.98;
      if(dist<180.){
        vec2 bed = p + transmitted.xz*path;
        float caustic = 1.-smoothstep(.0,.075,abs(chop.b+wave.b*.64));
        vec3 stone = gravel(bed,pDx,pDy);
        vec3 nearBed = mix(stone*.66,sand*(.78+.9*dot(stone,vec3(.3,.4,.3))),settle)
                     * (.96 + .43*beam*caustic*smoothstep(.0,.42,depth)*(1.-.7*settle));
        bottom = mix(nearBed,bottom,smoothstep(120.,180.,dist));
      }
      body = mix(silt,bottom,transmission);
    }

    // A narrow glint on resolved waves pairs with a broader sheen as slopes fall below a pixel.
    vec3 halfDir = normalize(sun+view);
    float nh = clamp(dot(n,halfDir),0.,1.);
    float rough = .012 + (.018+.056*breeze+.016*catspaw)*smoothstep(6.,110.,dist) + .016*riffle + .038*variance;
    float a2 = rough*rough;
    float d = 1.-nh*nh*(1.-a2);
    float distribution = a2 / (3.14159*d*d);
    float rSpark = max(.008, rough*.45);
    float s2 = rSpark*rSpark;
    float ds = 1.-nh*nh*(1.-s2);
    float sparkle = s2 / (3.14159*ds*ds) * .35 * (1.-.75*variance);
    float sunF = .0204+.9796*pow(1.-clamp(dot(view,halfDir),0.,1.),5.);
    float glint = (distribution + sparkle)*sunF / (4.*max(.08,nv));
    vec3 water = mix(body,sky,fresnel) + vec3(1.,.78,.52)*glint*beam*direct*smoothstep(.0,.18,sun.y);

    // Patches of entrained air break on shoals, then thin into bubble trails.
    float bank = 1.-smoothstep(.016,.132+.5*depthPixel,depth+.12*wave.b+.04*chop.b);
    // Mip-filtered noise drifts to its mean with distance. Widen every foam
    // threshold so distant riffles keep their partial coverage instead of
    // thresholding into solid white slashes.
    float far = .16*smoothstep(25.,420.,dist);
    // Riffle foam clumps behind individual boulders and bars, elongated along flow.
    float clump = smoothstep(.38-far,.58+far,.5+1.15*(shoal.r-.5)+.75*(reach.g-.5)+.42*(stream-.14));
    // Only waves or current wash foam onto a bank. Still water meets the
    // shore with no white rim. Current piles it only against the same bars.
    float wash = smoothstep(9.,24.,knots)*(.55+.45*breeze) + .5*river*fast*clump;
    float broken = .8*wave.b+.67*chop.b+.15*chop.a+.52*(swell.b-.5);
    float bubbles = .28*capillary.b+.25*capillary.a;
    float crest = smoothstep(.15,.34,broken+bubbles);
    float foam = smoothstep(.21-far,.54+far,broken+bubbles+.19*bank+.12*riffle);
    foam = mix(foam,crest,.15);
    float seam = smoothstep(.166-far,.305+far,stream+.28*(swell.b-.5)) * min(1.,fast+shear);
    float froth = smoothstep(.17-far,.39+far,standing.b+.21*standing.g+.36*broken);
    float line = 1.-smoothstep(.006,.045+far,abs(stream-.162));
    float trail = smoothstep(-.065,.35,broken+bubbles+.61*(swell.b-.5));
    float churn = riffle*clump;
    float air = foam*min(1.,bank*min(1.,wash)+.67*churn)*.71 + froth*churn*.79;
    air += trail*(.20*seam+.34*line*(.16*fast+shear));
    air += churn * smoothstep(.09-far,.31+far,standing.b+.34*broken+.19*stream)*.76;
    // Foam left behind a breaking front is transported at a fraction
    // of its phase speed. Sample older crest positions in the moving
    // water frame, fading them into streaks between successive breaks.
    if(white>0.){
      float threshold = .33-.077*gale;
      float steep = train.b+.34*train.g+.51*gust;
      float cap = smoothstep(threshold-.055,threshold+.054,steep+.17*broken);
      vec2 slip = wind*.19-velocity;
      // Two overlapping generations of bubbles. Between births the
      // age term cancels wave travel, leaving the foam to drift at 5%
      // of wind speed plus current. Reset only when fully dissolved.
      vec2 age = fract(time*.39 + vec2(.0,.5)+.31*reach.b);
      vec2 opacity = smoothstep(vec2(.0),vec2(.12),age)*(1.-age);
      vec2 old = vec2(breakersGrad(p+slip*(age.x/.39),pDx,pDy).b,breakersGrad(p+slip*(age.y/.39),pDx,pDy).b);
      float residue = dot(opacity,smoothstep(vec2(threshold-.07),vec2(threshold+.06),old+.48*gust));
      float lace = clamp(.45+broken+bubbles+.9*lanes,.05,1.);
      air += white*(.82*cap+residue*lace*.61+smoothstep(.08,.31,lanes)*.21*gale);
    }
    float windGain = 1.+breeze*(.48*lanes+.21*gust);
    water *= windGain;
    float foamCover = min(1.,air);
    water = mix(water,vec3(.79,.85,.83)*(.61+.39*beam),foamCover);
    // Restore only unmodulated reflected radiance so surface-local wind and
    // catspaw contrast attenuate cleanly with foreground fog transmittance.
    wxReflW = fresnel*(1.-foamCover);
    wxReflCol = rawSky;
    // Keep the zero crossing fixed, including dry fragments passing a
    // quantized depth test. Water is fully opaque before the bed LOD cut.
    float edge = min(.17,.068+.5*depthPixel);
    float ripple = clamp(.055*chop.b+.074*wave.b,-.06,.06);
    float opacity = smoothstep(.0,edge,depth+min(1.,depth/.068)*ripple);
    return vec4(water,opacity);
  }

  void main(){
    beam = direct;
    wxReflW = 0.;
    wxReflCol = vec3(0.);
    #ifdef WX_CLOUD_LIGHT
      beam *= wxDirect(world);
    #endif
    vec3 eye = cameraPosition-world;
    float dist = length(eye);
    float depth = channel.z;
    // Derive the bed slope in world space so rotating the camera does
    // not change the sediment band. Take derivatives before branching.
    vec3 bedPoint = vec3(world.x,world.y-depth,world.z);
    vec3 face = cross(dFdx(bedPoint),dFdy(bedPoint));
    float grade = length(face.xz) / max(.000001,abs(face.y));
    float depthPixel = min(.6,fwidth(depth));
    vec2 pDx = dFdx(world.xz), pDy = dFdy(world.xz);
    vec2 aDx = dFdx(across), aDy = dFdy(across);
    vec4 reach = texture2D(field,world.xz/156.);
    vec4 color;
    if(channel.w<0.){
      float wet = 1.-smoothstep(.02,.46+min(.02,.5*depthPixel),world.y+.34*(reach.b-.5));
      vec3 shore = gravel(world.xz,pDx,pDy)*mix(1.43,.74,wet);
      color = vec4(shore,wet*smoothstep(-.18,-.02,world.y)*(1.-smoothstep(16.,64.,dist)));
    }else{
      color = surface(eye/max(.001,dist),dist,max(0.,depth),reach,depthPixel,grade,pDx,pDy,aDx,aDy);
    }
    gl_FragColor = color;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
