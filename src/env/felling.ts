import * as T from 'three'
import { altitude, approachGap, bank, localPoint, noise, outposts, random, smooth, stripDistance, strips, surveyAltitude, type Strip } from '../land'
import { townGap } from '../clearings'
import { nearSupply } from '../places/settlements'
import { freshwaterKind, wayGap } from '../worldsim'
import { seat } from './close/seat'
import { ecology } from './ecology'
import { bury, sunkSolid } from './snowCover'

// What is left where people felled the forest for a field: stumps along the edge of the clearing.

const stumps = 260, tries = 1500
/** Metres from which a stump is still a few pixels high. */
const seen = 260

/** A butt cut off level, its roots spreading at the foot. One metre across and high, before it is scaled. */
function butt() {
  const around = 18, rows = [[-0.25, 0.86], [0.02, 0.74], [0.14, 0.59], [0.38, 0.51], [0.985, 0.48], [1, 0.462]]
  const positions: number[] = [], index: number[] = []
  const flare = (a: number) => 0.62 + 0.38 * Math.max(0, Math.sin(2.5 * a + 0.6)) + 0.3 * Math.max(0, Math.sin(4 * a + 2))
  rows.forEach(([y, r], j) => {
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * 2 * Math.PI, spread = 0.46 + (r - 0.46) * flare(a % (2 * Math.PI))
      const round = 1 + 0.045 * Math.sin(3 * a + 1) + 0.03 * Math.sin(7 * a)
      // The face steps up where the last of the wood tore.
      const tip = j > 3 ? 0.05 * Math.cos(a + 0.4) : 0
      positions.push(spread * round * Math.cos(a), y + tip, spread * round * Math.sin(a))
      if (j && i < around) {
        const k = j * (around + 1) + i, d = k - around - 1
        index.push(d, k, k + 1, d, k + 1, d + 1)
      }
    }
  })
  const top = positions.length / 3, rim = (rows.length - 1) * (around + 1)
  for (let i = 0; i <= around; i++) positions.push(...positions.slice(3 * (rim + i), 3 * (rim + i) + 3))
  positions.push(0, 1, 0)
  for (let i = 0; i < around; i++) index.push(top + i, top + around + 1, top + i + 1)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** Weathered wood: its rings on top and furrowed bark round the side. */
function wood() {
  const material = new T.MeshLambertMaterial()
  material.userData.snowCap = 'true'
  material.customProgramCacheKey = () => 'stump'
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 grown; varying float own;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      grown = position;
      own = fract(instanceMatrix[3].x*.37+instanceMatrix[3].z*.73);`)
    shader.fragmentShader = `varying vec3 grown; varying float own;
      float speck(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      float fibre(vec2 p){
        vec2 i = floor(p), f = fract(p);
        f *= f*(3.-2.*f);
        return mix(mix(speck(i),speck(i+vec2(1.,0.)),f.x),mix(speck(i+vec2(0.,1.)),speck(i+1.),f.x),f.y);
      }
      // Tilts a normal by a height in metres.
      vec3 carved(vec3 n, float h, vec3 at){
        vec3 dx = dFdx(at), dy = dFdy(at), a = cross(dy,n), b = cross(n,dx);
        float det = dot(dx,a);
        return normalize(abs(det)*n-sign(det)*(dFdx(h)*a+dFdy(h)*b));
      }
      float carving = 0.;
    ` + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      normal = carved(normal,carving,-vViewPosition);`).replace('#include <color_fragment>', `
      #include <color_fragment>
      float around = atan(grown.z,grown.x), r = length(grown.xz);
      float seenAs = 1.-smoothstep(.02,.12,fwidth(r)*3.);
      // Spruce sheds its bark in small thick scales, a hand's breadth of them to a furrow.
      float turnAt = around*7.+17.*own+.9*fibre(vec2(around*5.,grown.y*7.));
      float scale = fibre(vec2(turnAt,grown.y*7.)), flake = fibre(vec2(around*31.+own*40.,grown.y*34.));
      float plates = .55*smoothstep(.2,.65,scale)+.45*flake;
      vec3 bark = mix(vec3(.030,.023,.018),vec3(.150,.119,.094),plates);
      bark = mix(bark,vec3(.070,.095,.030),smoothstep(.52,.85,fibre(vec2(around*2.+9.*own,grown.y*5.)))*(1.-.7*grown.y));
      // The saw left it pale. Years of rain have greyed it, checked it from the heart out and let moss in at the rim.
      float ring = fibre(vec2(r*74.+2.*fibre(vec2(around*3.,own*9.)),own*50.));
      float check = 1.-smoothstep(.0,.05,abs(fract(around*1.114+own+.03*sin(r*40.))-.5)*r*2.);
      vec3 face = mix(vec3(.225,.192,.150),vec3(.140,.110,.080),.75*ring*seenAs);
      face *= 1.-.72*check*smoothstep(.04,.2,r)*seenAs;
      face = mix(face,vec3(.085,.105,.036),smoothstep(.45,1.05,fibre(grown.xz*5.+own*31.)+.5*fibre(grown.xz*23.)+.8*(r-.40)));
      carving = .009*smoothstep(.15,.75,scale);
      float sawn = smoothstep(.925,.95,grown.y-.05*cos(around+.4)*smoothstep(0.,.4,r));
      carving = mix(carving,.0016*ring*seenAs-.006*check*seenAs,sawn);
      diffuseColor.rgb *= mix(bark,face,sawn)*(.8+.4*own);
      diffuseColor.rgb *= mix(.45,1.,smoothstep(-.02,.22,grown.y));`)
  }
  return bury(seat(material, 'instanceMatrix[3].xyz'), 'instanceMatrix[3]', sunkSolid())
}

