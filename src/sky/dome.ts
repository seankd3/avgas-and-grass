// Sample the same smooth background along a dome or a distant surface ray.
// The lookup is single-level and may run inside a distance branch.
export const scattering = /* glsl */ `
  uniform sampler2D skyView;
  uniform vec3 solar;
  uniform float gain;
  vec3 skyScatter(vec3 d){
    float az=dot(d.xz,solar.xz)*inversesqrt(max(1.e-8,dot(d.xz,d.xz)*dot(solar.xz,solar.xz)));
    vec2 uv=sqrt(max(vec2(0.),vec2(.5-.5*az,d.y)));
    return textureLod(skyView,uv*(31./32.)+.5/32.,0.).rgb;
  }
`

// The sky table contains only the smooth scattering terms. Resolve the
// half-degree bodies, point sources and auroral curtains at screen scale.
export const dome = /* glsl */ `
  ${scattering}
  uniform vec3 lunar, pole, disc;
  uniform float sidereal, aurora, seconds;
  varying vec3 ray;

  // One star per cell. Brightness follows a steep power law, so a few
  // confident stars stand among many faint ones. Bright stars come out
  // first at dusk, and every star dims and reddens with air mass.
  vec3 stars(vec3 d, float pixel){
    float c=cos(sidereal), s=sin(sidereal);
    vec3 p=(d*c+cross(pole,d)*s+pole*dot(pole,d)*(1.-c))*118.;
    vec3 cell=floor(p);
    vec3 r=fract(cell*vec3(.1031,.1030,.0973));
    r+=dot(r,r.yzx+33.33);
    r=fract((r.xxy+r.yzz)*r.zyx);
    vec3 delta=fract(p)-(.2+.6*r);
    float sigma=max(.072, pixel*85.);
    float flux=min(1.5,.003*pow(max(r.z,.0004),-1.15));
    float dusk=1.;
    if(solar.y>-.21){
      float early=clamp(2.*flux-.04,0.,1.);
      dusk=1.-smoothstep(mix(-.21,-.10,early),mix(-.12,-.04,early),solar.y);
    }
    float air=exp(.184-.184/(d.y+.025));
    float intensity=exp(-dot(delta,delta)/(.98*sigma*sigma))*.005/(sigma*sigma)*flux*dusk*air;
    return mix(vec3(.65,.78,1.),vec3(1.,.8,.59),r.x)*mix(vec3(1.,.72,.5),vec3(1.),air)*intensity;
  }

  // Integrate through a folded east-west sheet from 95 to 200 km high.
  // Fine rays follow the magnetic field and hang to uneven depths, giving
  // a ragged lower edge. Faint rays and folds drop out to leave dark gaps.
  // The green lower fringe gives way to a fainter red upper emission.
  // Each step stands for a .026 slice of height. Widening the sheet by
  // that slice smooths the sum without a screen-space jitter. The broad
  // fold barely moves across the slice, so one fetch serves every step.
  vec3 curtains(vec3 d){
    vec3 light=vec3(0.);
    float t=seconds*.021;
    float x=d.x/max(.075,d.y);
    float north=-d.z/max(.075,d.y);
    float bend=.42*sin(2.6*x+t)+.17*sin(6.8*x-t)+.08*sin(14.*x+t);
    float arc=2.65+bend+.16*x;
    float base=arc/max(.1,north);
    float slice=north*.026;
    float width=.0054+slice*slice/12.;
    float k=.5/width;
    float fold=textureLod(wxField,vec2(.11*x*(.74+.26*base)+.02*t,.04*t),1.).b-.5;
    float sheet=north*base-arc-.72*fold;
    for(int i=0;i<12;i++){
      float o=float(i)-5.5;
      float h=base+o*.026;
      float rays=clamp(2.*textureLod(wxField,vec2(.84*x*(.74+.26*h)-.07*t,.04*t),.7).b-.64,0.,1.);
      float a=clamp((h-.95+.075*rays)*21.7,0.,1.)*exp(-max(0.,h-1.)*3.65);
      float s=sheet+slice*o;
      light+=a*exp(-k*s*s)*rays*rays*mix(vec3(.05,.39,.2),vec3(.22,.045,.085),smoothstep(1.18,1.85,h));
    }
    return light*clamp(3.3*fold+.67,0.,1.)*2.*sqrt(.0054/width)*smoothstep(.13,.32,north)*smoothstep(.07,.2,d.y);
  }

  vec3 radiance(vec3 d){
    vec3 sky=skyScatter(d);
    float pixel=length(dFdy(d));
    float edge=clamp(pixel*.6,.00004,.002);
    float angle=length(d-solar);
    float sun=1.-smoothstep(.00465-edge,.00465+edge,angle);
    sky+=disc*(sun*45.+.008/(.001+angle*angle*38.));
    float clear=smoothstep(.0,.17,d.y);
    if(solar.y<-.04 && d.y>0.){
      sky+=stars(d,pixel)*.23;
      if(aurora>.001 && d.z<0.) sky+=curtains(d)*aurora*.16;
    }
    vec3 delta=(d-lunar)/.00452;
    float r2=dot(delta,delta);
    float phase=.5-.5*dot(lunar,solar);
    sky+=vec3(.004,.006,.009)*phase*clear/(1.+r2*.002);
    if(r2<2.5){
      vec3 normal=delta-lunar*sqrt(max(0.,1.-r2));
      float maria=textureLod(wxField,normal.xy*.1,1.).b;
      float lit=max(0.,dot(normal,solar))*(.8+.6*maria);
      sky+=vec3(1.,.94,.82)*lit*(1.-smoothstep(.00452-edge,.00452+edge,sqrt(r2)*.00452));
    }
    return sky*gain;
  }
`
