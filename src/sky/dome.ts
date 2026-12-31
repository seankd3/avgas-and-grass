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
  // The Milky Way shows the river of light that most of them are part of.
  vec3 stars(vec3 d, float pixel, float moonlight){
    float c=cos(sidereal), s=sin(sidereal);
    float latitude=dot(pole,d);
    vec2 q=mat2(c,s,-s,c)*vec2(d.x,d.y*pole.z-d.z*pole.y);
    // Galactic frame, from right ascension and declination: x to the centre, z to the north pole.
    vec3 sphere=vec3(-q.y,q.x,latitude);
    vec3 g=vec3(dot(sphere,vec3(-.0549,-.8734,-.4839)),dot(sphere,vec3(.4941,-.4448,.7470)),dot(sphere,vec3(-.8677,-.1981,.4560)));
    // Whole turns of the noise, so that it meets itself at the far side.
    float along=atan(g.y,g.x)*.1591549, broad=textureLod(wxField,vec2(3.*along,g.z*.9),3.).b-.5, fine=textureLod(wxField,vec2(9.*along,g.z*2.4+.3),1.).b-.5;
    float inner=.5+.5*g.x, wide=.13+.11*inner*inner, off=(g.z+.05*broad)/wide;
    float river=exp(-off*off)*(.5+.75*inner)*(1.+1.8*broad+1.7*fine);
    // Dust lies along the middle. From the Swan inward it splits the river in two.
    float lane=(g.z-.018-.16*broad-.10*fine)/(.022+.05*inner);
    river=max(0.,river)*(1.-.8*exp(-lane*lane)*smoothstep(-.35,.25,g.x+.9*broad+.6*fine));
    vec2 p=q*(82.*sqrt(2./(1.+latitude)));
    vec3 r=fract(floor(p).xyx*vec3(.1031,.1030,.0973));
    r+=dot(r,r.yzx+33.33);
    r=fract((r.xxy+r.yzz)*r.zyx);
    float air=exp(.184-.184/(d.y+.025));
    vec3 dust=vec3(.0125,.0116,.0100)*river*air*(1.-.92*moonlight);
    // Faint stars crowd along the river and thin out away from it.
    if(r.z>mix(.07,.7,min(1.,river))) return dust;
    vec2 delta=fract(p)-(.19+.62*r.xy);
    // Undo local stretching so bright stars stay round. Conserve their
    // energy as the one-pixel core widens at lower render resolutions.
    float radial=dot(delta,p)*inversesqrt(max(1.e-6,dot(p,p)));
    float k=.5*(1.+latitude);
    float dist2=dot(delta,delta)*k+radial*radial*(1./k-k);
    float sigma=clamp(pixel*56.,.037,.11);
    float flux=min(1.8,.0045*pow(max(r.z,.0001),-.9));
    float intensity=exp(-dist2/(sigma*sigma))*.0036/(sigma*sigma)*flux*air;
    float warm=fract(37.*r.x+19.*r.y);
    vec3 color=mix(vec3(.71,.84,1.),vec3(1.,.79,.58),warm);
    return dust+color*mix(vec3(1.,.72,.5),vec3(1.),air)*intensity;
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

  // The near side with its north up: the dark seas from rim to rim, and bright Tycho low down.
  float moonFace(vec2 p){
    const vec4 seas[10]=vec4[10](vec4(-.23,.54,.36,.33),vec4(.27,.47,.21,.20),vec4(.51,.15,.26,.21),vec4(.82,.29,.09,.13),
      vec4(.77,-.14,.14,.21),vec4(.55,-.26,.10,.10),vec4(-.76,.22,.20,.44),vec4(-.27,-.35,.22,.18),vec4(-.57,-.41,.13,.12),vec4(-.42,.02,.26,.20));
    float ragged=.6*textureLod(wxField,p*.17+.2,1.).b+.4*textureLod(wxField,p*.53+.7,1.).b-.5, sea=0.;
    for(int i=0;i<10;i++){ vec2 q=(p-seas[i].xy)/seas[i].zw; sea+=exp(-1.1*dot(q,q)); }
    // Neighbouring seas run into one another through ragged straits.
    sea=smoothstep(.22,.75,sea+1.5*ragged);
    vec2 ray=p-vec2(-.14,-.68);
    return 1.+.35*ragged-.62*sea+.28*exp(-dot(ray,ray)*90.)+.08*exp(-dot(ray,ray)*6.);
  }

  vec3 radiance(vec3 d){
    float veil=iceVeil(d);
    vec3 sky=iceCloud(skyScatter(d),d,solar,veil);
    float pixel=length(dFdy(d));
    float edge=clamp(pixel*.6,.00004,.002);
    float angle=length(d-solar);
    float sun=1.-smoothstep(.00465-edge,.00465+edge,angle);
    // Haze throws most of its light nearly straight on, so the sky about the sun is burnt out for
    // a few degrees and stays bright for ten.
    sky+=disc*(sun*60.+.0042/(.00028+angle*angle)+.05*exp(-angle*7.));
    float clear=smoothstep(.0,.17,d.y);
    vec3 delta=(d-lunar)/.00452;
    float r2=dot(delta,delta);
    float phase=.5-.5*dot(lunar,solar);
    if(starLight>0. && d.y>0. && r2>1.){
      sky+=stars(d,pixel,phase*smoothstep(-.02,.2,lunar.y))*(.32*starLight*(1.-.6*veil));
      if(aurora>0. && d.z<0. && d.y>.22) sky+=curtains(d)*aurora*.16;
    }
    sky+=vec3(.004,.006,.009)*phase*clear/(1.+r2*.002)+vec3(.012,.013,.014)*phase*clear/(1.+r2*.12);
    sky+=(4.4/12.566)*disc*iceSky(d,solar,veil);
    if(disc.r<=0.) sky+=vec3(.0021,.0026,.0032)*phase*iceSky(d,lunar,veil);
    if(r2<2.5){
      float facing=sqrt(max(0.,1.-r2)), sunward=max(0.,dot(delta-lunar*facing,solar));
      // Dust throws light back the way it came, so a full moon is as bright at its rim as in the
      // middle. The eye opens for the night land, never for the moon: it stays just short of white.
      float lit=2.*sunward/(sunward+facing+.02);
      vec3 across=normalize(cross(lunar,pole));
      sky+=vec3(1.,.95,.85)*(.13*lit*moonFace(vec2(dot(delta,across),dot(delta,cross(across,lunar)))))
        *(1.-smoothstep(.00452-edge,.00452+edge,sqrt(r2)*.00452));
    }
    return sky*gain;
  }
`