export function felling(scene: T.Scene) {
  const shape = butt(), material = wood(), spare = new T.Object3D()
  const plots = [...strips, ...outposts].filter(s => !s.staked && s.surface !== 'ice').map(strip => {
    const centre = new T.Vector3(strip.x, strip.y, strip.z), radius = strip.length / 2 + 360, rng = random(strip.x * 31 + strip.z)
    let mesh: T.InstancedMesh | undefined, tried = 0
    function ready(x: number, z: number, across: number, along: number) {
      const gap = approachGap(x, z)
      // Nearer the field they were grubbed out, and all through the yard.
      return gap < 3 && gap > (across < 0 && Math.abs(along) < (strip.type === 'base' ? 260 : 130) ? -2 : -9) && stripDistance(strip, x, z) > 13 && bank(x, z) > 8 && !freshwaterKind(x, z) &&
        wayGap(x, z) > 2 && townGap(x, z) > 4 && !nearSupply(x, z, 2.5)
    }
    function stump(mesh: T.InstancedMesh, x: number, z: number) {
      const wide = 0.32 + 0.32 * rng() ** 1.6
      spare.position.set(x, surveyAltitude(x, z) - 0.03, z)
      spare.rotation.set(0.12 * (rng() - 0.5), 6.28 * rng(), 0.12 * (rng() - 0.5))
      spare.scale.set(wide, 0.2 + 0.24 * rng(), wide)
      spare.updateMatrix()
      mesh.setMatrixAt(mesh.count++, spare.matrix)
    }
    return (eye: T.Vector3, budget: number) => {
      const away = Math.hypot(eye.x - centre.x, eye.z - centre.z)
      const near = away < radius + seen && eye.y - strip.y < seen
      if (mesh) {
        mesh.visible = near && mesh.count > 0
        // The shadow map reaches only a few steps from the eye.
        mesh.castShadow = eye.y - strip.y < 40 && away < radius + 40
      }
      if (!near || tried >= tries) return
      if (!mesh) {
        mesh = new T.InstancedMesh(shape, material, stumps)
        mesh.count = 0
        mesh.name = 'stumps'
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        mesh.boundingSphere = new T.Sphere(centre, radius)
        scene.add(mesh)
      }
      const had = mesh.count
      for (const end = Math.min(tries, tried + budget); tried < end && mesh.count < stumps; tried++) {
        const side = rng() < 0.5 ? -1 : 1
        const across = side * (strip.width / 2 + 13 + rng() * 36), along = 2 * (rng() - 0.5) * (radius - 20)
        const { x, z } = localPoint(strip, across, along), pick = rng()
        if (altitude(x, z) < 1.5 || !ready(x, z, across, along)) continue
        const { clearing = 0, canopy } = ecology(x, z)
        // They stand where the wood stood, a few together.
        if (pick > smooth(0.15, 0.6, clearing + canopy) * smooth(0.3, 0.62, noise(x / 21, z / 19 + 40))) continue
        stump(mesh, x, z)
      }
      if (mesh.count > had) mesh.instanceMatrix.needsUpdate = true
    }
  })
  return (eye: T.Vector3) => {
    for (const plot of plots) plot(eye, 16)
  }
}
