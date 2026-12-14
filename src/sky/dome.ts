// The sky table contains only the smooth scattering terms. Resolve the
// half-degree bodies, point sources and auroral curtains at screen scale.
export const dome = /* glsl */ `
  uniform sampler2D skyView;
  uniform vec3 solar, lunar, pole, disc;
  uniform float sidereal, gain, aurora, seconds;
  varying vec3 ray;

  vec3 stars(vec3 d, float pixel){
    float c=cos(sidereal), s=sin(sidereal);
    vec3 p=(d*c+cross(pole,d)*s+pole*dot(pole,d)*(1.-c))*118.;
    vec3 cell=floor(p);
    vec3 r=fract(cell*vec3(.1031,.1030,.0973));
    r+=dot(r,r.yzx+33.33);
    r=fract((r.xxy+r.yzz)*r.zyx);
    vec3 delta=fract(p)-(.2+.6*r);
    float sigma=max(.072, pixel*70.);
    float intensity=exp(-dot(delta,delta)/(.98*sigma*sigma))*.005/(sigma*sigma);
    return mix(vec3(.65,.78,1.),vec3(1.,.8,.59),r.x)*intensity*pow(r.z,7.);
  }

  // Integrate through a folded east-west sheet from 95 to 200 km high.
  // Fine rays follow the magnetic field. The green lower fringe gives
  // way to a fainter red upper emission.
  vec3 curtains(vec3 d){
    vec3 light=vec3(0.);
    float t=seconds*.021;
    float x=d.x/max(.075,d.y);
    float north=-d.z/max(.075,d.y);
    float bend=.42*sin(2.6*x+t)+.17*sin(6.8*x-t)+.08*sin(14.*x+t);
    float arc=2.65+bend+.16*x;
    float base=arc/max(.1,north);
    float jitter=grain(gl_FragCoord.xy);
    for(int i=0;i<12;i++){
      float h=base+(float(i)+jitter-6.)*.026;
      float u=x*(.74+.26*h);
      float fold=textureLod(wxField,vec2(.11*u+.02*t,.04*t),1.).b-.5;
      float sheet=abs(north*h-arc-.72*fold);
      float bands=textureLod(wxField,vec2(.84*u-.07*t,.04*t),.7).b;
      float a=smoothstep(.94,.99,h)*exp(-max(0.,h-1.)*3.65);
      float power=a*exp(-sheet*sheet*92.)*bands*bands;
      light+=power*mix(vec3(.022,.39,.18),vec3(.28,.044,.16),smoothstep(1.18,1.85,h));
    }
    return light*smoothstep(.13,.32,north)*smoothstep(.07,.2,d.y);
  }

  vec3 radiance(vec3 d){
    float az=dot(d.xz,solar.xz)*inversesqrt(max(1.e-8,dot(d.xz,d.xz)*dot(solar.xz,solar.xz)));
    vec2 uv=sqrt(max(vec2(0.),vec2(.5-.5*az,d.y)));
    vec3 sky=texture2D(skyView,uv*(31./32.)+.5/32.).rgb;
    float pixel=length(dFdy(d));
    float edge=clamp(pixel*.6,.00004,.002);
    float angle=length(d-solar);
    float sun=1.-smoothstep(.00465-edge,.00465+edge,angle);
    sky+=disc*(sun*45.+.008/(.001+angle*angle*38.));
    float dark=1.-smoothstep(-.21,-.055,solar.y);
    float clear=smoothstep(.0,.17,d.y);
    if(dark>0. && d.y>0.){
      sky+=dark*clear*stars(d,pixel)*.23;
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
