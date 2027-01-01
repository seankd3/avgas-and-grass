import * as T from 'three'
import { seaUniforms, seaVertex } from '../env/water/seaWaves'
import { clamp, smooth } from '../land'
import { airLights } from './air'
import { attributes, pool } from './particles'
import { wakeAngle } from './stream'

// What a tyre, a float or the blast of the propeller leaves on open water. Every mark lies on the
// waves the water is drawn with and drifts with the current. A wake is laid in ribbons: an arm is a
// wave running out from the hull, and a lane is the water it has beaten white.
const arm = 1, lane = 2, blown = 4
const flatSea = () => {
  const map = new T.DataTexture(new Uint8Array(4), 1, 1)
  map.needsUpdate = true
  return map
}
/** Until there are waves to lie on. */
function calm() {
  const still = { value: flatSea() }
  return { seaLong: still, seaShort: still, seaGain: still, seaFar: { value: new T.Vector4() } }
}

function material(field: T.Texture) {
  const made = new T.ShaderMaterial({
    name: 'Wakes',
    fog: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { now: { value: 0 }, field: { value: field }, foam: { value: new T.Color(0.78, 0.82, 0.83) }, ...airLights, ...calm() },
    vertexShader:
      attributes +
      /* glsl */ `
      // How a piece of ribbon begins, which is how the last one ended: the angle across it, its width, run and tint.a.
      attribute vec4 before;
      ${seaVertex}
      varying vec2 on;
      varying vec3 where;
      varying float way, seconds, worn;
      flat varying float ends;
      varying vec2 out2;
      void main(){
        vec4 mvPosition = vec4(0.,0.,1.,1.);
        gl_Position = vec4(2.,2.,2.,1.);
        float t = max(0.,now-birth.w);
        worn = t/motion.w;
        if(worn>=1.) return;
        // A part mark in the kind says which end of a ribbon this piece is.
        kind = floor(shape.z);
        ends = shape.z-kind;
        uvFx = vec2(shape.y<0. ? -position.x : position.x,position.y); // outward, for an arm
        way = position.y*.5+.5;
        color = vec4(0.,0.,0.,tint.a);
        vec3 p = birth.xyz;
        seconds = t;
        // The tint carries the current (m/s, world x and z) and how deep the water is.
        if(kind==${blown}.){
          // A patch of ruffled water, driven off by the blast and spreading as it slows.
          float pace = length(motion.xz);
          out2 = pace>.001 ? motion.xz/pace : vec2(0.,1.);
          float ran = (1.-exp(-1.1*t))/1.1, radius = shape.x+shape.y*ran;
          on = vec2(position.x*1.35,position.y)*radius;
          p.xz += out2*(on.x+pace*ran)+vec2(-out2.y,out2.x)*on.y+tint.rg*t;
        }else{
          // shape.w is how long the piece took to lay, so both ends are the right age.
          float age = t+(1.-way)*shape.w;
          seconds = age;
          worn = age/motion.w;
          bool first = way<.5;
          vec2 across = first ? vec2(cos(before.x),sin(before.x))
            : dot(motion.xz,motion.xz)>.000001 ? normalize(vec2(-motion.z,motion.x)) : vec2(1.,0.);
          if(first) color.a = before.w;
          float spread = (1.-exp(-.32*age))/.32;
          // An arm's run outward, m/s.
          float run = first ? before.z : shape.y;
          out2 = across*(shape.y<0. ? -1. : 1.);
          float width = (first ? before.y : shape.x)*(1.+.75*sqrt(age))+spread*.13*abs(run);
          p.xz += way*motion.xz;
          on = p.xz+across*(run*spread+position.x*width);
          p.y += way*motion.y;
          p.xz = on+tint.rg*age;
        }
        vec4 sea = seaAt(p.xz);
        float range = length(p-cameraPosition), reach = 1.-smoothstep(45.,78.,range);
        if(reach>0. && sea.x+sea.y>0.) p.y += reach*seaDepth(tint.b,sea)*seaHeight(p.xz,sea);
        where = p;
        mvPosition = viewMatrix*vec4(p,1.);
        // The water's own cells are flat between their corners, and cut a hand's breadth into this.
        gl_Position = projectionMatrix*vec4(mvPosition.xyz*(1.-min(.03,.045/max(range,.01)+min(.002,range*.000004))),1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 color;
      varying vec2 uvFx, on;
      varying vec3 where;
      varying float way, seconds, worn;
      flat varying float kind, ends;
      varying vec2 out2;
      uniform sampler2D field;
      uniform vec3 airSun, airSky, airDir, foam;
      // Water leaning by a slope: the sky it mirrors there over the dark of the deep, and how far
      // that is from what level water shows.
      vec4 leaning(vec2 slope, vec3 look, vec3 light){
        vec3 n = normalize(vec3(-slope.x,1.,-slope.y)), mirror = reflect(look,n);
        float turned = abs(mirror.y+look.y);
        mirror = normalize(vec3(mirror.x,max(.03,mirror.y),mirror.z));
        vec3 above = airSky;
        #ifdef WX_CLOUD_LIGHT
          above = mix(skyScatter(mirror)*gain,wxLight*wxAirColor(0.)*(1.+2.*mirror.y*wxHaze.w),max(wxHaze.w,.6*wxDeck.z));
        #endif
        float graze = 1.-clamp(dot(-look,n),0.,1.);
        float fresnel = .02+.98*graze*graze*graze*graze*graze;
        return vec4(above*fresnel+vec3(.011,.030,.034)*light*(1.-fresnel),smoothstep(.0,.3,turned));
      }
      // The sun in water leaning by a slope and rough with ripples, for each unit of airSun. They hide half of it from each other.
      float glint(vec2 slope, vec3 look){
        vec3 h = normalize(airDir-look);
        if(airDir.y<=0. || h.y<.05) return 0.;
        vec2 off = slope+h.xz/h.y;
        float graze = 1.-max(0.,dot(h,airDir));
        float fresnel = .02+.98*graze*graze*graze*graze*graze;
        return min(4.,fresnel*5.*exp(-dot(off,off)/.1)/(4.*max(.15,-look.y)*h.y*h.y*h.y*h.y));
      }
      void main(){
        float side = abs(uvFx.x), cloud = 1.;
        #ifdef WX_CLOUD_LIGHT
          cloud = wxDirect(where);
        #endif
        vec3 light = airSun*max(0.,airDir.y)*cloud+airSky, look = normalize(where-cameraPosition);
        // Each reading turned and bent by the one before, so the tile never shows.
        float big = texture2D(field,on*.13).r;
        vec2 bent = mat2(.80,.60,-.60,.80)*on+.9*(big-.5);
        float mid = texture2D(field,bent*.37+.31).r;
        bent = mat2(.36,.93,-.93,.36)*bent+.45*(mid-.5);
        float fine = texture2D(field,bent*.94).r, specks = texture2D(field,bent.yx*2.1+.6).r;
        float froth = .4*big+.42*mid+.38*fine-.1, white = 0.;
        // Froth stands in heaps, lit on the side to the sun.
        float heaped = fine-texture2D(field,bent*.94+.012*vec2(dot(airDir.xz,vec2(-.27,-.96)),dot(airDir.xz,vec2(.96,-.27)))).r;
        float glow = .8+.45*(specks-.5)+1.1*heaped;
        vec4 body = vec4(0.);
        if(kind==${lane}.){
          // Beaten solid white at first. Then the bubbles rise and burst, and it opens into rags and threads.
          float edge = max(0.,side+.7*(big-.5)+.35*(mid-.5));
          float need = mix(.2,.76,1.-exp(-.6*seconds))+.42*edge*edge;
          float web = 1.-smoothstep(.01,.075,abs(.6*mid+.4*fine-.5));
          float thick = froth+.2*(specks-.5)-need;
          white = max(.94*smoothstep(-.1,.2,thick),.5*web*smoothstep(-.3,.02,thick));
          glow *= mix(.72,1.08,smoothstep(-.05,.4,thick));
          // The finest bubbles hang under the surface and turn it to milk.
          float milk = .5*exp(-.45*seconds)*(1.-smoothstep(.2,1.,side+.5*(big-.5)))*(1.-smoothstep(.7,1.,side));
          body = vec4(vec3(.16,.30,.31)*light,milk);
        }else if(kind==${arm}.){
          // One wave with its crest outside and a trough to each side, breaking near the hull.
          float o = uvFx.x-.1+.35*(big-.5), crest = exp(-9.*o*o), edge = 1.-smoothstep(.55,1.,side);
          vec2 slope = edge*exp(-.25*seconds)*((.45*sin(6.5*o)*exp(-4.*o*o)*mix(.55,1.1,mid))*-out2+.2*exp(-3.*o*o)*vec2(mid-.5,fine-.5));
          // Only what the leaning takes from the water already drawn there, or adds to it.
          vec3 level = leaning(vec2(0.),look,light).rgb+airSun*cloud*glint(vec2(0.),look);
          vec3 change = leaning(slope,look,light).rgb+airSun*cloud*glint(slope,look)-level;
          // Light is laid on thinly, so the water's own colour stays under it.
          const vec3 eye = vec3(.3,.6,.1);
          float most = max(abs(change.r),max(abs(change.g),abs(change.b)));
          body.a = .8*most/(most+mix(1.,8.,step(0.,dot(change,eye)))*dot(level,eye)+.0001);
          body.rgb = max(vec3(0.),level+.8*change/max(body.a,.0001));
          white = crest*smoothstep(.3+.75*seconds,.62+.75*seconds,froth+.12*crest);
        }else{
          // Ripples a hand or two long run off before the blast, in ragged gusts.
          float torn = texture2D(field,on*.11).r;
          vec2 q = on-vec2(1.1*seconds,0.)+1.3*(torn-.5);
          vec2 a = q*vec2(.41,.24), b = mat2(.82,.57,-.57,.82)*q*vec2(1.07,.63)+.37;
          float lift = texture2D(field,a+vec2(.012,0.)).r-texture2D(field,a-vec2(.012,0.)).r
            +.7*(texture2D(field,b+vec2(.012,0.)).r-texture2D(field,b-vec2(.012,0.)).r);
          float r = length(uvFx);
          float gust = (1.-smoothstep(.25,1.,r+.9*(torn-.5)))*(1.-smoothstep(.75,1.,r));
          vec2 slope = vec2(out2.x*lift-out2.y*(torn-.5)*.12,out2.y*lift+out2.x*(torn-.5)*.12);
          body = leaning(slope,look,light);
          body.a = .42*gust*max(body.a,.25);
        }
        // It breaks up into froth where it begins and where it ends.
        if(ends>0.){
          float open = smoothstep(0.,.55,(ends<.4 ? way : 1.-way)*1.35-.35*big-.2*side);
          white *= open;
          body.a *= open;
        }
        if(kind!=${blown}.) white *= 1.-smoothstep(.7,1.,side);
        float old = 1.-smoothstep(.35,1.,worn);
        white *= old*color.a;
        body.a *= old*color.a;
        float all = white+body.a*(1.-white);
        if(all<.004) discard;
        vec3 shown = (foam*light*glow*white+body.rgb*body.a*(1.-white))/all;
        gl_FragColor = vec4(shown,all);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  // It is lit here, in the scene's own units.
  made.userData.sceneLit = true
  return made
}

/** The ribbons a hull lays: an arm off each side, and its lane. */
const perFloat = 3
export function wakes(scene: T.Scene, field: T.Texture) {
  const marks = pool(scene, 2048, material(field), 'before')
  const drawn = marks.mesh.material as T.ShaderMaterial
  // Slots 0 and 1 are the tyres' outer arms and 2 and 3 their lanes. Then three for each float.
  const ribbons = Array.from({ length: 4 + 2 * perFloat }, () => ({
    kind: -1, at: new T.Vector3(), time: 0,
    /** The last piece laid, to run it out from when the ribbon ends. */
    way: new T.Vector3(), took: 0, life: 0, alpha: 0, width: 0, run: 0, tint: new T.Color(),
    /** The angle across it there. */
    across: 0,
  }))
  const before = [0, 0, 0, 0]
  const way = new T.Vector3(), tint = new T.Color()
  function lay(i: number, kind: number, at: T.Vector3, time: number, step: number, width: number, run: number, alpha: number, life: number) {
    const r = ribbons[i]
    way.subVectors(at, r.at)
    const length = way.length()
    if (!(length < Infinity) || !Number.isFinite(time)) return finish(i)
    if (r.kind === kind && length < 8 && time - r.time < 0.5) {
      if (length < step) return
      const took = time - r.time, across = Math.atan2(way.x, -way.z)
      // Skidding round on itself, it starts again.
      if (r.took && Math.cos(across - r.across) < 0.2) finish(i)
      Object.assign(before, [r.took ? r.across : across, r.width, r.run, r.alpha])
      marks.add(r.at, time, way.x, way.y, way.z, life, tint, alpha, width, run, r.took ? kind : kind + 0.25, took, before)
      r.way.copy(way)
      r.tint.copy(tint)
      Object.assign(r, { took, life, across })
    } else r.took = 0
    Object.assign(r, { alpha, width, run })
    r.kind = kind
    r.at.copy(at)
    r.time = time
  }
  function finish(i: number) {
    const r = ribbons[i]
    if (r.kind >= 0 && r.took) {
      Object.assign(before, [r.across, r.width, r.run, r.alpha])
      marks.add(r.at, r.time + r.took, r.way.x, r.way.y, r.way.z, r.life, r.tint, r.alpha, r.width, r.run, r.kind + 0.5, r.took, before)
    }
    r.kind = -1
    r.took = 0
  }
  const stepAt = (speed: number) => 0.2 + 0.03 * Math.min(40, speed)
  return {
    /** A tyre that skims: one arm outboard of it and a lane behind it. */
    tyre(i: number, at: T.Vector3, time: number, speed: number, depth: number, flowX: number, flowZ: number) {
      const pace = clamp(speed / 24), body = 0.35 + 0.65 * smooth(0.01, 0.4, depth), step = stepAt(speed)
      tint.setRGB(flowX, flowZ, depth, T.LinearSRGBColorSpace)
      const run = speed * Math.min(1.2, Math.tan(wakeAngle(speed, depth)))
      lay(i, arm, at, time, step, 0.13 + 0.22 * pace, (i ? 1 : -1) * run, (0.35 + 0.65 * pace) * body, 3.2)
      lay(i + 2, lane, at, time, step, 0.09 + 0.12 * pace, 0, (0.3 + 0.6 * pace) * body, 5.5)
    },
    /** A float: `bow` is where its bottom meets the water and `stern` where it leaves it. */
    float(i: number, bow: readonly [T.Vector3, T.Vector3], stern: T.Vector3, half: number, time: number, speed: number, run: number, depth: number, flowX: number, flowZ: number) {
      const first = 4 + perFloat * i, step = stepAt(speed), making = smooth(1, 5, speed)
      tint.setRGB(flowX, flowZ, depth, T.LinearSRGBColorSpace)
      for (let k = 0; k < 2; k++) lay(first + k, arm, bow[k], time, step, 0.28 + 0.16 * making, (k ? 1 : -1) * run, (0.25 + 0.7 * making) * (k === i ? 1 : 0.4), 4.5)
      lay(first + 2, lane, stern, time, step, half, 0, 0.12 + 0.88 * smooth(1.5, 7, speed), 5 + 5 * making)
    },
    /** Water ruffled by the propeller's blast, blown along (dx, dz) at so many metres a second. */
    ruffle(at: T.Vector3, time: number, radius: number, growth: number, life: number, alpha: number, dx: number, dz: number, depth: number, flowX: number, flowZ: number) {
      tint.setRGB(flowX, flowZ, depth, T.LinearSRGBColorSpace)
      marks.add(at, time, dx, 0, dz, life, tint, alpha, radius, growth, blown, 0)
    },
    /** One tyre, or one float, is out of the water. */
    leave(i: number) {
      for (const k of [i, i + 2]) finish(k)
      for (let k = 0; k < perFloat; k++) finish(4 + perFloat * i + k)
    },
    reset() {
      ribbons.forEach((_, i) => finish(i))
      marks.reset()
    },
    update(time: number) {
      const sea = seaUniforms()
      if (sea && drawn.uniforms.seaGain !== sea.seaGain) Object.assign(drawn.uniforms, sea)
      marks.update(time)
    },
    dispose: marks.dispose,
  }
}
