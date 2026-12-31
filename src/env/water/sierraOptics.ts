// Sierra Water v1.2.0, Rehan and contributors (MIT, see CREDITS.md).
import * as T from 'three'
import { clamp, smooth } from '../../land'
import { periods } from './sierraSpectrum'
import type { WaterSettings } from './sierraControls'

export const absorption = [0.298, 0.058, 0.044] as const
export const beamLoss = 0.22,
  diffuseLoss = 0.03

export function refractedSun(out: T.Vector4, light: T.Vector3) {
  const n = 1.333
  const y = Math.sqrt(1 - (1 - light.y * light.y) / (n * n))
  return out.set(light.x / n, y, light.z / n, light.y / y)
}

export function airWaterSun(out: T.Vector4, sunY: number, warm = 0, storm = 0, haze = 1) {
  const v = clamp(sunY),
    n = 1.333,
    t = Math.sqrt(1 - (1 - v * v) / (n * n))
  const s = (v - n * t) / (v + n * t),
    p = (t - n * v) / (t + n * v)
  const morning = (1 - smooth(0.27, 0.45, v)) * (1 - 0.82 * warm) * (1 - storm) * clamp(haze)
  return out.set(1 / t, 0.5 * (s * s + p * p), morning, 1 - storm)
}

// Tint only the water. The live sun still drives refraction and the mirror.
export function waterLight(
  settings: Readonly<WaterSettings>,
  sun: T.Vector3,
  storm: number,
  climate: T.Vector4,
  sunWater: T.Vector4,
  bedSun: T.Vector4,
) {
  const { light, clarity, polar } = settings
  const warm =
    light === 'auto' ? 1 - smooth(0.12, 0.44, sun.y) : light === 'dusk' ? 1 : light === 'morning' ? 0.32 : 0
  climate.set(warm, storm, clarity / 100, Number(polar))
  airWaterSun(sunWater, sun.y, warm, storm)
  if (light !== 'auto') sunWater.z = (light === 'morning' ? 1 : light === 'dusk' ? 0.65 : 0) * (1 - storm)
  refractedSun(bedSun, sun)
}

