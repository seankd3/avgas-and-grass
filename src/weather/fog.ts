import { scattering } from '../sky/dome'
import { cloudField } from './cloudField'
import { cumulus } from './clouds'
import { regionField } from './weatherMap'

const sharedUniforms = /* glsl */ `
  uniform sampler2D wxField;
  uniform vec3 wxAir, wxSun, wxLight;
  uniform vec4 wxDeck; // base, thickness, cover, stratus weight
  uniform vec4 wxHaze; // extinction below cloud, mist, wet ground, overcast
  uniform vec2 wxDrift;
  uniform vec4 wxFall; // horizontal fall slope, curtain here, shaft strength
  uniform float wxSnow, wxPostCloud;
  ${regionField}

  vec2 wxInterval(float lo,float hi,float slope,float limit){
    // Parallel rays inside the slab traverse the whole visible interval.
    float dy=abs(slope)<1e-6 ? 1e-6 : slope;
    vec2 t=(vec2(lo,hi)-cameraPosition.y)/dy;
    return clamp(vec2(min(t.x,t.y),max(t.x,t.y)),0.,limit);
  }

  float wxRim(){
    return min(min(240.,wxDeck.y*.55),max(16.+48.*wxHaze.y*wxHaze.y,.28*wxDeck.x));
  }

  // Analytic integral of exponentially thinning mountain air along one leg
  // starting at altitude y0 with vertical slope.
  float wxAerialDepth(float y0,float len,float slope){
    if(len<=0.) return 0.;
    float rise=len*slope/1200.;
    float avg=abs(rise)<.001 ? 1. : (1.-exp(-rise))/rise;
    return len*avg*exp(-y0/1200.);
  }

  // Analytic integral of exponentially thinning mountain air. High,
  // upward rays retain the blue sky above a low inversion. For mirrored
  // cameras (cameraPosition.y < 0), split at the y = 0 water crossing so
  // the reflected path integrates descent to water plus ascent to target.
  float wxAerial(float distanceM,float slope){
    if(distanceM==0. || wxHaze.w==0.) return 1.;
    float depth;
    if(cameraPosition.y>=0.){
      depth=wxAerialDepth(cameraPosition.y,distanceM,slope);
    }else{
      float h=-cameraPosition.y;
      float crossLen=slope>1e-6 ? min(distanceM,h/slope) : distanceM;
      depth=wxAerialDepth(h,crossLen,-slope)+wxAerialDepth(0.,distanceM-crossLen,slope);
    }
    return exp(-.00015*wxHaze.w*depth);
  }

  float wxClearAir(float limit,float slope){
    // Sample both ends of the sightline. Looking down from a pass should
    // cross the same air as looking up from the valley. A mirrored ray
    // folds at the water instead of continuing into denser air below it.
    // Rayleigh air thins slowly (~2.4 km) while Mie aerosol stratifies
    // around ~600 m to separate alpine ridges into atmospheric depth planes.
    float eye=abs(cameraPosition.y), target=abs(cameraPosition.y+slope*limit);
    float mid=abs(cameraPosition.y+.5*slope*limit);
    float air=exp(-.00042*(eye+4.*mid+target)/6.);
    float aerosol=(exp(-eye/600.)+4.*exp(-mid/600.)+exp(-target/600.))/6.;
    float tau=limit*(.000064*air+.000080*aerosol);
    return exp(-tau)*(1.-smoothstep(19000.,23500.,limit));
  }

  // Warm forward scatter at low solar elevations. Only clear-air mist
  // catches this beam. Cloud decks and the night sky keep their own fill.
  float wxGrazing(){
    return smoothstep(.0,.09,wxSun.y)*(1.-smoothstep(.15,.36,wxSun.y))*(1.-wxHaze.w);
  }
  vec3 wxAirColor(float sunward){
    vec3 warm=vec3(.16,.115,.062)+vec3(.84,.43,.12)*wxGrazing();
    // Water droplets scatter every wavelength alike. Only clear air is blue.
    return wxAir*mix(vec3(.75,.88,1.08),vec3(.93,.97,1.02),wxHaze.w)+warm*sunward;
  }
  // Directional Rayleigh + height-stratified Mie clear-air inscatter tint.
  // Lifts near clear air toward luminous aerial blue-silver, adding subtle
  // warm-silver solar forward scatter at midday and amber-gold at dawn/sunset.
  vec3 wxClearTint(float limit,float slope,float mu){
    float grazing=wxGrazing();
    float mieAlt=mix(.25,1.,exp(-abs(cameraPosition.y+.5*slope*limit)/600.));
    vec3 mieForward=mieAlt*(1.-wxHaze.w)*(
      vec3(.22,.21,.19)*pow(mu,4.)*smoothstep(.02,.18,wxSun.y)
      +vec3(.82,.44,.16)*pow(mu,5.5)*grazing
    );
    return wxLight*(vec3(.27,.37,.50)+mieForward);
  }
  // Exact overflow-free integral of exp(-y/scaleH) along a monotonic leg [ya, yb] >= 0.
  float wxExpLeg(float ya,float yb,float len,float scaleH){
    if(len<=0.) return 0.;
    float lo=min(ya,yb), hi=max(ya,yb);
    float u=(hi-lo)/scaleH;
    float avg=u<.001 ? 1.-.5*u : (1.-exp(-u))/u;
    return len*exp(-lo/scaleH)*avg;
  }
  // Analytic integral of exp(-|y(t)|/scaleH), splitting across y=0 for mirror rays.
  float wxExpSpan(float y0,float y1,float len,float scaleH){
    if(len<=0.) return 0.;
    if(y0*y1<0.){
      float f=abs(y0)/(abs(y0)+abs(y1));
      return wxExpLeg(abs(y0),0.,len*f,scaleH)+wxExpLeg(0.,abs(y1),len*(1.-f),scaleH);
    }
    return wxExpLeg(abs(y0),abs(y1),len,scaleH);
  }
  float wxLowLeg(vec3 eye,vec3 d,float a,float b,float base,float rim,float inversion,float valleyMist,float sampleT){
    float len=b-a;
    if(len<=0.) return 0.;
    vec3 p=eye+d*sampleT;
    float n=textureLod(wxField,p.xz/2440.,1.).b;
    float ya=eye.y+d.y*a, yb=eye.y+d.y*b;
    float tau=0.;
    if(wxHaze.y>1e-5){
      tau+=wxExpSpan(ya,yb,len,23.+66.*n)*wxHaze.y*(.0004+.003*n*n);
      if(inversion>0.) tau+=wxExpSpan(ya,yb,len,32.)*inversion*.00052*smoothstep(.27,.63,n);
    }
    if(valleyMist>0.){
      // Soft foothill/valley mist shelf (H=165 m), stronger at dawn, modulated by wxField.
      tau+=wxExpSpan(ya,yb,len,165.)*valleyMist*(.55+.9*smoothstep(.2,.8,n));
    }
    if(wxHaze.x>0.){
      float ym=.5*(ya+yb);
      float s0=1.-smoothstep(base-rim,base+rim,abs(ya));
      float sm=1.-smoothstep(base-rim,base+rim,abs(ym));
      float s1=1.-smoothstep(base-rim,base+rim,abs(yb));
      tau+=wxHaze.x*(.56+.88*n)*(.25*(s0+2.*sm+s1))*len;
    }
    return tau;
  }
  float wxLowTau(vec3 eye,vec3 d,float base,float rim,float path,out vec2 low){
    float lo=cameraPosition.y<0. ? -(base+rim) : -80.;
    low=wxInterval(lo,base+rim,d.y,path);
    float valleyMist=smoothstep(.01,.08,wxSun.y)*(1.-wxHaze.w)*(.000024+.000062*wxGrazing());
    // Clear rays entirely above the valley miss even the foothill mist shelf.
    // Leave both legs of mirror rays intact.
    if(wxHaze.x==0. && wxHaze.y<=.05 && min(eye.y,eye.y+d.y*path)>950.) return 0.;
    float lowLen=low.y-low.x;
    if(lowLen<=0. || (wxHaze.x+wxHaze.y+valleyMist)<=1e-5) return 0.;
    float inversion=wxGrazing()*smoothstep(.005,.05,wxHaze.y);
    // Two analytic legs (near 600 m + far tail) modulated by 1-2 large-scale wxField taps.
    float split=min(low.y,low.x+600.);
    float tau=wxLowLeg(eye,d,low.x,split,base,rim,inversion,valleyMist,.5*(low.x+split));
    if(low.y>split){
      float farSample=split+min(.5*(low.y-split),1800.);
      tau+=wxLowLeg(eye,d,split,low.y,base,rim,inversion,valleyMist,farSample);
    }
    return tau;
  }
`

