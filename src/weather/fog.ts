import { scattering } from '../sky/dome'
import { cumulus } from './clouds'

const sharedUniforms = /* glsl */ `
  uniform sampler2D wxField;
  uniform vec3 wxAir, wxSun, wxLight;
  uniform vec4 wxDeck; // base, thickness, cover, stratus weight
  uniform vec4 wxHaze; // extinction below cloud, mist, wet ground, overcast
  uniform vec2 wxDrift;
  uniform float wxSnow, wxPostCloud;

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
    float eye=abs(cameraPosition.y), target=abs(cameraPosition.y+slope*limit);
    float mid=abs(cameraPosition.y+.5*slope*limit);
    float air=exp(-.00042*(eye+4.*mid+target)/6.);
    float aerosol=(exp(-eye/340.)+4.*exp(-mid/340.)+exp(-target/340.))/6.;
    float tau=limit*(.000092*air+.000079*aerosol);
    return exp(-tau)*(1.-smoothstep(19000.,23500.,limit));
  }

  // Warm forward scatter at low solar elevations. Only clear-air mist
  // catches this beam. Cloud decks and the night sky keep their own fill.
  float wxGrazing(){
    return smoothstep(.0,.09,wxSun.y)*(1.-smoothstep(.15,.36,wxSun.y))*(1.-wxHaze.w);
  }
  vec3 wxAirColor(float sunward){
    vec3 warm=vec3(.16,.115,.062)+vec3(.84,.43,.12)*wxGrazing();
    return wxAir*vec3(.75,.88,1.08)+warm*sunward;
  }
  float wxLowTau(vec3 eye,vec3 d,float base,float rim,float path,out vec2 low){
    float lo=cameraPosition.y<0. ? -(base+rim) : -80.;
    low=wxInterval(lo,base+rim,d.y,path);
    // Clear rays entirely above the valley miss even the tallest mist
    // lobes (eight scale heights). Leave both legs of mirror rays intact.
    if(wxHaze.x==0. && wxHaze.y<=.05 && min(eye.y,eye.y+d.y*path)>720.) return 0.;
    float lowLen=low.y-low.x;
    float tau=0.;
    if(lowLen>0. && (wxHaze.x+wxHaze.y)>1e-5){
      // Keep previous samples fixed as a ray lengthens. Switching the
      // whole interval from one midpoint to two left a ring at 160 m.
      float inversion=wxGrazing()*smoothstep(.005,.05,wxHaze.y);
      float start=low.x;
      float width=160.;
      for(int i=0;i<4 && start<low.y;i++){
        float stepM=i==3 ? low.y-start : min(width,low.y-start);
        vec3 p=eye+d*(start+.5*stepM);
        start+=stepM;
        width*=2.5;
        float n=textureLod(wxField,p.xz/2440.,1.).b;
        float h=abs(p.y);
        float mist=exp(-h/(23.+66.*n))*wxHaze.y*(.0004+.003*n*n);
        // A thin inversion collects along the valley floor. The extent
        // follows the same advected weather field as the wider haze.
        mist+=inversion*.00052*exp(-h/32.)*smoothstep(.27,.63,n);
        float shower=wxHaze.x*(.56+.88*n)*(1.-smoothstep(base-rim,base+rim,h));
        tau+=(mist+shower)*stepM;
      }
    }
    return tau;
  }
`

