import * as T from 'three'
import { smooth } from '../land'
import { propeller } from '../sim/parts/n72ak'
import { RPM } from '../sim/parts/units'

// The blade loft keeps the original radius in V even after a strike.
// Sweep each section of each blade around the shaft, retaining the aft
// displacement and the angular width of the actual metal at that station.
const segments = 64
function sweptShape(blade: T.BufferGeometry) {
  const pos = blade.getAttribute('position') as T.BufferAttribute
  const uv = blade.getAttribute('uv')
  const sections = new Map<number, number[]>()
  for (let i = 0; i < pos.count; i++) {
    const station = Math.sign(pos.getY(i)) * uv.getY(i)
    if (!sections.has(station)) sections.set(station, [])
    sections.get(station)!.push(i)
  }
  const rows = [...sections.keys()].sort((a, b) => Math.sign(a) - Math.sign(b) || Math.abs(a) - Math.abs(b))
  const size = rows.length * segments
  const points = new T.BufferAttribute(new Float32Array(size * 3), 3)
  const arcs = new T.BufferAttribute(new Float32Array(size * 4), 4)
  const indices: number[] = []
  for (let j = 1; j < rows.length; j++) {
    if (rows[j - 1] * rows[j] < 0) continue
    for (let i = 0; i < segments; i++) {
      const a = j * segments + i, b = j * segments + (i + 1) % segments
      indices.push(a, b, a - segments, b, b - segments, a - segments)
    }
  }
  const geometry = new T.BufferGeometry().setAttribute('position', points).setAttribute('arc', arcs)
  geometry.setIndex(indices)
  let version = -1
  function sync() {
    if (pos.version === version) return
    version = pos.version
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j], sign = Math.sign(row)
      let lo = Infinity, hi = -Infinity, front = Infinity, rear = -Infinity, radius = 0
      for (const k of sections.get(row)!) {
        const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k)
        const angle = Math.atan2(-sign * x, sign * y)
        lo = Math.min(lo, angle)
        hi = Math.max(hi, angle)
        front = Math.min(front, z)
        rear = Math.max(rear, z)
        radius = Math.max(radius, Math.hypot(x, y))
      }
      for (let i = 0; i < segments; i++) {
        const k = j * segments + i, angle = 2 * Math.PI * i / segments
        points.setXYZ(k, radius * Math.cos(angle), radius * Math.sin(angle), (front + rear) / 2)
        arcs.setXYZW(k, (lo + hi) / 2, (hi - lo) / 2, Math.abs(row), sign)
      }
    }
    points.needsUpdate = arcs.needsUpdate = true
    geometry.computeBoundingSphere()
  }
  sync()
  return { geometry, sync }
}

export const exposure = /* glsl */ `
  // Fraction of a shutter interval covered by a blade, after wrapping
  // the viewing angle about its centre. At high speed average complete
  // turns so the integrated silhouette stays constant at any frame rate.
  float bladeCoverage(float angle,float halfWidth,float sweep,float average){
    float end=.5*sweep;
    float overlap=min(end,angle+halfWidth)-max(-end,angle-halfWidth);
    return mix(max(0.,overlap)/sweep,halfWidth/3.14159265,average);
  }
`

export function propellerMotion(hub: T.Group, blades: T.Group, blade: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>) {
  const shape = sweptShape(blade.geometry)
  const uniforms = { phase: { value: 0 }, sweep: { value: 0 }, average: { value: 0 }, strength: { value: 0 } }
  const material = new T.ShaderMaterial({
    fog: true, side: T.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 arc;
      varying vec4 section;
      varying vec2 disk;
      void main(){
        section=arc;
        disk=position.xy;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 section;
      varying vec2 disk;
      uniform float phase,sweep,average,strength;
      ${exposure}
      void main(){
        vec2 p=disk*section.w;
        float angle=atan(-p.x,p.y)-phase-section.x;
        angle=mod(angle+3.14159265,6.28318531)-3.14159265;
        float r=section.z, filterWidth=.5*fwidth(r)+.0001;
        float coverage=bladeCoverage(angle,section.y,sweep,average);
        if(coverage<.0001) discard;
        // Paint follows the metal even if one tip has curled inwards.
        float tip=smoothstep(.917-filterWidth,.917+filterWidth,r);
        float stripe=1.-smoothstep(.0044-filterWidth,.0044+filterWidth,abs(r-.902));
        vec3 face=gl_FrontFacing ? vec3(.041,.045,.044) : vec3(.118,.12,.112);
        vec3 paint=mix(face,vec3(.904,.527,.036),tip);
        paint=mix(paint,vec3(.75,.723,.63),stripe);
        gl_FragColor=vec4(paint,coverage*strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const sweep = new T.Mesh(shape.geometry, material)
  sweep.name = 'Propeller sweep'
  sweep.visible = false
  sweep.raycast = () => {}
  hub.add(sweep)
  // One physical shaft angle. Only the residual pattern in the exposure
  // is rate limited, so a sampled two-blade pass never runs backwards.
  let phase = hub.rotation.z
  return (dt: number, rpm: number, seated: boolean) => {
    const omega = Math.max(0, rpm) * RPM
    const travel = dt * omega * propeller.turning
    hub.rotation.z = (hub.rotation.z - travel) % (2 * Math.PI)
    const blend = smooth(65, 220, rpm)
    blades.visible = blend < 1
    sweep.visible = blend > 0
    const fading = blend > 0 && blend < 1
    if (blade.material.transparent !== fading) {
      blade.material.transparent = fading
      blade.material.needsUpdate = true
    }
    blade.material.opacity = 1 - blend
    blade.castShadow = blend < .5
    if (!sweep.visible) {
      phase = hub.rotation.z
      return
    }
    shape.sync()
    // The annuli follow the shaft translation and any dent in the nose.
    // Cancel just its rotation so the shader sees an unaliased reference.
    sweep.rotation.z = -hub.rotation.z
    // Resolve the real angle through cranking, then ease toward 400
    // apparent RPM. At 30 Hz even that limit advances less than half a
    // blade pass. Only a long frame needs the additional step limit.
    const apparent = rpm <= 300 ? rpm : 300 + 100 * (1 - Math.exp((300 - rpm) / 100))
    phase = (phase - Math.min(1.45, dt * apparent * RPM) * propeller.turning) % (2 * Math.PI)
    // Both speeds agree again on rundown. Close the remaining angular
    // gap before the solid blade fades back in.
    const delta = phase - hub.rotation.z
    uniforms.phase.value = rpm >= 300 ? phase :
      hub.rotation.z + smooth(220, 300, rpm) * Math.atan2(Math.sin(delta), Math.cos(delta))
    // A 1/60 s exposure, with a faint residual pass over the complete
    // revolutions at cruise. Keep it moving even at exact frame aliases.
    uniforms.sweep.value = Math.min(.8 * Math.PI, omega / 60)
    uniforms.average.value = .94 * smooth(550, 1450, rpm)
    uniforms.strength.value = blend * (seated ? 1 - .52 * smooth(280, 1000, rpm) : 1)
  }
}
