import * as T from 'three'
import { sides, type Solid } from './solid'

/** How many of the solid things standing nearest the eye show in puddles and throw a lamp's shadow. */
const most = 10
/** They are looked for this far off, m, and again once the eye has moved this far. */
const reach = 45, step = 1.5
/**
 * Two rows to a thing: where its middle stands from the eye and its half sides, then its foot and
 * top from the eye and which way it is turned. Counted from the eye, for far from home a float is coarse.
 */
export const standing = { value: Array.from({ length: 2 * most }, () => new T.Vector4()) }
const met: { o: Solid; away: number }[] = [], from = new T.Vector3(Infinity, 0, 0)

/** Pick what stands about the eye. */
export function lookAbout(eye: T.Vector3, lists: Iterable<readonly Solid[]>) {
  if (from.distanceToSquared(eye) > step * step) {
    from.copy(eye)
    met.length = 0
    // Low heaps are no boxes, and hardly show.
    for (const list of lists) for (const o of list) {
      const away = Math.hypot(Math.max(0, Math.abs(o.x - eye.x) - o.w / 2), Math.max(0, Math.abs(o.z - eye.z) - o.d / 2))
      if (away < reach && o.h > 0.6 && Math.abs(o.y - eye.y) < 30) met.push({ o, away })
    }
    met.sort((a, b) => a.away - b.away)
    met.length = Math.min(met.length, most)
  }
  for (let i = 0; i < most; i++) {
    const [place, turn] = [standing.value[2 * i], standing.value[2 * i + 1]]
    if (!met[i]) {
      place.set(0, 0, 0, 0)
      continue
    }
    const { x, y, z, w, d, h, yaw = 0 } = sides(met[i].o) as Solid & { yaw?: number }
    place.set(x - eye.x, z - eye.z, w / 2, d / 2)
    turn.set(y - eye.y, y + h - eye.y, Math.cos(yaw), -Math.sin(yaw))
  }
}

/** How far along `way` from `at`, a place counted from the eye, the nearest of those is met, and the face that is met. */
export const standingLib = /* glsl */ `
  uniform vec4 standing[${2 * most}];
  float standingAlong(vec3 at,vec3 way,out vec3 side){
    float best=1e6;
    side=vec3(0.);
    for(int i=0;i<${most};i++){
      vec4 place=standing[2*i], turn=standing[2*i+1];
      if(place.z<=0.) break;
      vec2 d=at.xz-place.xy, v=way.xz;
      vec3 p=vec3(d.x*turn.z+d.y*turn.w,at.y-.5*(turn.x+turn.y),d.y*turn.z-d.x*turn.w);
      vec3 r=vec3(v.x*turn.z+v.y*turn.w,way.y,v.y*turn.z-v.x*turn.w);
      vec3 n=1./mix(r,vec3(1e-5),lessThan(abs(r),vec3(1e-5)));
      vec3 k=abs(n)*vec3(place.z,.5*(turn.y-turn.x),place.w), a=-n*p-k, b=-n*p+k;
      float near=max(a.x,max(a.y,a.z)), far=min(b.x,min(b.y,b.z));
      if(far<max(near,0.) || near>=best) continue;
      best=max(near,0.);
      vec3 s=-sign(r)*step(vec3(near),a);
      side=vec3(s.x*turn.z-s.z*turn.w,s.y,s.z*turn.z+s.x*turn.w);
    }
    return best;
  }
`

/**
 * What still water or a pane shows along `r`, seen from `at` in the world: the sky that is up, the clouds
 * in it, and a low band of land with trees along its top. It reads the \`wear\` map.
 */
export const mirrorLib = /* glsl */ `
  vec3 mirrored(vec3 at,vec3 r){
    #ifdef WX_CLOUD_LIGHT
      vec3 even=wxLight*wxAirColor(0.);
      float up=max(r.y,.012);
      vec3 sky=skyScatter(normalize(vec3(r.x,up,r.z)))*gain;
      // The cloud's own shadow map tells how thick it stands where this ray meets it.
      float high=wxDeck.x+.3*wxDeck.y-at.y;
      if(high>0.){
        float thick=1.-smoothstep(.28,.97,wxColumn(at.xz+r.xz*(high/up)));
        vec3 white=wxLight*wxAirColor(pow(max(0.,dot(r,wxSun)),5.));
        sky=mix(sky,white*mix(1.12,.62,thick),smoothstep(.04,.5,thick)*smoothstep(.02,.1,r.y));
      }
      sky=mix(sky,even,wxHaze.w);
    #else
      vec3 even=vec3(.8), sky=mix(vec3(.5,.56,.62),vec3(.16,.27,.45),smoothstep(0.,.6,r.y));
    #endif
    vec2 way=normalize(r.xz+vec2(1e-5));
    float land=.022+.075*texture2D(wear,way*.13+.4).a, trees=.02*texture2D(wear,way*2.3).b;
    float soft=.004+fwidth(r.y);
    vec3 woods=mix(even*vec3(.085,.105,.062)*(.7+.6*texture2D(wear,way*1.1+r.y).b),sky,.22);
    vec3 yard=even*vec3(.21,.185,.15);
    return mix(mix(yard,woods,smoothstep(-.035,-.012,r.y)),sky,smoothstep(-soft,soft,r.y-land-trees));
  }
`
