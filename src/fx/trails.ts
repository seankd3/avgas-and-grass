import * as T from 'three'
import { attributes, pool } from './particles'
import { clamp, localPoint, random, type Strip } from '../land'

const track = 0,
  wake = 1,
  vortex = 2,
  puddle = 3
const rubber = new T.Color(0x241d16),
  packed = new T.Color(0x75899b)
const foam = new T.Color(0xd0edf0),
  cloud = new T.Color(0xf2f6fa),
  poolColor = new T.Color(0x465969)

function ribbons(scene: T.Scene, field: T.Texture, capacity: number) {
  return pool(
    scene,
    capacity,
    new T.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: { now: { value: 0 }, field: { value: field } },
      vertexShader:
        attributes +
        /* glsl */ `
      varying vec2 groundUV;
      void main() {
        float t = max(0.,now-birth.w);
        float f = t/motion.w;
        if (f >= 1.) { gl_Position=vec4(2.,2.,2.,1.); return; }
        vec3 axis = motion.xyz;
        kind = shape.z;
        float along = position.y*.5+.5;
        color = tint;
        color.a *= 1.-smoothstep(kind<.5?.68:.04,1.,f);
        vec3 p = birth.xyz + along*axis;
        vec3 side = dot(axis.xz,axis.xz)>.000001 ? normalize(vec3(-axis.z,0.,axis.x)) : vec3(1.,0.,0.);
        float width = shape.x;
        if (kind == 1.) {
          float age = t+(1.-along)*shape.w;
          float spread = 1.-exp(-.86*age);
          p += side*shape.y*spread*3.1;
          width += spread*1.85;
          color.a *= 1.-.42*spread;
        } else if (kind == 2.) {
          float age = t+(1.-along)*shape.w;
          float spin = 10.*age+1.4*p.z+.7*p.x;
          p += side*shape.y*age*(.4+.15*sin(spin));
          p.y += age*(.12*cos(spin)-.52);
          vec3 face = cross(axis,cameraPosition-p);
          if(dot(face,face)>.000001) side = normalize(face);
          width += age*.23;
        }
        p += side * position.x * width;
        groundUV = p.xz;
        uvFx = position.xy;
        vec4 mvPosition = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * mvPosition;
      }`,
      fragmentShader: /* glsl */ `
      varying vec4 color;
      varying vec2 uvFx, groundUV;
      flat varying float kind;
      uniform sampler2D field;
      void main() {
        float grit = texture2D(field,groundUV*.93).r;
        float lateral = abs(uvFx.x);
        float a = 1.-smoothstep(.53,1.,lateral);
        if (kind < .5) {
          a *= (.45+.87*grit)*(.75+.25*smoothstep(.34,.62,lateral));
        } else if (kind == 1.) {
          float bubbles = texture2D(field,groundUV*.23).r;
          float ridge = lateral+.54*(bubbles-.5);
          float crest = 1.-smoothstep(.04,.31,abs(ridge-.37));
          float froth = smoothstep(.33,.72,bubbles*.63+grit*.53);
          a = (1.-smoothstep(.52,1.,lateral))*(.14+.86*froth)*(.58+.42*crest);
        } else if (kind == 2.) {
          a = (1.-smoothstep(.0,1.,lateral))*(.64+.65*grit);
        } else {
          a = 1.-smoothstep(.59,.91,dot(uvFx,uvFx)+.48*(grit-.5));
        }
        gl_FragColor = vec4(color.rgb,color.a*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
}

// Two separate lifetimes so high-rate spray cannot erase a tire print.
export function trails(scene: T.Scene, field: T.Texture) {
  const tires = ribbons(scene, field, 1536),
    air = ribbons(scene, field, 448)
  const last = Array.from({ length: 4 }, () => ({ pt: new T.Vector3(), kind: -1, time: 0 }))
  const delta = new T.Vector3()
  function segment(
    i: number,
    mode: number,
    point: T.Vector3,
    time: number,
    width: number,
    alpha: number,
    shade: T.Color,
    life: number,
  ) {
    const prev = last[i]
    delta.subVectors(point, prev.pt)
    const length = delta.length()
    if (prev.kind === mode && length < 8 && time - prev.time < 0.5) {
      if (length < (mode === track ? 0.48 : 0.14)) return
      const buffer = mode === track ? tires : air
      buffer.add(
        prev.pt,
        time,
        delta.x,
        delta.y,
        delta.z,
        life,
        shade,
        alpha,
        width,
        i % 2 ? 1 : -1,
        mode,
        time - prev.time,
      )
    }
    prev.kind = mode
    prev.pt.copy(point)
    prev.time = time
  }
  function breakTrail(i: number) {
    last[i].kind = -1
  }
  function reset() {
    tires.reset()
    air.reset()
    last.forEach((_, i) => breakTrail(i))
  }
  return {
    breakTrail,
    reset,
    tire(i: number, point: T.Vector3, time: number, width: number, skid: number, snow: boolean) {
      segment(i, track, point, time, width, 0.28 + 0.47 * skid, snow ? packed : rubber, 86)
    },
    foam(i: number, point: T.Vector3, time: number, speed = 1) {
      segment(i, wake, point, time, 0.16 + 0.2 * speed, 0.22 + 0.63 * speed, foam, 2.5)
    },
    tip(i: number, point: T.Vector3, time: number, strength: number) {
      segment(i + 2, vortex, point, time, 0.065, 0.48 * strength, cloud, 1.05)
    },
    update(time: number) {
      tires.update(time)
      air.update(time)
    },
    dispose() {
      tires.dispose()
      air.dispose()
    },
  }
}

// The terrain's bog shading is GPU-only. Use one world-locked set of
// shallow depressions for both standing rainwater and tire splash tests.
export function puddles(scene: T.Scene, field: T.Texture) {
  const pools = ribbons(scene, field, 32)
  const points: T.Vector3[] = []
  let strip: Strip | undefined,
    amount = 0
  function update(next: Strip | undefined, wet: number) {
    const level = Math.round(clamp((wet - 0.18) * 1.5) * 16) / 16
    if (next === strip && level === amount) return
    strip = next
    amount = level
    points.length = 0
    pools.reset()
    if (!next || !amount || next.surface === 'ice' || next.surface === 'grass') return
    const rng = random(next.z)
    for (let i = 0; i < 28; i++) {
      const { x, z } = localPoint(next, (rng() - 0.5) * (next.width - 4), (rng() - 0.5) * (next.length - 6))
      const point = new T.Vector3(x, next.y + 0.007, z)
      points.push(point)
      const start = point.clone().addScaledVector(new T.Vector3(next.sin, 0, -next.cos), 2.3 * amount)
      pools.add(
        start,
        0,
        -4.6 * amount * next.sin,
        0,
        4.6 * amount * next.cos,
        1,
        poolColor,
        0.72,
        1.24 * amount,
        0,
        puddle,
        0,
      )
    }
    pools.update(0)
  }
  function touches(p: T.Vector3) {
    if (!strip) return false
    const { sin, cos } = strip
    for (const q of points) {
      const x = p.x - q.x,
        z = p.z - q.z
      if (((x * cos + z * sin) / 1.24) ** 2 + ((z * cos - x * sin) / 2.3) ** 2 < 0.71 * amount ** 2)
        return true
    }
    return false
  }
  return { update, touches, dispose: pools.dispose }
}
