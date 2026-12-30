import { drawnGround, skyBend } from './haze'
import { haloes } from './optics'

// Sample the same smooth background along a dome or a distant surface ray.
// The lookup is single-level and may run inside a distance branch.
export const scattering = /* glsl */ `
  #ifndef SKY_SCATTER
  #define SKY_SCATTER
  uniform sampler2D skyView;
  uniform vec3 solar;
  uniform float gain;
  ${skyBend}
  // Cosine of the bearing off the sun. Below the horizon go by the whole angle off it, down as well
  // as round, so the glow fades towards the feet instead of drawing in to a point there.
  float skyBearing(vec3 d){
    float az=dot(d.xz,solar.xz)*inversesqrt(max(1.e-8,dot(d.xz,d.xz)*dot(solar.xz,solar.xz)));
    return d.y<0. ? max(-1.,dot(d,solar)*inversesqrt(max(1.e-8,dot(solar.xz,solar.xz)))) : az;
  }
  vec3 skyAt(vec3 d,float az){
    vec2 uv=sqrt(max(vec2(0.),vec2(.5-.5*az,wxBend(d.y,abs(cameraPosition.y)/${drawnGround.toFixed(1)}))));
    return textureLod(skyView,uv*(31./32.)+.5/32.,0.).rgb;
  }
  vec3 skyScatter(vec3 d){ return skyAt(d,skyBearing(d)); }
  #endif
`

// The sky table contains only the smooth scattering terms. Resolve the
// half-degree bodies, point sources and auroral curtains at screen scale.
export const dome = /* glsl */ `
  ${scattering}
  uniform vec3 lunar, pole, disc;
  uniform float sidereal, starLight, aurora, seconds;
  ${haloes}
  varying vec3 ray;

  // Lambert equal-area disc about the celestial pole. Its singularity
  // stays below the horizon at 62 N. Rotate the whole catalogue around
  // Polaris without cell seams at the meridian or the zenith.
  vec3 stars(vec3 d, float pixel){
    float c=cos(sidereal), s=sin(sidereal);
    float latitude=dot(pole,d);
    vec2 q=vec2(d.x,d.y*pole.z-d.z*pole.y);
    vec2 p=mat2(c,s,-s,c)*q*(82.*sqrt(2./(1.+latitude)));
    vec3 r=fract(floor(p).xyx*vec3(.1031,.1030,.0973));
    r+=dot(r,r.yzx+33.33);
    r=fract((r.xxy+r.yzz)*r.zyx);
    if(r.z>.12) return vec3(0.);
    vec2 delta=fract(p)-(.19+.62*r.xy);
    // Undo local stretching so bright stars stay round. Conserve their
    // energy as the one-pixel core widens at lower render resolutions.
    float radial=dot(delta,p)*inversesqrt(max(1.e-6,dot(p,p)));
    float k=.5*(1.+latitude);
    float dist2=dot(delta,delta)*k+radial*radial*(1./k-k);
    float sigma=clamp(pixel*56.,.037,.11);
    float flux=min(1.8,.0018*pow(max(r.z,.0001),-1.12));
    float air=exp(.184-.184/(d.y+.025));
    float intensity=exp(-dist2/(sigma*sigma))*.0036/(sigma*sigma)*flux*air;
    float warm=fract(37.*r.x+19.*r.y);
    vec3 color=mix(vec3(.71,.84,1.),vec3(1.,.79,.58),warm);
    return color*mix(vec3(1.,.72,.5),vec3(1.),air)*intensity;
  }

  // Trace an east-west curtain in units of 100 km. Each slice broadens
  // with viewing angle, keeping the same twelve samples through the folds.
  vec3 curtains(vec3 d){
    float x=d.x/d.y, north=-d.z/d.y;
    float t=seconds*.045;
    float bend=.24*sin(2.6*x+t)+.13*sin(6.8*x-.7*t)+.05*sin(14.*x+t);
    float fold=textureLod(wxField,vec2(.16*x+.017*t,.025*t),1.).b-.5;
    float arc=1.05+bend+.65*fold+.11*x;
    float slice=north*.085;
    float variance=.0025+slice*slice/12.;
    float sheet=north*.94-arc;
    float activity=smoothstep(-.21,.09,fold)*smoothstep(.16,.44,north)
      *(1.-smoothstep(1.42,2.1,north))*(1.-smoothstep(1.,2.3,abs(x)));
    if(activity<=0.) return vec3(0.);
    vec3 light=vec3(0.);
    for(int i=0;i<12;i++){
      float h=.94+float(i)*.085;
      float u=.84*x*(.78+.22*h)-.038*t+.08*fold;
      float rays=smoothstep(.29,.72,textureLod(wxField,vec2(u,.026*t),.7).b);
      float fringe=smoothstep(.91,1.04,h+.065*rays);
      float s=sheet+slice*float(i);
      float emission=exp(-.5*s*s/variance-2.55*max(0.,h-1.));
      vec3 band=mix(vec3(.045,.42,.19),vec3(.26,.072,.39),smoothstep(1.13,1.68,h));
      light+=band*emission*fringe*(.08+.92*rays*rays);
    }
    return light*activity*sqrt(.0025/variance);
  }

  vec3 radiance(vec3 d){
    float veil=iceVeil(d);
    vec3 sky=iceCloud(skyScatter(d),d,solar,veil);
    float pixel=length(dFdy(d));
    float edge=clamp(pixel*.6,.00004,.002);
    float angle=length(d-solar);
    float sun=1.-smoothstep(.00465-edge,.00465+edge,angle);
    sky+=disc*(sun*45.+.008/(.001+angle*angle*38.));
    float clear=smoothstep(.0,.17,d.y);
    vec3 delta=(d-lunar)/.00452;
    float r2=dot(delta,delta);
    if(starLight>0. && d.y>0. && r2>1.){
      sky+=stars(d,pixel)*(.32*starLight*(1.-.6*veil));
      if(aurora>0. && d.z<0. && d.y>.22) sky+=curtains(d)*aurora*.16;
    }
    float phase=.5-.5*dot(lunar,solar);
    sky+=vec3(.004,.006,.009)*phase*clear/(1.+r2*.002);
    sky+=(4.4/12.566)*disc*iceSky(d,solar,veil);
    if(disc.r<=0.) sky+=vec3(.0021,.0026,.0032)*phase*iceSky(d,lunar,veil);
    if(r2<2.5){
      vec3 normal=delta-lunar*sqrt(max(0.,1.-r2));
      float maria=textureLod(wxField,normal.xy*.1,1.).b;
      float lit=max(0.,dot(normal,solar))*(.8+.6*maria);
      sky+=vec3(1.,.94,.82)*lit*(1.-smoothstep(.00452-edge,.00452+edge,sqrt(r2)*.00452));
    }
    return sky*gain;
  }
`