// Lightweight aerial perspective, low-altitude mist/shower and snow scud for
// opaque and foliage surfaces. Never compiles 3D cloud raymarching into surfaces.
export const airSurface = /* glsl */ `
  uniform highp sampler3D wxVolume;
  ${sharedUniforms}
  ${scattering}

  vec4 wxIntegrate(vec3 surface,vec3 d,float limit){
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x, top=base+wxDeck.y;
    float rim=wxRim();
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(limit,d.y);
    // The sky table carries its own exposure. Only the near blue air
    // and weather palettes need conversion by the incident light.
    float clearAir=wxClearAir(limit,d.y);
    vec3 clearTint=wxLight*vec3(.157,.227,.323);
    if(limit>4000. || (solar.y<.12 && limit>2500.)){
      vec3 background=skyScatter(d)*gain;
      clearTint=mix(clearTint,background,smoothstep(4000.,21000.,limit));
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
      float pad=wxDeck.w>0. ? 1.8*rim : 0.;
      vec2 bound=wxInterval(base-pad,top+pad,d.y,26000.);
      if(min(limit,bound.y)>bound.x) tauEnd=bound.x;
    }
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,tauEnd,low);
    float lowLen=low.y-low.x;
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      float flurry=textureLod(wxVolume,at*vec3(.0016,.0038,.0016),.65).r-.54;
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
  ${cumulus}

  vec4 wxStratus(vec3 eye,vec3 d,vec2 span,float rim,float sunward,float limit,out float path,out float hitT){
    path=span.x;
    hitT=clamp(.5*(span.x+min(span.y,limit)),100.,26000.);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    float thickness=wxDeck.y;
    float extinction=mix(.011,.034,wxHaze.y*wxHaze.y);
    // Anchor spacing to the near face so grazing rays stay coherent across pixels.
    float g=fract(grain(gl_FragCoord.xy)+wxJitter);
    float jitter=.5+(g-.5)*.062;
    const float scale=1480.;
    // One native volume texel per near step in low fog. The final
    // step still clips to the actual surface, even for very short rays.
    float width=clamp(.32*rim,scale/64.,72.);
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
      float lod=log2(max(1.,stride*36./scale));
      float cell=textureLod(wxField,p.xz/4700.,lod+1.).b-.5;
      float h=p.y-wxDeck.x-1.32*rim*cell;
      float edge=min(h,thickness-h)/rim;
      // Max contribution of .74*puff + .65*curl is .6654; skip outside shell.
      if(edge<=-1.04) continue;
      float curl=textureLod(wxField,p.xz/(scale*.61),lod+1.).b-.5;
      // puff <= .46, so skip the 3D volume fetch when shape cannot exceed -.37.
      if(edge+.65*curl <= -.7104) continue;
      vec3 q=p/scale;
      float puff=billows(q,lod)-.54;
      float shape=edge+.74*puff+.65*curl;
      float density=smoothstep(-.37,.61,shape)*(.76+.46*puff+.36*cell);
      if(density<=0.) continue;
      float top=smoothstep(-.18,.96,h/thickness);
      float shade=billows(q+wxSun*.055,lod)-.54;
      float light=clamp(.36+.13*top+.81*(puff-shade)+.87*curl+.62*cell+.17*sunward,0.,1.);
      vec3 baseCol=mix(wxAir*vec3(.38,.45,.55),vec3(.18,.27,.41),top);
      vec3 litCol=mix(wxAir*1.38,vec3(.97,.95,.93),top);
      vec3 color=mix(baseCol,litCol,light);
      float opacity=1.-exp(-density*extinction*stride);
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

  vec4 wxMarch(vec3 eye,vec3 d,float limit,float mu,float sunward,float rim,out vec2 deck,out float path,out float hitT){
    float base=wxDeck.x, top=base+wxDeck.y;
    deck=wxInterval(base-1.8*rim,top+1.8*rim,d.y,26000.);
    path=limit;
    vec4 cloud=vec4(0.,0.,0.,1.);
    hitT=clamp(.5*(deck.x+min(deck.y,limit)),100.,26000.);
    float sHit=hitT, bHit=hitT;
    if(wxDeck.w>0. && min(limit,deck.y)>deck.x)
      cloud=wxStratus(eye,d,deck,rim,sunward,limit,path,sHit);
    if(wxDeck.w<1.){
      vec2 span=wxInterval(base,top,d.y,26000.);
      vec4 broken=vec4(0.,0.,0.,1.);
      if(min(limit,span.y)>span.x){
        vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        broken=marchClouds(d,span.x,span.y,mu,horizon,limit,bHit);
      }
      path=mix(mix(span.x,limit,broken.a),path,wxDeck.w);
      cloud=mix(broken,cloud,wxDeck.w);
      hitT=mix(bHit,sHit,wxDeck.w);
    }else{
      hitT=sHit;
    }
    return cloud;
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
    vec4 cloud=wxMarch(eye,d,limit,mu,sunward,rim,deck,path,hitT);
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
