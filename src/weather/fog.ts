import { scattering } from '../sky/dome'
import { clearHaze, drawnGround } from '../sky/haze'
import { coverWidth } from '../worldsim'
import { cloudField } from './cloudField'
import { cumulus } from './clouds'
import { regionField } from './weatherMap'

const sharedUniforms = /* glsl */ `
  // Clouds and grey air reach as far as the drawn land, so far ranges stand under the same sky.
  const float wxReach=${drawnGround.toExponential(6)};
  uniform sampler2D wxField;
  uniform vec3 wxAir, wxSun, wxLight;
  uniform vec4 wxDeck; // base, thickness, cover, stratus weight
  uniform vec4 wxHaze; // extinction below cloud, mist, wet ground, overcast
  uniform vec2 wxDrift;
  uniform vec4 wxFall; // horizontal fall slope, curtain here, shaft strength
  uniform float wxSnow, wxPostCloud;
  uniform vec2 wxFlat; // how flat the light is on snow, and at the foot of the sky
  uniform vec4 wxLying; // snow on the ground in metres, soaked soil, and where the wind has carried the snow
  uniform vec4 wxLain; // how crusted, wet and glazed that snow is, and how soaked the soil was when it froze
  ${regionField}

  vec2 wxInterval(float lo,float hi,float slope,float limit){
    // Parallel rays inside the slab traverse the whole visible interval.
    float dy=abs(slope)<1e-6 ? 1e-6 : slope;
    vec2 t=(vec2(lo,hi)-cameraPosition.y)/dy;
    return clamp(vec2(min(t.x,t.y),max(t.x,t.y)),0.,limit);
  }

  float wxRim(){
    return min(min(120.,wxDeck.y*.4),max(16.+48.*wxHaze.y*wxHaze.y,.15*wxDeck.x));
  }

  // The deck is flat and its last clouds fade out short of its range, above eye level. From below,
  // let it sink with distance down to the edge of the drawn ground, as a deck over a round Earth
  // does. The ray that meets the sunken deck is a straight one, a little steeper. It depends on the
  // direction alone, so land and sky beside it find the same cloud.
  vec3 wxDeckRay(vec3 d){
    float sink=max(0.,wxDeck.x-cameraPosition.y)/(.9*wxReach);
    return vec3(d.x,sink>0. ? .5*(d.y+sqrt(d.y*d.y+4.*sink*sink)) : d.y,d.z);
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

  // Warm forward scatter at low solar elevations. Only clear-air mist
  // catches this beam. Cloud decks and the night sky keep their own fill.
  float wxGrazing(){
    return smoothstep(.0,.09,wxSun.y)*(1.-smoothstep(.15,.36,wxSun.y))*(1.-wxHaze.w);
  }
  vec3 wxAirColor(float sunward){
    // Under a deck or in falling snow the way to the sun is only a little paler, and grey.
    vec3 warm=mix(vec3(.15,.118,.08)+vec3(.60,.37,.18)*wxGrazing(),vec3(.06),max(wxHaze.w,wxSnow));
    // Water droplets and flakes scatter every wavelength alike. Only clear air is blue.
    vec3 grey=mix(vec3(.955,.98,1.005),vec3(1.,.977,.99),wxSnow);
    return wxAir*mix(vec3(.75,.88,1.08),grey,wxHaze.w)+warm*sunward;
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
  ${clearHaze}
  float wxLowLeg(vec3 eye,vec3 d,float a,float b,float base,float rim,float inversion,float valleyMist,float sampleT){
    float len=b-a;
    if(len<=0.) return 0.;
    vec3 p=eye+d*sampleT;
    float n=textureLod(wxField,p.xz/2440.,1.).b;
    float ya=eye.y+d.y*a, yb=eye.y+d.y*b;
    float tau=0.;
    if(wxHaze.y>1e-5){
      // The trace of damp in a clear day's air is no mist to look through. It thickens from there.
      tau+=wxExpSpan(ya,yb,len,23.+66.*n)*wxHaze.y*smoothstep(.02,.3,wxHaze.y)*(.0004+.003*n*n);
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
    float valleyMist=smoothstep(.01,.08,wxSun.y)*(1.-wxHaze.w)*(.000005+.000045*wxGrazing());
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

const sunReach = /* glsl */ `
  float wxSunReach(vec3 d,float limit);
  // The light of the clear air in front of land. Where no sun reaches it, it has only the plain sky
  // to scatter, as air off to the side of the sun does.
  vec3 wxAirBefore(vec3 d,float lit){
    float az=skyBearing(d);
    vec3 sky=skyAt(d,az);
    return lit<1. && az>0. ? mix(skyAt(d,0.),sky,lit) : sky;
  }