export const sierraOptics = /* glsl */ `
  uniform vec4 sunWater, bedSun, climate;
  uniform sampler2D windMap;
  uniform float discharge, windScale, headSea;
  const vec2 wavelength = vec2(${periods.join(',')});
  const vec3 lakeAbsorption = vec3(${absorption.join(',')});
  const vec3 lakeExtinction = lakeAbsorption + ${beamLoss};
  vec3 lakeOpticalDepth(float path, float incoming, float drop){
    return (lakeAbsorption*(path+incoming)+${beamLoss}*path+${diffuseLoss}*drop)/climate.z;
  }

  // Optical depth of a column of this water, looking down path with the
  // light coming in over incoming. The bed and anything above it share it.
  vec3 columnLoss(float path, float incoming, float drop, float load, float tannin, vec3 flourLoss){
    return mix(lakeOpticalDepth(path,incoming,drop)+vec3(.03,.085,.24)*tannin*(path+incoming)/climate.z,
               flourLoss*(path+incoming),load);
  }

  // Fast water entrains flour only where the catchment supplies it.
  // Surveyed mountain tributaries run clear even at the same velocity.
  float flourLoad(float river, float tributary, float speed, float stream){
    float suspension = .22+.69*smoothstep(.18,2.6,speed)+.24*stream;
    return river*(1.-.97*tributary)*clamp(suspension,0.,1.);
  }

  // Suspended fines settle out of deep slow pools. Preserve the denser
  // streaks fed by upstream gravel bars, especially in faster water.
  float suspendedFraction(float depth, float speed, float plume){
    float flush = smoothstep(.45,3.1,speed);
    float settling = (.69-.24*flush)*(1.-.72*plume);
    return 1.-smoothstep(1.5,10.5,depth)*settling;
  }

  // Broad backward lobe of a Mie approximation. The incoming
  // ray travels opposite bedSun and the exit ray opposite transmitted.
  float flourScatter(float cosine){
    const float g = -.32;
    float d = 1.+g*g-2.*g*clamp(cosine,-1.,1.);
    return (1.-g*g)*inversesqrt(d*d*d);
  }

  // The long and short fields share the FFT clock, but have distinct periods.
  // Always anchor phase in world metres. Wind reversals blend seed populations
  // instead of rotating the texture around the origin of the 44 km map.
  vec2 surfaceWind(vec2 p, vec2 dx, vec2 dy, float side, float dist, float force, float gust, float open, vec2 swell, out vec2 longSlope){
    longSlope = swell;
    if(force <= .001) return longSlope;
    float nearWater = 1.-smoothstep(20.,68.,dist);
    float scale = float(textureSize(windMap,0).x)/wavelength.x;
    float lod = .5*log2(max(1.,scale*scale*max(dot(dx,dx),dot(dy,dy))));
    vec2 macro = side<1.2 ? textureLod(windMap,p/wavelength.x,max(.55*nearWater,lod)).rg-.5 : vec2(0.);
    // From afar one print of the waves would show in rows. Lay a longer one
    // across it, and let both go as they shrink to a few pixels.
    float woven = smoothstep(.10,.45,side);
    if(woven>0. && side<1.2){
      const mat2 across = mat2(.0154,.0056,-.0056,.0154);
      macro = mix(macro,.75*(macro+textureLod(windMap,across*p,max(0.,lod-1.2)).rg-.5),woven);
      macro *= 1.-smoothstep(.35,1.2,side);
    }
    vec2 q = p + .16*macro;
    float shortWaves = 1.-smoothstep(.4,1.2,side);
    vec2 micro = vec2(0.);
    if(shortWaves>0.) micro = shortWaves*(textureGrad(windMap,q/wavelength.y,dx/wavelength.y,dy/wavelength.y).ba-.5);
    vec2 fine = vec2(0.);
    if(dist < 160.){
      const mat2 rotation = mat2(.891,.454,-.454,.891)/.962;
      fine = (textureGrad(windMap,rotation*(q+.061*micro),rotation*dx,rotation*dy).ba-.5)*rotation
           * (1.-smoothstep(75.,160.,dist));
    }
    const mat2 chop = mat2(.2079,.9781,-.9781,.2079);
    const mat2 chart = chop*mat2(2.3,0.,1.32,1.24)/${periods[0]};
    vec4 crossing = vec4(0.);
    if(shortWaves>0.) crossing = shortWaves*(textureGrad(windMap,chart*(q+.124*micro+.016*fine),chart*dx,chart*dy)-.5);
    // Exposed shoulders catch short ripples. The lee stays reflective.
    float facing = (1.-2.*headSea)*dot(macro,vec2(.46,.89));
    // On open water the shoulders are those of the drawn waves.
    if(open>0.) facing = mix(facing,2.2*dot(swell,wind)*inversesqrt(max(1.,dot(wind,wind))),open);
    float cap = smoothstep(-.036,.044,.114*facing);
    float shortEnergy = (.754+.57*smoothstep(-.22,.28,gust))*mix(1.,.10+.94*cap*cap,.79*nearWater);
    vec2 primary = macro*(.533+.19*nearWater);
    primary += nearWater*((crossing.rg*chop)*vec2(.556,.39)-.449*primary);
    // The long band gives way to the waves this water has room for.
    primary = primary*(force*(1.-open))+swell;
    longSlope = primary+.14*micro*force;
    vec2 ripples = (.468*(micro+.802*(crossing.ba*chop))+.456*fine)*.855;
    ripples *= 1.+smoothstep(.0114,.0324,dot(ripples,ripples))*vec2(.13,.31);
    return primary+shortEnergy*ripples*force;
  }

  vec2 focusProjection(vec2 n,vec2 r){return n+r*dot(n,r);}
  // Receiver gradients come from the intact pixel quad in main().
  float bedFocus(vec2 p,float h,float force,float directLight,vec2 pDx,vec2 pDy,vec2 depthGrad){
    float invPeriod=1./wavelength.y;
    vec3 L=sun;
    float invCos=.7502*sunWater.x;
    vec2 r=L.xz*invCos;
    vec2 px=pDx*invPeriod,pz=pDy*invPeriod;
    float hx=depthGrad.x*invPeriod,hz=depthGrad.y*invPeriod;
    vec2 dx=px+hx*r,dz=pz+hz*r;
    // Account for the orientation of the bed. On a steep back slope
    // a bright filament otherwise stretches along the entire rock face.
    float areaXZ=px.x*pz.y-px.y*pz.x;
    float footprint=dx.x*dz.y-dx.y*dz.x;
    vec2 rise=px*hz-pz*hx;
    float cosine=sign(areaXZ)*footprint*inversesqrt(max(1.e-21,areaXZ*areaXZ+dot(rise,rise)));
    float pixel=max(dot(dx,dx),dot(dz,dz));
    float n=float(textureSize(windMap,0).x);
    float lod=max(0.,.5*log2(max(.001,n*n*pixel)));
    float visible=directLight*smoothstep(.115,.77,cosine)*smoothstep(.023,.309,h)*(1.-smoothstep(1.92,4.78,h))
                 *(1.-smoothstep(.4,2.86,lod));
    vec2 still=p+r*h;
    if(visible<.002||force<=0.)return 1.;
    // The FFT encodes slopes at 2.2 times their physical scale. Resolve
    // most of that energy and leave the capillary tail to diffuse light.
    float strength=.412*force;
    float travel=strength*min(h,1.63)*(1.-L.y*invCos);
    // Find the source of the ray arriving at p. The long wave steers
    // the path. Transport the short band by the same drift as surfaceWind
    // and limit its fixed-point correction near folds to about 4 cm.
    vec2 m=textureLod(windMap,still/wavelength.x,max(0.,lod-1.98)).rg-.5;
    vec2 slow=travel*focusProjection(m,r);
    vec2 q=still+slow+.16*m;
    vec2 n0=textureLod(windMap,q*invPeriod,lod).ba-.5;
    vec2 shift=travel*focusProjection(n0,r);
    vec2 fast=.545*shift*inversesqrt(1.+164.*dot(shift,shift));
    q=(q+fast)*invPeriod;
    // Centred differences about the source. Increase the illuminated
    // footprint with depth to damp flicker from unresolved short waves.
    float span=.058+.011*min(2.,h);
    vec2 e=vec2(span*invPeriod,0.);
    vec2 x=textureLod(windMap,q+e,lod).ba-textureLod(windMap,q-e,lod).ba;
    vec2 z=textureLod(windMap,q+e.yx,lod).ba-textureLod(windMap,q-e.yx,lod).ba;
    float power=.5*travel/span;
    vec2 a=power*focusProjection(x,r),b=power*focusProjection(z,r);
    // A sloping interface changes both the incident flux and the drop
    // to the bed. Retain the resolved part of that first-order tilt.
    vec2 N=.425*strength*(m+n0);
    a-=r*N.x;
    b-=r*N.y;
    float trace=a.x+b.y;
    float J=1.-trace+a.x*b.y-a.y*b.x;
    float flux=1.+clamp(dot(N,L.xz)/max(.25,L.y),-.4,.47);
    float strain=dot(a,a)+dot(b,b);
    float stretch=2.-2.*trace+strain;
    // For the projected patch A = I - [a,b], regularise the focal
    // area with det(A^T A + variance I). A stretched fold is dimmer
    // than a point focus. Subtract the flat response and bound the
    // peak for the single resolved path, even when both axes collapse.
    float scatter=.176+.052*lod;
    float variance=scatter*scatter;

    float fold=variance/(variance*(stretch+variance+.42)+J*J)
              -variance/(variance*(2.42+variance)+1.);
    float diffuse=trace*inversesqrt(1.+trace*trace);
    float local=1.+.515*diffuse+2.22*fold;
    return mix(1.,flux*local,visible);
  }

  float waterClamp(float x){return clamp(x,0.,1.);}
  float filmFresnel(vec3 V,vec3 N,float path){
    // Average the squared amplitudes of the perpendicular and parallel
    // polarizations. v is the cosine of the incident angle in air.
    float v=waterClamp(dot(V,N));
    float t=sqrt(.43722+.56278*v*v);
    float rs=(v-1.333*t)/(v+1.333*t);
    float rp=(t-1.333*v)/(t+1.333*v);
    float f=.5*(rs*rs+rp*rp);
    if(climate.w>.5){
      // Project the camera's vertical analyser into the transverse plane.
      // Its alignment with the s basis varies across a wide lens and
      // from facet to facet. Preserve 6% of the unfiltered signal.
      vec3 up=vec3(viewMatrix[0].y,viewMatrix[1].y,viewMatrix[2].y);
      vec3 analyser=up-V*dot(V,up);
      vec3 perpendicular=cross(V,N);
      float a=dot(analyser,perpendicular);
      float s2=waterClamp(a*a/max(1.e-6,dot(analyser,analyser)*dot(perpendicular,perpendicular)));
      f=mix(f,mix(rp*rp,rs*rs,s2),.94);
    }
    return f*(.43+.57*smoothstep(.0,.13,path));
  }

  vec3 dropHash(vec2 cell, float beat){
    uvec3 q = uvec3(ivec3(cell,beat))*uvec3(1597334677u,3812015801u,2798796415u);
    uint h = (q.x^q.y^q.z)*1597334677u;
    h = (h^(h>>15u))*2246822519u;
    return vec3(h&1023u,(h>>10u)&1023u,(h>>20u)&1023u)/1023.;
  }
  // Sun on waves too small to see. A pixel holds few facets that face the sun,
  // so a few flash and most stay dark. share is how much of the glint's middle
  // is left here: far out the flashes are rare and stand alone. The mean is one.
  float sparkle(vec2 p, float size, float share){
    float level = log2(max(.02,size)), part = fract(level), sum = 0.;
    // The wider the pixel, the more of them it holds and the steadier it shines.
    float steep = mix(.84,.62,share)*(1.-.3*smoothstep(1.,6.,size));
    for(int k=0;k<2;k++){
      float octave = floor(level)+float(k);
      vec3 h = dropHash(floor(mat2(.766,.643,-.643,.766)*p*exp2(-octave)+7.*octave),octave);
      float phase = abs(2.*fract(h.x+time*(.05+.13*h.y))-1.);
      sum += (k==0 ? 1.-part : part)*pow(phase+.0015,-steep);
    }
    return (1.-steep)*sum;
  }

  // Reflect the finite solar disk in a rough interface. Include the
  // subpixel normal variance so highlights narrow continuously toward us.
  vec3 directSun(vec3 V,vec3 N,vec2 longSlope,float windForce,float lake,float rough,
                 float unseen,float arcFresnel,float sunRange,vec2 pixelX,vec2 pixelY){
    if(direct<=0.) return vec3(0.);
    float nv=waterClamp(dot(N,V));
    float nl=waterClamp(dot(N,sun));
    vec3 R=2.*nv*N-V;
    float ldotr=waterClamp(dot(R,sun));
    vec3 toRay=R-sun*ldotr;
    float s=.00465;
    vec3 closest=normalize(sun+toRay*min(1.,s*inversesqrt(max(.000001,dot(toRay,toRay)))));
    vec3 H=normalize(V+closest);
    // Short ripples ride on the drawn waves. Near the eye each one takes the sun
    // for itself, so the glint falls apart into them.
    // Once they are finer than a pixel only their spread and their sparkle are left.
    float area=abs(pixelX.x*pixelY.y-pixelX.y*pixelY.x);
    float span=sqrt(max(dot(pixelX,pixelX),dot(pixelY,pixelY))),side=area/max(.000001,span);
    float far=lake*smoothstep(.10,.5,side);
    float activity=lake*min(1.,windForce)*(1.-smoothstep(.06,.41,rough))*(1.-far);
    // Mild elongation along the channel keeps the sun in small,
    // broken groups on the flats. The columns scale the two world
    // axes by 1.217 and .997 before the fixed rotation.
    const mat2 turn=mat2(.73441,-.67871,.67871,.73441);
    const mat2 coord=mat2(.8936473,-.8258702,.6769428,.7324977);
    const float size=2.51;
    vec4 facets=vec4(0.);
    if(activity>.0001 && (sunRange<90. || V.y>.065 && V.y<.676)) facets=textureGrad(windMap,coord*world.xz/size,
                             coord*pixelX/size,coord*pixelY/size)-.5;
    vec2 rip=transpose(turn)*facets.ba;
    vec2 slope=rip*(2.82*min(windForce,1.13));
    vec3 facet=normalize(N+vec3(slope.x,0.,slope.y));
    vec3 seen=normalize(N+.55*activity*(1.-smoothstep(12.,90.,sunRange))*vec3(slope.x,0.,slope.y));
    float nh=waterClamp(dot(seen,H));
    float hv=waterClamp(dot(H,V));
    float fresnel=.0204+.9796*pow(1.-hv,5.);
    // Estimate unresolved slope variance from the pixel footprint.
    float aa=rough*rough+min(.0034,.0006*area*windForce)*(1.-far)+1.5*far*unseen;
    // Area-preserving anisotropic GGX. Align the longer unresolved slope
    // distribution with the short-band wind (0.26 rad from +z). Leave the
    // river's impact-driven foam isotropic. The width ratio is empirical.
    float ratio=1.+.208*lake*min(1.,windForce)*(1.-rough);
    vec3 tangent=vec3(.25708,0.,.96639);
    tangent-=dot(tangent,seen)*seen;
    float along=dot(tangent,H);
    float residual=max(0.,1.-nh*nh);
    float along2=min(residual,along*along/max(.001,dot(tangent,tangent)));
    float dn=along2/ratio+(residual-along2)*ratio+nh*nh*aa;
    float D=aa/(3.14159265*dn*dn);
    float mask = smoothstep(.001,.09,nl)*smoothstep(.0,.047,nv);
    float reflection=min(25.,D*fresnel*mix(mix(.238,.183,lake),.32,far)/max(.19,nv));
    if(far>0. && reflection>.0004) reflection*=mix(1.,sparkle(world.xz,pow(span,.6)*pow(side,.4),sqrt(aa/dn)),far);
    // Much of the reflected light at dusk comes from the arc of sky
    // immediately around the sun, broad across the horizon and narrow in
    // elevation. Keep this separate from the bright unscattered disk.
    float spread=max(sunWater.z,climate.x);
    // High sun needs none of the low sky terms.
    float close=smoothstep(.143,.34,V.y);
    float haze=0.,cluster=1.,fringe=0.,altitude=R.y;
    if(spread>0. && far<1.){
      vec3 source=R;
      float bank=0.,core=1.,halo=0.;
      if(lake>.0){
        // A long face redirects the solar arc and the many little
        // specular points riding it. Compute once per fragment using
        // the filtered slope. No second reflection render is involved.
        vec3 face=normalize(mix(vec3(0.,1.,0.)+vec3(longSlope.x,0.,longSlope.y),N,.092));
        vec3 groupRay=reflect(-V,face);
        source=mix(R,groupRay,.74*lake);
        altitude=mix(R.y,groupRay.y,.77*lake);
        float tilt=groupRay.y-sun.y;
        float across=dot(groupRay.xz,sun.zx*vec2(1.,-1.));
        float wing=smoothstep(.028,.232,abs(across));
        float side=2.2606893*exp(-201.24*tilt*tilt-15.*across*across)*wing*smoothstep(.08,.28,source.y);
        core=exp(-108.*(1.-waterClamp(dot(groupRay,sun))));
        cluster=.14+1.23*core+19.*side*wing;
        fringe=2.8*side*spread;
        bank=smoothstep(.112,.29,V.y)*lake*spread;
        float offset=source.y-sun.y;
        halo=.072*core*smoothstep(.0,.19,groupRay.y)+.33*side*exp(-71.*offset*offset);
      }
      float phi=waterClamp(dot(normalize(source.xz+.00001),normalize(sun.xz+.00001)));
      // The angular falloff of four sky components can share a single
      // logarithm. Keep the broad haze even behind a tree in silhouette.
      float horizon=lake*(1.-smoothstep(.125,.291,V.y));
      float elev=source.y-.61*sun.y;
      float widthFactor=1.-.216*horizon+.64*lake;
      vec4 horizontal=vec4(15.,29.+92.*close,68.*widthFactor,76.*widthFactor+119.*close);
      vec4 vertical=vec4(48.,723.+2090.*close,12.,215.+660.*close);
      vec4 haloLight=exp2(log2(max(.000001,phi))*horizontal-(1.442695*elev*elev)*vertical);
      // Broaden the arc over the range of slopes around each face.
      // The 1:2:1 weights give an RMS spread of .081 when the wind
      // and morning sky are at full strength.
      float roughArc=lake*sunWater.z*min(1.,windForce);
      float incidence=mix(V.y,altitude,.18*roughArc);
      float shift=.11455*roughArc;
      vec3 elevations=vec3(incidence-shift,incidence,incidence+shift);
      vec3 arc=1.-smoothstep(.084,.223+.019*lake,elevations);
      float distanceFade=mix(arc.y,.5*(arc.x+arc.z),.5)*(1.+1.24*lake);
      haze=dot(haloLight,vec4(.255,3.92,3.51*distanceFade,3.47*(1.+.14*horizon)))
           *(arcFresnel*2.15+.024)*spread;
      haze=(1.-far)*(haze*(1.-bank*.903*(1.-core))+bank*halo);
    }
    // A tree can block the solar disk without hiding the surrounding sky.
    float penumbra=mix(.49+.51*beam,1.,.316*lake)*smoothstep(-.084,.122,altitude);
    penumbra*=1.-lake*(.45+.215*close);
    // Mask the diffuse arc separately from the solar disc.
    penumbra*=1.-.79*lake*(1.-smoothstep(.045,.21,altitude));
    float clear=mix(1.,.58,spread);
    float shoulder=(1.-far)*(.51+.122*lake)*pow(nh,320.)*(.124+.68*fresnel);
    // A second population of short facets reflects the solar disc in
    // isolated flashes. Their orientation follows the wave clock in
    // world space. The position of the reflection follows the half-vector.
    float flashes=0.;
    float blend=activity*spread;
    if(activity>.0001 && V.y>.065 && V.y<.676) {
      // The coarse band at the same footprint estimates which side
      // of a ripple train faces the wind. The sheltered side receives
      // fewer flashes, with a neutral gain halfway through a wind turn.
      float windSide=1.-2.*headSea;
      float flank=windSide*dot(facets.rg,vec2(.46,.89));
      float glitter=mix(1.,2.66*smoothstep(-.104,.184,flank),
                        .71*spread*abs(windSide));
      float alignment=waterClamp(dot(facet,H));
      // Integrate a broader lobe as one pixel covers more of the small
      // waves. Preserve its projected power while reducing aliasing.
      const float facetVariance=.001125;
      float aa2=facetVariance*1.63+min(.006,area*.72);
      float spot=aa2/(aa2+max(0.,1.-alignment*alignment));
      float exposed=smoothstep(.01,.124,dot(facet,sun))
                                     *smoothstep(.05,.17,dot(facet,V));
      float edge=1.53*(.081+.919*smoothstep(.001,.119,residual));
      float weight=smoothstep(.065,.233,V.y)*(1.-smoothstep(.395,.676,V.y));
      // Near the eye a short ripple can face the sun even on a dark
      // supporting wave. Recover the ordinary facet weight at low sun,
      // leaving bright groups and the steep-angle fade untouched.
      cluster=max(cluster,spread*smoothstep(.307,.51,V.y));
      float energy=facetVariance*.75*min(15.1,105.*fresnel);
      // At low sun the reflection can come from short ripples tilted
      // across the shoulder of a swell, outside the long face's glint.
      // Widen the same lobe only for oblique half-vectors. Let the
      // resolved facets take over within arm's reach of a low camera.
      float flankLight=spread*smoothstep(.037,.169,dot(H.xz,H.xz))
                      *smoothstep(.074,.257,V.y)*smoothstep(.70,2.12,sunRange);
      float glint=(.686*fringe+3.17*flankLight)*exp(-(181.-99.*flankLight)*(1.-alignment));
      // Under a high sun a lone facet far off its wave would be a stray spark.
      flashes=mix(smoothstep(.93,.99,dot(N,H)),1.,spread)*glitter*weight*activity*exposed*(cluster*edge*energy/aa2*spot*spot+glint);
    }
    // Share direct sunlight between the two populations. The smooth
    // mirror, scattered skylight and foam never get a glitter texture.
    reflection*=1.-(.942+.04*close)*blend;
    haze*=(1.-.71*close*blend)*(1.+lake*.085*(1.-close));
    float dist=1.-.79*(1.-far)*smoothstep(47.,135.,sunRange);
    vec3 warmth=mix(vec3(1.,.956,.908),vec3(1.,.489,.173),climate.x);
    #ifdef WX_CLOUD_LIGHT
      // The daylight that will tint all of the water is red at dusk already.
      warmth*=dot(wxLight,vec3(.3,.6,.1))/max(wxLight,vec3(.001));
    #endif
    float glint=flashes*(1.-.312*lake*spread*close)+(reflection+shoulder)*mask*clear;
    haze*=1.+.257*(1.-close)*lake*spread;
    if(climate.w>.5){
      // Direct glints reflect at H, including when the pixel normal
      // misses the disc. Use the analyser relative to the unfiltered
      // radiance already in the lobe. The sky arc has its own Fresnel.
      // h = n cos(i) cos(t), z = sin²(i), n = 1.333. The fraction
      // (Rs - Rp)/(Rs + Rp) equals 2 h z / (h² + z²). The lens
      // keeps 6% of the unfiltered light, so 1.88 = 2 * .94.
      vec3 up=vec3(viewMatrix[0].y,viewMatrix[1].y,viewMatrix[2].y);
      float upView=dot(V,up),upCross=dot(up,cross(V,H));
      float h=hv*sqrt(.776889+hv*hv),z=1.-hv*hv;
      float projected=clamp(upCross*upCross/max(1.e-6,1.-upView*upView),0.,z);
      glint*=1.+1.88*h*(2.*projected-z)/(h*h+z*z);
    }
    return warmth*(glint*beam*direct+haze*penumbra*direct)*dist*(1.-.987*climate.y)*smoothstep(.0,.14,sun.y);
  }
`
