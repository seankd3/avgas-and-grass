import { localWind, windSea } from './wind'
import { reflectionUV } from '../../render/reflection'

export const vertexShader = /* glsl */ `
  uniform mat4 textureMatrix;
  attribute vec4 flow;
  attribute float response;
  uniform float stageM;
  uniform bool freeze;
  varying float frozen, stage;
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
    frozen = freeze && response < 0. ? 1. : 0.;
    stage = max(0.,response) * stageM;
    if(flow.w>=0.) world.y += stage;
    // Displace only the near, two-metre grid. Keep the LOD seam and
    // the exact shoreline flat, including the submerged gravel decal.
    float lift = smoothstep(3.,16.,length(wind))*smoothstep(.25,1.6,flow.z+stage)
               * (1.-smoothstep(20.,39.,distance(position,cameraPosition)));
    if(flow.w>=0. && frozen==0. && lift>0.) world.y += breakers(position.xz).b * lift * .88;
    // Reflector has local +Z up, terrain patches have world +Y up.
    mirror = textureMatrix * vec4(position.x,-position.z,position.y+stage,1.);
    channel = flow;
    channel.z += stage;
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

  varying float frozen, stage;
  uniform vec2 submergedSite;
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

  // Exact unpolarized dielectric Fresnel (n = 1.333) with shallow shoreline
  // thin-film clarity so wet cobbles read cleanly right to the water's edge.
  float filmFresnel(float nv, float path){
    float t = sqrt(.43722 + .56278 * nv * nv);
    float rs = (nv - 1.333 * t) / (nv + 1.333 * t);
    float rp = (t - 1.333 * nv) / (t + 1.333 * nv);
    return .5 * (rs * rs + rp * rp) * (.43 + .57 * smoothstep(.0, .13, path));
  }

  // Receiver-space Jacobian caustics (adapted from Sierra Water, MIT).
  // Projects the refracted solar ray to the wave surface and differentiates
  // the wave slope field via explicit textureGrad so shallow pebbles catch
  // crisp sunlit caustic filaments that soften naturally with depth and range.
  float bedCaustic(vec2 bed, float depth, float invCosSun, vec2 pDx, vec2 pDy, float force, float dist){
    float visible = smoothstep(.025, .28, depth) * (1. - smoothstep(1.9, 4.6, depth))
                  * (1. - smoothstep(140., 310., dist));
    if(visible <= .005 || force <= .01) return 1.;
    vec2 r = .7502 * sun.xz * invCosSun;
    vec2 entry = bed + r * depth;
    float freq = .19;
    vec2 driftUv = -windDrift * .042 * freq + vec2(time * .026, -time * .019);
    vec2 q = entry * freq + driftUv;
    vec2 dx = pDx * freq, dy = pDy * freq;
    float span = (.075 + .018 * min(2.2, depth)) * freq;
    vec2 cx = (textureGrad(waves, q + vec2(span, 0.), dx, dy).rg - textureGrad(waves, q - vec2(span, 0.), dx, dy).rg);
    vec2 cz = (textureGrad(waves, q + vec2(0., span), dx, dy).rg - textureGrad(waves, q - vec2(0., span), dx, dy).rg);
    float travel = .42 * force * min(depth, 1.8) * (1. - .7502 * sun.y * invCosSun);
    float power = .5 * travel / max(.001, span / freq);
    vec2 a = power * (cx + r * dot(cx, r));
    vec2 b = power * (cz + r * dot(cz, r));
    float trace = a.x + b.y;
    float J = 1. - trace + a.x * b.y - a.y * b.x;
    float strain = dot(a, a) + dot(b, b);
    float stretch = 2. - 2. * trace + strain;
    float pixel = sqrt(max(dot(pDx, pDx), dot(pDy, pDy)));
    float scatter = .22 + .07 * clamp(log2(max(1., pixel * 4.)), 0., 3.);
    float v = scatter * scatter;
    float fold = v / (v * (stretch + v + .42) + J * J) - v / (v * (2.42 + v) + 1.);
    float diffuse = trace * inversesqrt(1. + trace * trace);
    float local = clamp(1. + .46 * diffuse + 2.1 * fold, .45, 2.35);
    return mix(1., local, visible);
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
    vec4 capillary = dist<360.
      ? (textureGrad(waves,(p-windDrift*.028)*2.1+vec2(time*.07,-time*.05),pDx*2.1,pDy*2.1)-.5)*(1.-smoothstep(160.,360.,dist))
      : vec4(0.);
    vec2 tilt = (swell.rg-.5)*.088 + wave.rg*.235 + chop.rg*rot*.21 + capillary.rg*.16;
    tilt += .45*down*dot(tilt,down);
    float waveActivity = .26 + .64*catspaw + breeze*(1.38+gust) + .36*speed + .58*riffle + .88*stream;
    tilt *= waveActivity;
    tilt += standing.rg * riffle * .54;
    tilt += train.rg * (.28*breeze+.37*gale)*energy;
    float variance = unresolvedWaves(dist,abs(view.y));
    tilt *= 1.-.38*variance;
    vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
    float nv = clamp(dot(n,view),0.,1.);

    // Snell's law at the air/water boundary. Compute return path early so
    // exact dielectric Fresnel can taper cleanly over shallow shorelines.
    vec3 transmitted = refract(-view,n,1./1.333);
    float path = depth / max(.4,-transmitted.y);
    float fresnel = filmFresnel(nv, path);

    // Project the change in reflection direction through the cached mirror
    // camera with a smooth rounded horizon clamp and wave-trough darkening.
    vec3 reflected = reflect(-view,n);
    float knee = max(0., .016 - abs(reflected.y - .007));
    vec3 upward = vec3(reflected.x, max(reflected.y, .007) + 15.625 * knee * knee, reflected.z);
    vec3 delta = upward - vec3(-view.x,view.y,-view.z);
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
    float escape = smoothstep(-.067,.072,reflected.y);
    vec3 sky = rawSky * (.56 + .44*escape) * (1. - .12*catspaw*(1.-fresnel));

    // Two-leg spectral Beer-Lambert optics (adapted from Sierra Water, MIT):
    // clear alpine lakes absorb red twice as fast as green/blue, revealing
    // sunlit cobbles in emerald shallows before deepening into cobalt basins,
    // while glacial rivers retain milky turquoise suspended rock flour.
    float load = smoothstep(.0,.95,river*(.5+.5*fast+.28*stream));
    float riffleClear = 1.-.36*riffle*(1.-smoothstep(.12,1.3,depth));
    // Exact inverse transmitted solar cosine 1 / cos(theta_t) for n = 1.333.
    float invCosSun = inversesqrt(.43722 + .56278 * sun.y * sun.y);
    float clearSun = clamp(beam * direct, 0., 1.);
    float downPath = min(path * 1.95, depth * mix(1.193, invCosSun, clearSun));
    vec3 extinction = mix(vec3(.723,.377,.344), vec3(2.85,1.80,1.65), load) * riffleClear;
    vec3 transmission = exp(-extinction * (path + downPath));
    vec3 veil = 1. - exp(-extinction * path);
    float plume = smoothstep(.19,.79,.65*reach.b+.35*shoal.b+.55*stream+.12*wave.b);
    vec3 emerald = vec3(.0032,.0195,.0175) + vec3(.009,.026,.019)*exp(-.85*depth);
    float openLake = (1.-load)*smoothstep(.35,1.9,depth);
    float sunward = clamp(.66 + 1.65*dot(n.xz, sun.xz), .22, 1.24);
    float aperture = .18 + .82*smoothstep(.065,.52,nv);
    vec3 basin = (vec3(.0024,.0165,.015) + vec3(.0035,.013,.009)*clearSun*sunward) * (.32 + .78*aperture)
               + vec3(.0075,.026,.056) * aperture * (.35 + .65*clearSun);
    vec3 pool = emerald * mix(vec3(.22,.32,.40), vec3(1.,1.05,.98), clearSun) + basin * openLake;
    vec3 flour = mix(vec3(.042,.098,.082),vec3(.122,.198,.156),plume);
    vec3 outwash = mix(vec3(.076,.106,.090),vec3(.168,.178,.152),plume);
    float grey = min(1.,.52*shallow+.40*(1.-mainStem));
    vec3 riverBody = mix(flour,outwash,grey) * (.52+.48*beam)*(1.-.36*smoothstep(1.5,10.,depth));
    vec3 silt = mix(pool, riverBody, load);
    vec3 body = silt * mix(veil, vec3(1.), load * .72);
    if(depth<9. && max(transmission.r,max(transmission.g,transmission.b))>.008){
      // Wet stone at the toe of the bank, then fine sediment settles over
      // it in slack shallows. Silty water buries the stones sooner, and
      // fast riffles scour them clean.
      float shelf = (1.-smoothstep(.08,.52,grade))*(1.-fast);
      float sediment = .16 + .54*shelf*(1.-.6*load);
      float settle = smoothstep(.04-.5*depthPixel,sediment+.5*depthPixel,depth)*(1.-fast);
      vec3 sand = vec3(.235,.200,.118)*(.52+.48*beam);
      vec3 meanStone = vec3(.24,.20,.17)*.55*(.52+beam*max(0.,sun.y));
      vec3 bottom = mix(meanStone*.72,sand*(.78+.9*dot(meanStone,vec3(.3,.4,.3))),settle)*.98;
      if(dist<320.){
        vec2 bed = p + transmitted.xz*path;
        float caustic = clearSun > .05 ? bedCaustic(bed, depth, invCosSun, pDx, pDy, min(1.3, waveActivity), dist) : 1.;
        vec3 stone = gravel(bed,pDx,pDy);
        vec3 nearBed = mix(stone*.74,sand*(.78+.9*dot(stone,vec3(.3,.4,.3))),settle)
                     * mix(1., caustic, 1. - .55*settle);
        bottom = mix(nearBed,bottom,smoothstep(210.,320.,dist));
      }
      float emerge = mix(.82, 1., load);
      body += bottom * vec3(1.02,1.015,.955) * transmission * emerge;
    }

    // Finite solar disk + wind-aligned anisotropic GGX + sparkling short-facet
    // sun glitter + low-sun golden horizon arc (adapted from Sierra Water, MIT).
    float nl = clamp(dot(n,sun),0.,1.);
    float ldotr = clamp(dot(reflected,sun),0.,1.);
    vec3 toRay = reflected - sun*ldotr;
    vec3 closest = normalize(sun + toRay * min(1., .00465 * inversesqrt(max(1e-6, dot(toRay, toRay)))));
    vec3 halfDir = normalize(view + closest);
    float nh = clamp(dot(n,halfDir),0.,1.);
    float hv = clamp(dot(halfDir,view),0.,1.);
    float area = abs(pDx.x * pDy.y - pDx.y * pDy.x);
    float subVar = min(.0034, .0006 * area * waveActivity);
    float rough = .010 + (.016+.052*breeze+.016*catspaw)*smoothstep(6.,110.,dist) + .016*riffle + .034*variance;
    float aa = rough*rough + subVar;
    float aniso = 1. + .22*(1.-river)*min(1., breeze + .35*catspaw);
    vec3 wTan = normalize(vec3(down.x, 0., down.y) - n * dot(vec3(down.x, 0., down.y), n) + vec3(1e-4, 0., 0.));
    float alongH = dot(wTan, halfDir);
    float resid = max(0., 1. - nh*nh);
    float along2 = min(resid, alongH*alongH);
    float dn = along2/aniso + (resid - along2)*aniso + nh*nh*aa;
    float distribution = aa / (3.14159265 * dn * dn);
    float sunF = .0204 + .9796 * pow(1. - hv, 5.);
    float mask = smoothstep(.001, .09, nl) * smoothstep(.0, .045, nv);
    float glint = min(24., distribution * sunF * mask / (4. * max(.12, nv)));

    // Sparkling short-facet flash population across rippled water near the sun path.
    float flashes = 0.;
    float glitterAct = (1.-.55*river) * min(1., .32 + breeze + .65*catspaw) * (1. - smoothstep(.08, .48, surfaceRough));
    if(glitterAct > .005 && view.y > .04 && view.y < .72 && dist < 1800.){
      const mat2 gCoord = mat2(.8936473, -.8258702, .6769428, .7324977);
      const mat2 gTurn = mat2(.73441, -.67871, .67871, .73441);
      vec2 gUv = gCoord * (p - windDrift * .032) / 2.6 + vec2(time * .042, -time * .028);
      vec4 facets = textureGrad(waves, gUv, gCoord * pDx / 2.6, gCoord * pDy / 2.6) - .5;
      vec2 rip = (facets.rg * gTurn) * (1.85 * min(1.15, .45 + breeze + .5*catspaw));
      vec3 facetN = normalize(n + vec3(rip.x, 0., rip.y));
      float align = clamp(dot(facetN, halfDir), 0., 1.);
      float aa2 = .0016 + min(.0065, area * .55);
      float spot = aa2 / (aa2 + max(0., 1. - align*align));
      float exposed = smoothstep(.01, .12, dot(facetN, sun)) * smoothstep(.04, .16, dot(facetN, view));
      float gWeight = smoothstep(.04, .20, view.y) * (1. - smoothstep(.42, .72, view.y)) * (1. - smoothstep(750., 1800., dist));
      flashes = glitterAct * gWeight * exposed * (.0011 * min(14., 95.*sunF) / aa2) * spot * spot;
    }

    // Golden-hour solar sky-arc ribbon when the sun sits low near the horizon.
    float spread = 1. - smoothstep(.18, .44, sun.y);
    float arcHaze = 0.;
    if(spread > .01){
      float phi = clamp(dot(normalize(upward.xz + 1e-5), normalize(sun.xz + 1e-5)), 0., 1.);
      float elev = upward.y - .60 * sun.y;
      float band = exp2(log2(max(1e-5, phi)) * 38. - 1.4427 * elev * elev * 140.);
      arcHaze = band * (fresnel * 1.45 + .02) * spread * smoothstep(-.02, .12, upward.y);
    }

    glint += flashes;
    vec3 sunTint = mix(vec3(1., .94, .86), vec3(1., .56, .24), spread * .78);
    vec3 water = mix(body,sky,fresnel) + sunTint * (glint*beam*direct + arcHaze * (.45 + .55*beam) * direct) * smoothstep(.0,.14,sun.y);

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
    // The usual bed is procedural. Near a real submerged hull, admit the
    // opaque pass along the transmitted ray, fading to full reflection at
    // grazing angles. The canopy and wing stand about 1.5 m above the bed.
    float rangeToHull = length(p-submergedSite);
    if(rangeToHull < 13.){
      float hullPath = max(.12,depth-1.5)/max(.4,-transmitted.y);
      vec3 hullTrans = exp(-extinction*(hullPath+max(.12,depth-1.5)*invCosSun));
      opacity *= 1.-(1.-smoothstep(7.,13.,rangeToHull))*(1.-fresnel)*hullTrans.b;
    }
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
      float wet = 1.-smoothstep(.02,.46+min(.02,.5*depthPixel),world.y-stage+.34*(reach.b-.5));
      vec3 shore = gravel(world.xz,pDx,pDy)*mix(1.43,.74,wet);
      color = vec4(shore,wet*smoothstep(-.18,-.02,world.y-stage)*(1.-smoothstep(16.,64.,dist)));
    }else if(frozen>.5){
      vec3 frost = mix(vec3(.24,.37,.43),vec3(.63,.74,.77),smoothstep(.27,.72,reach.r));
      color = vec4(frost*(.47+.53*beam),smoothstep(0.,.06,depth));
    }else{
      color = surface(eye/max(.001,dist),dist,max(0.,depth),reach,depthPixel,grade,pDx,pDy,aDx,aDy);
    }
    gl_FragColor = color;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