`

// Lightweight aerial perspective, low-altitude mist/shower and snow scud for
// opaque and foliage surfaces. Never compiles 3D cloud raymarching into surfaces.
export const airSurface = /* glsl */ `
  #define WX_SKY_TABLE 1
  uniform highp sampler3D wxVolume;
  ${sharedUniforms}
  ${scattering}
  ${sunReach}

  vec4 wxIntegrate(vec3 surface,vec3 d,float limit){
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float land=wxDrawnLand(limit);
    float lit=mix(1.,wxSunReach(d,limit),land);
    float sunward=pow(mu,5.)*lit;
    float base=wxDeck.x;
    float rim=wxRim();
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(limit,d.y);
    // Clear air borrows the light of the sky behind it. Under a deck the
    // same air is lit by the grey field that also hides the sky.
    vec3 clearAir=wxClearAir(limit,d.y);
    vec3 backdrop=mix(wxAirBefore(d,lit)*gain,wxLight*haze,wxHaze.w);
    vec3 share=wxClearShare(clearAir,d.y), luma=vec3(.25,.625,.125);
    // Light that reaches the air at dusk has lost its blue on the way in, so what the air sends on
    // is greyer than by day.
    float dusk=(1.-smoothstep(.015,.12,solar.y))*smoothstep(-.24,-.12,solar.y);
    share+=(dot(share,luma)-share)*(.6*dusk);
    vec3 airlight=backdrop*share;
    #ifdef WX_TERRAIN
      // At dusk no ridge may outshine the sky behind it. Dim the land as a whole, so snow keeps its
      // own colour before a yellow sky. Lamps and mirrored sky stay independent.
      float most=dot(max((backdrop-airlight)/clearAir,0.),luma)/max(dot(surface,luma),1.e-5);
      surface*=mix(1.,min(1.,most),dusk*smoothstep(2500.,4000.,limit));
    #endif
    airlight=mix(backdrop,airlight,land);
    vec3 scatter=wxLight*haze*(1.-aerial)+airlight*aerial;
    vec3 through=aerial*land*clearAir;
    // Apply low-altitude mist/shower up to the cloud-slab entry so the surface
    // result stays C0-continuous across the slab boundary; the quarter-res
    // volumetric pass contributes the remaining cloud + intra-slab tau.
    float tauEnd=limit;
    if(wxPostCloud>.5 && (wxDeck.z>.001 || wxDeck.w>.001)){
      vec2 bound=wxInterval(wxSpan.x,wxSpan.y,wxDeckRay(d).y,wxReach);
      if(min(limit,bound.y)>bound.x) tauEnd=bound.x;
    }
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,tauEnd,low);
    float lowLen=low.y-low.x;
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      float flurry=textureLod(wxVolume,at*vec3(.0016,.0038,.0016),1.65).r-.54;
      tau*=1.+wxSnow*.42*flurry;
    }
    float lowTrans=exp(-tau);
    through*=lowTrans;
    return vec4(surface*through+mix(wxLight*haze,scatter,lowTrans),dot(through,vec3(1./3.)));
  }
`

/** What `sunReach` promises. It reads the shadow of the land, so it goes after `shadowSampling`. */
export const sunReached = /* glsl */ `
  // How much of the air on the way to a piece of land the sun shines on. A hill's own shadow lies
  // in the air before it, and air in shadow does not glow.
  float wxSunReach(vec3 d,float limit){
    // A closed deck leaves neither glow nor shadow in the air.
    float open=(1.-wxHaze.w)*(1.-smoothstep(.25,.4,wxSun.y));
    if(open<=0. || dot(d.xz,wxSun.xz)<=0.) return 1.;
    float low=0.;
    for(int i=0;i<3;i++){
      vec3 p=cameraPosition+d*(limit*(.2+.33*float(i)));
      vec2 uv=(p.xz-wxLandMiddle)*wxLandScale+.5;
      vec2 edge=abs(uv-.5);
      low+=smoothstep(60.,-60.,p.y-textureLod(wxLandShade,uv,2.).r)*step(max(edge.x,edge.y),.49);
    }
    // Even in the open some of the glow gathers past the land, higher than these few samples look.
    return mix(1.,.6*(1.-low/3.)*smoothstep(-.03,.03,wxSun.y),open);
  }