// Lightweight aerial perspective, low-altitude mist/shower and snow scud for
// opaque and foliage surfaces. Never compiles 3D cloud raymarching into surfaces.
export const airSurface = /* glsl */ `
  #define WX_SKY_TABLE 1
  uniform highp sampler3D wxVolume;
  ${sharedUniforms}
  ${scattering}

  vec4 wxIntegrate(vec3 surface,vec3 d,float limit){
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x;
    float rim=wxRim();
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(limit,d.y);
    // The sky table carries its own exposure. Only the near blue air
    // and weather palettes need conversion by the incident light.
    float clearAir=wxClearAir(limit,d.y);
    vec3 clearTint=wxClearTint(limit,d.y,mu);
    if(limit>1400.){
      vec3 background=skyScatter(d)*gain;
      clearTint=mix(clearTint,background,smoothstep(1400.,11000.,limit));
      // Bound the warm fill against the anti-solar sky by the start of
      // the far blend. Only terrain gets a ceiling on its own radiance:
      // lamps and the mirror's reflected sky must stay independent.
      float dusk=(1.-smoothstep(.015,.12,solar.y))*smoothstep(2500.,4000.,limit);
      clearTint=mix(clearTint,min(clearTint,background),dusk);
      #ifdef WX_TERRAIN
        surface=mix(surface,min(surface,background),dusk);
      #endif
    }
    vec3 scatter=wxLight*haze*(1.-aerial)+clearTint*(1.-clearAir)*aerial;
    aerial*=clearAir;
    // Apply low-altitude mist/shower up to the cloud-slab entry so the surface
    // result stays C0-continuous across the slab boundary; the quarter-res
    // volumetric pass contributes the remaining cloud + intra-slab tau.
    float tauEnd=limit;
    if(wxPostCloud>.5 && (wxDeck.z>.001 || wxDeck.w>.001)){
      vec2 bound=wxInterval(wxSpan.x,wxSpan.y,d.y,26000.);
      if(min(limit,bound.y)>bound.x) tauEnd=bound.x;
    }
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,tauEnd,low);
    float lowLen=low.y-low.x;
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      float flurry=textureLod(wxVolume,at*vec3(.0016,.0038,.0016),1.65).r-.54;
      haze*=1.+wxSnow*(.36*flurry+.075*d.y);
      tau*=1.+wxSnow*.42*flurry;
    }
    float lowTrans=exp(-tau);
    float trans=aerial*lowTrans;
    return vec4(surface*trans+mix(wxLight*haze,scatter,lowTrans),trans);
  }
`

