import { cumulus } from './clouds'

// Shared by the sky and every world surface, in linear light. All distances
// (including the final partial step against geometry) are in world metres.
export const air = /* glsl */ `
  uniform sampler2D wxField;
  uniform vec3 wxAir, wxSun, wxLight;
  uniform vec4 wxDeck; // base, thickness, cover, stratus weight
  uniform vec4 wxHaze; // extinction below cloud, mist, wet ground, overcast
  uniform vec2 wxDrift;
  uniform float wxSnow;
  ${cumulus}

  vec2 wxInterval(float lo,float hi,float slope,float limit){
    // Parallel rays inside the slab traverse the whole visible interval.
    float dy=abs(slope)<1e-6 ? 1e-6 : slope;
    vec2 t=(vec2(lo,hi)-cameraPosition.y)/dy;
    return clamp(vec2(min(t.x,t.y),max(t.x,t.y)),0.,limit);
  }

  vec4 wxStratus(vec3 eye,vec3 d,vec2 span,float rim,float sunward,float limit,out float path){
    path=span.x;
    vec3 scatter=vec3(0.);
    float trans=1.;
    float thickness=wxDeck.y;
    float extinction=mix(.011,.034,wxHaze.y*wxHaze.y);
    // Concentrate samples at the near face. Once dense, the layer hides
    // everything farther than a few optical depths. Grazing rays can still
    // travel kilometres through wisps along the ragged top and bottom.
    // Anchor the spacing to the near face, independent of exit distance.
    // A grazing ray can change length by kilometres in a few pixels.
    float jitter=.5+(grain(gl_FragCoord.xy)-.5)*.062;
    const float scale=1480.;
    // One native volume texel per near step in low fog. The final
    // step still clips to the actual surface, even for very short rays.
    float width=clamp(.27*rim,scale/64.,64.);
    float start=span.x;
    float stop=min(span.y,limit);
    for(int i=0;i<24 && start<stop;i++){
      float end=min(stop,start+width);
      width*=1.21+.18*smoothstep(220.,1100.,start-span.x);
      float stride=end-start;
      float t=start+jitter*stride;
      // Integrate visible distance too. Weighting the entire ray by its
      // final transmittance lets a tiny residual expose kilometres of
      // haze behind opaque cloud, outlining nearer objects against it.
      path+=trans*stride;
      start=end;
      vec3 p=eye+d*t;
      float lod=log2(max(1.,stride*36./scale));
      float cell=textureLod(wxField,p.xz/4700.,lod+1.).b-.5;
      vec3 q=p/scale;
      float puff=billows(q,lod)-.54;
      float curl=textureLod(wxField,p.xz/(scale*.61),lod+1.).b-.5;
      float h=p.y-wxDeck.x-1.32*rim*cell;
      float edge=min(h,thickness-h)/rim;
      float shape=edge+.74*puff+.65*curl;
      float density=smoothstep(-.37,.61,shape)*(.76+.46*puff+.36*cell);
      if(density<=0.) continue;
      float top=smoothstep(-.18,.96,h/thickness);
      float shade=billows(q+wxSun*.055,lod)-.54;
      float light=clamp(.36+.13*top+.81*(puff-shade)+.87*curl+.62*cell+.17*sunward,0.,1.);
      vec3 base=mix(wxAir*vec3(.38,.45,.55),vec3(.18,.27,.41),top);
      vec3 lit=mix(wxAir*1.38,vec3(.97,.95,.93),top);
      vec3 color=mix(base,lit,light);
      float opacity=1.-exp(-density*extinction*stride);
      scatter+=trans*opacity*color;
      trans*=1.-opacity;
      if(trans<.006) break;
    }
    if(trans>=.006) path+=trans*(limit-start);
    return vec4(scatter,trans);
  }

  // Analytic integral of exponentially thinning mountain air. High,
  // upward rays retain the blue sky above a low inversion.
  float wxAerial(float distanceM,float slope){
    if(distanceM==0. || wxHaze.w==0.) return 1.;
    float rise=distanceM*slope/1200.;
    float avg=abs(rise)<.001 ? 1. : (1.-exp(-rise))/rise;
    return exp(-.00015*wxHaze.w*distanceM*avg*exp(-cameraPosition.y/1200.));
  }

  // RGB is incident radiance after scattering. Alpha is the fraction of
  // surface light transmitted, independent of coverage or glass opacity.
  vec4 wxIntegrate(vec3 surface,vec3 d,float limit){
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x, top=base+wxDeck.y;
    float rim=min(min(240.,wxDeck.y*.55),max(16.+48.*wxHaze.y*wxHaze.y,.28*base));
    // Use the same quadrature nodes for sky and occluders. Rescaling the
    // entire march to each fragment's depth imprints hidden ridgelines
    // into the foreground cloud. Clip only the last step at the surface.
    vec2 deck=wxInterval(base-1.8*rim,top+1.8*rim,d.y,17000.);
    float path=limit;
    vec4 cloud=vec4(0.,0.,0.,1.);
    if(wxDeck.w>0. && min(limit,deck.y)>deck.x)
      cloud=wxStratus(eye,d,deck,rim,sunward,limit,path);
    if(wxDeck.w<1.){
      vec2 span=wxInterval(base,top,d.y,17000.);
      vec4 broken=vec4(0.,0.,0.,1.);
      if(min(limit,span.y)>span.x){
        vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        broken=marchClouds(d,span.x,span.y,mu,horizon,limit);
      }
      path=mix(mix(span.x,limit,broken.a),path,wxDeck.w);
      cloud=mix(broken,cloud,wxDeck.w);
    }
    // Attenuate the background all the way to its surface, but only put
    // foreground haze between the observer and the visible cloud face.
    vec3 haze=wxAir*vec3(.75,.88,1.08)+vec3(.16,.115,.062)*sunward;
    float aerial=wxAerial(limit,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(deck.x,d.y));
    #ifndef WX_SKY
      // Clear-air perspective used to be baked into land and water only.
      // The sky table already includes this part of the light path.
      float clearAir=exp(-limit*.000099*exp(-max(cameraPosition.y+d.y*limit,0.)*.00042));
      vec3 clearTint=vec3(.157,.227,.323);
      if(limit>4000.){
        // Ease distant ridges into the dome before the outer tile cut.
        vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        vec3 sky=mix(vec3(.036,.145,.34),vec3(.29,.54,.79),exp(-2.9*max(d.y,0.)));
        vec3 air=mix(sky,horizon,exp(-7.2*max(d.y,0.)))+vec3(1.,.65,.32)*.34*pow(mu,7.);
        clearTint=mix(clearTint,air,smoothstep(4000.,13000.,limit));
        clearAir*=1.-smoothstep(12000.,15000.,limit);
      }
      scatter+=clearTint*(1.-clearAir)*aerial*cloud.a;
      aerial*=clearAir;
    #endif
    vec2 low=wxInterval(-80.,base+rim,d.y,path);
    float lowLen=low.y-low.x;
    float tau=0.;
    if(lowLen>0. && (wxHaze.x+wxHaze.y)>1e-5){
      // Keep previous samples fixed as a ray lengthens. Switching the
      // whole interval from one midpoint to two left a ring at 160 m.
      float start=low.x;
      float width=160.;
      for(int i=0;i<4 && start<low.y;i++){
        float stepM=i==3 ? low.y-start : min(width,low.y-start);
        vec3 p=eye+d*(start+.5*stepM);
        start+=stepM;
        width*=2.5;
        float n=textureLod(wxField,p.xz/2440.,1.).b;
        float mist=exp(-max(0.,p.y)/(23.+66.*n))*wxHaze.y*(.0004+.003*n*n);
        float shower=wxHaze.x*(.56+.88*n)*(1.-smoothstep(base-rim,base+rim,p.y));
        tau+=(mist+shower)*stepM;
      }
    }
    // Snow scatters most strongly in the first optical depth. Sample
    // advected, vertically compressed scud there, including on sky rays.
    if(wxSnow>0. && lowLen>0.){
      vec3 at=eye+d*(low.x+68.*(1.-exp(-lowLen/136.)));
      float flurry=billows(at*vec3(.0016,.0038,.0016),.65)-.54;
      haze*=1.+wxSnow*(.36*flurry+.075*d.y);
      tau*=1.+wxSnow*.42*flurry;
    }
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    return vec4(surface*trans+wxLight*mix(haze,scatter,lowTrans),trans);
  }
`