`.replace('wxLandScale', `${1 / (coverWidth * 20)}`)

// Shared by the dedicated quarter-res volumetric cloud passes and the sky dome
// fallback (reflections, low quality, fog debug).
export const air = /* glsl */ `
  ${sharedUniforms}
  ${scattering}
  ${cloudField}
  // How far a cloud has paled into the horizon, in step with the ridges under it.
  float wxFarCloud(float t){ return 1.-exp(-t*t/(4.e8+2.4e4*t)); }
  // The sky that far cloud pales into, in the units of the cloud's own light.
  vec3 wxHorizon(vec3 d){ return skyScatter(vec3(d.x,max(d.y,.01),d.z))*gain/max(wxLight,vec3(1e-4)); }
  ${cumulus}

  // Where a ray first enters and last leaves the deck, which rises and falls with the weather
  // under it. kinds holds how much loose cumulus and closed sheet stand along the way.
  void wxDeckSpan(vec3 d,out vec2 span,out vec2 kinds){
    kinds=vec2(1.-wxDeck.w,wxDeck.w);
    if(wxMapFrame.w<.5){
      float pad=1.27*wxRim()*step(1e-4,wxDeck.w);
      span=wxInterval(wxDeck.x-pad,wxDeck.x+wxDeck.y+pad,d.y,wxReach);
      return;
    }
    span=wxInterval(wxSpan.x,wxSpan.y,d.y,wxReach);
    if(span.y<=span.x) return;
    float a=span.x, len=span.y-span.x, first=-1., last=a;
    vec2 before=vec2(0.);
    float sheetBefore=0.;
    kinds=vec2(0.);
    for(int i=0;i<9;i++){
      float t=span.x+len*pow(float(i)*.125,1.6);
      vec3 p=cameraPosition+d*t;
      vec4 here=wxHere(p.xz);
      float depth=wxDepthOver(here.r), sheet=wxSheetWeight(here.g);
      float pad=1.27*wxDeckRim(here.r,depth,wxHaze.y)*step(1e-4,sheet);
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
    hitT=clamp(.5*(span.x+min(span.y,limit)),100.,wxReach);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    float extinction=wxSheetExtinction(wxHaze.y);
    // Deep in the cloud the steps start at the eye and draw no edges. There, on the move, a wide
    // spread would only show as grain.
    float g=.5+mix(.2,1.,smoothstep(0.,150.,span.x))*(fract(fineGrain(gl_FragCoord.xy)+wxJitter)-.5);
    // Cross the ragged face in a few steps, however shallow the ray, but never outrun what the eye
    // can tell apart close by. Range over the whole step, or every ray cuts the same shells and
    // draws their edges as combed lines.
    float width=min(clamp(.16*wxRim()/max(.12,abs(d.y)),12.,140.),20.+.1*span.x);
    float start=span.x, open=span.x;
    float stop=min(span.y,limit);
    bool found=false;
    float ahead=1.-wxDeck.w;
    vec3 color=vec3(0.);
    float seen=2.;
    // From inside there are no lit and shaded sides to see. The same grey comes from everywhere,
    // most of all where snow is falling.
    vec3 around=wxAirColor(sunward);
    vec4 over=wxHere(cameraPosition.xz);
    float up=cameraPosition.y-over.r;
    float within=mix(.6,.97,wxSnow)*wxSheetWeight(over.g)*smoothstep(-20.,60.,min(up,wxDepthOver(over.r)-up));
    for(int i=0;i<22 && start<stop;i++){
      float end=min(stop,start+width);
      width*=(found ? 1.3 : 1.17)+.24*smoothstep(500.,1800.,start-span.x);
      float stride=end-start;
      float t=start+g*stride;
      path+=trans*stride;
      start=end;
      vec3 p=eye+d*t;
      vec4 here=wxHere(p.xz+wxDrift);
      float closed=wxSheetWeight(here.g);
      if(closed<=0.) continue;
      p.y-=here.r;
      float thickness=wxDepthOver(here.r);
      float rim=wxDeckRim(here.r,thickness,wxHaze.y);
      float lod=log2(max(.0014*t,.5)/11.6);
      float rank=wxRank(p.xz,max(0.,lod-1.5));
      float relief, cell;
      float density=wxSheet(p.x,p.y,p.z,thickness,rim,rank,here.g,lod,relief,cell);
      if(density<=0.){ open=t; continue; }
      if(!found){
        found=true;
        if(stride>30. && span.x>0.){
          // Go back to the face that this step has jumped behind, as far as the depth under it says,
          // and on in short steps from there.
          float rise=p.y-.9*rim*cell, under=min(rise,thickness-rise)/rim+relief;
          start=max(open,t-under*rim/max(.04,abs(d.y)));
          path-=end-start;
          width=max(30.,.016*start);
          continue;
        }
      }
      // Deep in, the light hardly changes from one step to the next.
      if(seen-trans>.16){
        seen=trans;
        float h=(p.y-.9*rim*cell)/thickness;
        float top=smoothstep(.3,.9,h);
        // Below, light soaks down through the cloud: a hollow or a break between the rolls is thin and
        // bright, a sagging lump or a thick roll dark.
        vec3 q=(p+mix(vec3(0.,60.,0.),50.*wxBeam.xyz,top))/1480.+vec3(.015*cell+.3*sin(p.z/2100.),0.,.3*sin(p.x/2700.));
        float puff=billows(q,max(.5,lod))-.54;
        float behind=.66*puff+.44*(billows(q.zxy*3.4+vec3(.21,.47,.13)+puff*vec3(.12,-.1,0.),clamp(lod+1.8,.4,5.))-.54);
        float light=clamp(.46+1.1*(relief-behind)+.22*clamp(p.y/rim,-1.,1.2)-1.1*cell+.17*sunward,0.,1.);
        color=wxAir*mix(vec3(.46,.49,.54),vec3(1.38),light);
        if(top>0.){
          // On top the sun lays the shade of each lump, and of the puff and the roll it stands on,
          // over what lies behind.
          float face=(thickness-p.y)/rim+.9*cell;
          // How far the light drops goes by the depth of the relief, which is shallow on a low deck.
          // Take a high sun as a slanting one, or midday leaves the deck a blank sheet.
          vec3 sun=vec3(wxBeam.x,min(wxBeam.y,.3),wxBeam.z);
          vec3 r=q+sun*(130./1480.);
          float third=.66*(billows(r,max(.5,lod))-.54);
          float tau=3.*smoothstep(-.15,.4,face-.42*sun.y+behind)+5.*smoothstep(-.1,.45,face-1.5*sun.y+third);
          float direct=wxBeam.w*(.62*exp(-.8*tau)+.38*exp(-.17*tau));
          float hollow=exp(-1.4*max(0.,face+behind));
          color=mix(color,vec3(.26,.30,.37)*(.5+.6*hollow)+.6*wxGlow*direct,top);
        }
        color=mix(color,around,within);
        // Rain ahead that is not falling here stands as a dark bank in lighter air. Its far end
        // dissolves with the ridges instead of stopping at the march range.
        color*=1.-.5*clamp(here.b-wxFall.z,0.,1.)*(1.-.6*top);
        color=mix(color,horizon,.6*ahead*wxFarCloud(t));
      }
      float fade=1.-smoothstep(.4*wxReach,.97*wxReach,t);
      float opacity=1.-exp(-density*extinction*closed*fade*stride);
      float w=trans*opacity;
      scatter+=w*color;
      tAccum+=w*t;
      tWeight+=w;
      trans*=1.-opacity;
      if(trans<.03) break;
    }
    if(trans>=.03) path+=trans*(limit-start);
    if(tWeight>1e-4) hitT=tAccum/tWeight;
    return wxShut(scatter,trans);
  }

  vec4 wxMarch(vec3 eye,vec3 d,float limit,float mu,float sunward,out vec2 deck,out float path,out float hitT){
    vec2 kinds;
    wxDeckSpan(d,deck,kinds);
    path=limit;
    hitT=clamp(.5*(deck.x+min(deck.y,limit)),100.,wxReach);
    if(min(limit,deck.y)<=deck.x) return vec4(0.,0.,0.,1.);
    vec3 horizon=wxHorizon(d);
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
    return vec4(lit*wxFill,sheet.a*broken.a);
  }

  void wxApplySnow(vec3 eye,vec3 d,vec2 low,inout float tau){
    float lowLen=low.y-low.x;
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      // A thicker flurry hides more. It is lit from all sides, so it is no brighter.
      float flurry=billows(at*vec3(.0016,.0038,.0016),.65)-.54;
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
    vec4 cloud=wxMarch(eye,wxDeckRay(d),limit,mu,sunward,deck,path,hitT);
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(limit,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(max(deck.x,hitT),d.y));
    #ifndef WX_SKY
      // The only non-sky caller of the full march is transmission debug.
      aerial*=wxDrawnLand(limit)*dot(wxClearAir(limit,d.y),vec3(1./3.));
    #endif
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,path,low);
    wxApplySnow(eye,d,low,tau);
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    return vec4(surface*trans+wxLight*mix(haze,scatter,lowTrans),trans);
  }
`