// Shared by the dedicated quarter-res volumetric cloud passes and the sky dome
// fallback (reflections, low quality, fog debug).
export const air = /* glsl */ `
  ${sharedUniforms}
  ${cloudField}
  ${cumulus}

  // Where a ray first enters and last leaves the deck, which rises and falls with the weather
  // under it. kinds holds how much loose cumulus and closed sheet stand along the way.
  void wxDeckSpan(vec3 d,out vec2 span,out vec2 kinds){
    span=wxInterval(wxSpan.x,wxSpan.y,d.y,26000.);
    kinds=vec2(1.-wxDeck.w,wxDeck.w);
    if(wxMapFrame.w<.5 || span.y<=span.x) return;
    float a=span.x, len=span.y-span.x, first=-1., last=a;
    vec2 before=vec2(0.);
    float sheetBefore=0.;
    kinds=vec2(0.);
    for(int i=0;i<9;i++){
      float t=span.x+len*pow(float(i)*.125,1.6);
      vec3 p=cameraPosition+d*t;
      vec4 here=wxHere(p.xz);
      float depth=wxDepthOver(here.r), sheet=wxSheetWeight(here.g);
      float pad=1.8*wxDeckRim(here.r,depth,wxHaze.y)*step(1e-4,sheet);
      vec2 now=vec2(p.y-here.r+pad,here.r+depth+pad-p.y);
      if(i>0){
        // Both faces are nearly straight between probes, so clip the leg against each.
        vec2 cut=before/(before-now+vec2(1e-4)*(1.-2.*step(before,now)));
        float enter=0., leave=1.;
        if(before.x<0.) enter=now.x>0. ? cut.x : 2.;
        else if(now.x<0.) leave=cut.x;
        if(before.y<0.) enter=now.y>0. ? max(enter,cut.y) : 2.;
        else if(now.y<0.) leave=min(leave,cut.y);
        if(enter<leave){
          if(first<0.) first=mix(a,t,enter);
          last=mix(a,t,leave);
          kinds=max(kinds,max(vec2(1.-sheet,sheet),vec2(1.-sheetBefore,sheetBefore)));
        }
      }
      before=now;
      sheetBefore=sheet;
      a=t;
    }
    span=first<0. ? vec2(span.x) : vec2(first,last);
  }

  vec4 wxStratus(vec3 eye,vec3 d,vec2 span,float sunward,vec3 horizon,float limit,out float path,out float hitT){
    path=span.x;
    hitT=clamp(.5*(span.x+min(span.y,limit)),100.,26000.);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    float extinction=wxSheetExtinction(wxHaze.y);
    // Anchor spacing to the near face so grazing rays stay coherent across pixels.
    float g=fract(grain(gl_FragCoord.xy)+wxJitter);
    float jitter=.5+(g-.5)*.062;
    const float scale=1480.;
    // One native volume texel per near step in low fog. The final
    // step still clips to the actual surface, even for very short rays.
    float width=clamp(.32*wxRim(),scale/64.,72.);
    float start=span.x;
    float stop=min(span.y,limit);
    for(int i=0;i<16 && start<stop;i++){
      float end=min(stop,start+width);
      width*=1.27+.20*smoothstep(220.,1100.,start-span.x);
      float stride=end-start;
      float t=start+jitter*stride;
      path+=trans*stride;
      start=end;
      vec3 p=eye+d*t;
      vec4 here=wxHere(p.xz+wxDrift);
      float closed=wxSheetWeight(here.g);
      if(closed<=0.) continue;
      p.y-=here.r;
      float thickness=wxDepthOver(here.r);
      float rim=wxDeckRim(here.r,thickness,wxHaze.y);
      float lod=log2(max(1.,stride*36./scale));
      float rank=wxRank(p.xz,max(0.,lod-1.));
      float puff, curl;
      float density=wxSheet(p.x,p.y,p.z,thickness,rim,rank,here.g,lod,puff,curl);
      if(density<=0.) continue;
      float cell=.4*(rank-.5);
      float h=(p.y-1.32*rim*cell)/thickness;
      float top=smoothstep(-.18,.96,h);
      float shade=billows(p/scale+wxSun*.055,lod)-.54;
      float light=clamp(.36+.13*top+.81*(puff-shade)+.87*curl+.62*cell+.17*sunward,0.,1.);
      vec3 baseCol=mix(wxAir*vec3(.38,.45,.55),vec3(.18,.27,.41),top);
      vec3 litCol=mix(wxAir*1.38,vec3(.97,.95,.93),top);
      vec3 color=mix(baseCol,litCol,light);
      // Rain ahead that is not falling here stands as a dark bank in lighter air. Its far end
      // dissolves with the ridges instead of stopping at the march range.
      float ahead=1.-wxDeck.w;
      color*=1.-.5*clamp(here.b-wxFall.z,0.,1.)*(1.-.6*top);
      color=mix(color,horizon,.6*ahead*smoothstep(2600.,22500.,t));
      float fade=1.-ahead*smoothstep(17000.,25300.,t);
      float opacity=1.-exp(-density*extinction*closed*fade*stride);
      float w=trans*opacity;
      scatter+=w*color;
      tAccum+=w*t;
      tWeight+=w;
      trans*=1.-opacity;
      if(trans<.012) break;
    }
    if(trans>=.012) path+=trans*(limit-start);
    if(tWeight>1e-4) hitT=tAccum/tWeight;
    return vec4(scatter,trans);
  }

  vec4 wxMarch(vec3 eye,vec3 d,float limit,float mu,float sunward,out vec2 deck,out float path,out float hitT){
    vec2 kinds;
    wxDeckSpan(d,deck,kinds);
    path=limit;
    hitT=clamp(.5*(deck.x+min(deck.y,limit)),100.,26000.);
    if(min(limit,deck.y)<=deck.x) return vec4(0.,0.,0.,1.);
    vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
    vec4 sheet=vec4(0.,0.,0.,1.), broken=sheet;
    float sHit=hitT, bHit=hitT;
    if(kinds.y>0.) sheet=wxStratus(eye,d,deck,sunward,horizon,limit,path,sHit);
    if(kinds.x>0.){
      broken=marchClouds(d,deck.x,deck.y,mu,horizon,limit,bHit);
      path=min(path,mix(deck.x,limit,broken.a));
    }
    float a=1.-sheet.a, b=1.-broken.a;
    if(a+b>1e-4) hitT=(a*sHit+b*bHit)/(a+b);
    // Lay the nearer family over the farther one.
    vec3 lit=sHit<bHit ? sheet.rgb+sheet.a*broken.rgb : broken.rgb+broken.a*sheet.rgb;
    return vec4(lit,sheet.a*broken.a);
  }

  void wxApplySnow(vec3 eye,vec3 d,vec2 low,inout vec3 haze,inout float tau){
    float lowLen=low.y-low.x;
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      float flurry=billows(at*vec3(.0016,.0038,.0016),.65)-.54;
      haze*=1.+wxSnow*(.36*flurry+.075*d.y);
      tau*=1.+wxSnow*.42*flurry;
    }
  }

  // RGB is incident radiance after scattering. Alpha is the fraction of
  // surface light transmitted, independent of coverage or glass opacity.
  vec4 wxIntegrate(vec3 surface,vec3 d,float limit){
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x;
    float rim=wxRim();
    vec2 deck;
    float path, hitT;
    vec4 cloud=wxMarch(eye,d,limit,mu,sunward,deck,path,hitT);
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(limit,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(deck.x,d.y));
    #ifndef WX_SKY
      // The only non-sky caller of the full march is transmission debug.
      aerial*=wxClearAir(limit,d.y);
    #endif
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,path,low);
    wxApplySnow(eye,d,low,haze,tau);
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    return vec4(surface*trans+wxLight*mix(haze,scatter,lowTrans),trans);
  }
`
