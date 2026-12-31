import * as T from 'three'
import { altitude, approachGap, bank, localPoint, noise, outposts, random, smooth, stripDistance, strips, surveyAltitude, type Strip } from '../land'
import { townGap } from '../clearings'
import { nearSupply } from '../places/settlements'
import { freshwaterKind, wayGap } from '../worldsim'
import { seat } from './close/seat'
import { ecology } from './ecology'
import { bury, sunkSolid } from './snowCover'

// What is left where people felled the forest for a field: stumps along the edge of the
// clearing, and the tops and limbs they dragged together and never burnt.

const stumps = 260, poles = 420, tries = 1500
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

/** Indices of a pole before those of its limbs: four lengths of seven sides, and the butt. */
const bole = 3 * (4 * 2 * 7 + 7)

/** A bare pole along x, thick end first, a little crooked, with the stubs of its limbs. */
function pole() {
  const rng = random(311), positions: number[] = [], index: number[] = []
  const limb = (path: T.Vector3[], wide: number[], sides: number) => {
    const start = positions.length / 3, up = new T.Vector3(), out = new T.Vector3(), dir = new T.Vector3()
    path.forEach((p, j) => {
      dir.subVectors(path[Math.min(j + 1, path.length - 1)], path[Math.max(j - 1, 0)]).normalize()
      out.crossVectors(dir, Math.abs(dir.y) < 0.9 ? up.set(0, 1, 0) : up.set(1, 0, 0)).normalize()
      up.crossVectors(out, dir)
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * 2 * Math.PI
        positions.push(...p.clone().addScaledVector(out, wide[j] * Math.cos(a)).addScaledVector(up, wide[j] * Math.sin(a)).toArray())
        if (!j) continue
        const k = start + j * sides + i, n = start + j * sides + (i + 1) % sides
        index.push(k - sides, n, n - sides, k - sides, k, n)
      }
    })
    const end = positions.length / 3
    positions.push(...path[0].toArray())
    for (let i = 0; i < sides; i++) index.push(end, start + i, start + (i + 1) % sides)
  }
  const bend = (t: number) => new T.Vector3(t - 0.5, 0.012 * Math.sin(5 * t), 0.02 * Math.sin(4 * t + 1))
  limb([0, 0.25, 0.5, 0.75, 1].map(bend), [0.018, 0.016, 0.013, 0.009, 0.002], 7)
  for (let i = 0; i < 9; i++) {
    const t = 0.22 + 0.08 * i, a = 2.4 * i + rng(), from = bend(t), long = (0.03 + 0.07 * rng()) * (1.15 - t * 0.6)
    const way = new T.Vector3(0.6, Math.cos(a), Math.sin(a)).normalize()
    limb([from, from.clone().addScaledVector(way, long), from.clone().addScaledVector(way, long * 1.9).add(new T.Vector3(0.01, -0.004, 0))], [0.0045, 0.0032, 0.0008], 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** Weathered wood. A stump shows its rings on top and furrowed bark round the side; a pole has lost most of its bark. */
function wood(cut: boolean) {
  const material = new T.MeshLambertMaterial()
  material.userData.snowCap = 'true'
  material.customProgramCacheKey = () => cut ? 'stump' : 'slash'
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
      normal = carved(normal,carving,-vViewPosition);`).replace('#include <color_fragment>', cut ? `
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
      diffuseColor.rgb *= mix(.45,1.,smoothstep(-.02,.22,grown.y));` : `
      #include <color_fragment>
      float along = grown.x*46.+own*70.;
      float grain = fibre(vec2(along*.35,atan(grown.z,grown.y)*4.));
      carving = .002*grain;
      vec3 bare = mix(vec3(.088,.077,.065),vec3(.205,.185,.158),grain);
      vec3 bark = mix(vec3(.042,.032,.025),vec3(.112,.088,.068),grain);
      diffuseColor.rgb *= mix(bare,bark,smoothstep(.42,.60,fibre(vec2(along*.09,own*40.))))*(.8+.4*own);`)
  }
  return bury(seat(material, 'instanceMatrix[3].xyz'), 'instanceMatrix[3]', sunkSolid())
}

export function felling(scene: T.Scene) {
  const shapes = [butt(), pole()], materials = [wood(true), wood(false)]
  const spare = new T.Object3D()
  const plots = [...strips, ...outposts].filter(s => !s.staked && s.surface !== 'ice').map(strip => {
    const centre = new T.Vector3(strip.x, strip.y, strip.z), radius = strip.length / 2 + 360, rng = random(strip.x * 31 + strip.z)
    let meshes: T.InstancedMesh[] | undefined, tried = 0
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
    // A windrow as long as a man could drag a top, all lying roughly one way.
    function slash(mesh: T.InstancedMesh, x: number, z: number) {
      const many = Math.min(poles - mesh.count, 16 + Math.floor(14 * rng())), way = 6.28 * rng(), long = 1.4 + 1.6 * rng()
      for (let i = 0; i < many; i++) {
        const u = 2 * long * (rng() - 0.5), v = 1.9 * (rng() - 0.5), length = 1.6 + 3.4 * rng(), girth = 0.8 + 0.9 * rng()
        const px = x + u * Math.cos(way) + v * Math.sin(way), pz = z - u * Math.sin(way) + v * Math.cos(way)
        const heap = 0.5 * (i / many) * (1 - (v / 1.1) ** 2)
        spare.position.set(px, surveyAltitude(px, pz) + 0.03 + Math.max(0, heap), pz)
        spare.rotation.set(6.28 * rng(), way + 0.9 * (rng() - 0.5) + (rng() < 0.5 ? Math.PI : 0), 0.16 * (rng() - 0.5), 'YZX')
        spare.scale.set(length, length * girth, length * girth)
        spare.updateMatrix()
        mesh.setMatrixAt(mesh.count++, spare.matrix)
      }
    }
    return (eye: T.Vector3, budget: number) => {
      const away = Math.hypot(eye.x - centre.x, eye.z - centre.z)
      const near = away < radius + seen && eye.y - strip.y < seen
      const close = eye.y - strip.y < 40 && away < radius + 40
      if (meshes) for (const m of meshes) {
        m.visible = near && m.count > 0
        // The shadow map reaches only a few steps from the eye.
        m.castShadow = close
      }
      // From the air the limbs of a pole are finer than a pixel.
      if (near) shapes[1].setDrawRange(0, close ? Infinity : bole)
      if (!near || tried >= tries) return
      meshes ??= shapes.map((g, k) => {
        const mesh = new T.InstancedMesh(g, materials[k], k ? poles : stumps)
        mesh.count = 0
        mesh.name = k ? 'slash' : 'stumps'
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        mesh.boundingSphere = new T.Sphere(centre, radius)
        scene.add(mesh)
        return mesh
      })
      const [butts, tops] = meshes, had = butts.count + tops.count
      for (const end = Math.min(tries, tried + budget); tried < end; tried++) {
        const side = rng() < 0.5 ? -1 : 1
        const across = side * (strip.width / 2 + 13 + rng() * 36), along = 2 * (rng() - 0.5) * (radius - 20)
        const { x, z } = localPoint(strip, across, along), pick = rng()
        if (altitude(x, z) < 1.5 || !ready(x, z, across, along)) continue
        const { clearing = 0, canopy } = ecology(x, z)
        // They stand where the wood stood, a few together.
        if (pick > smooth(0.15, 0.6, clearing + canopy) * smooth(0.3, 0.62, noise(x / 21, z / 19 + 40))) continue
        if (tops.count < poles && rng() < 0.05) slash(tops, x, z)
        else if (butts.count < stumps) stump(butts, x, z)
      }
      if (butts.count + tops.count > had) for (const m of meshes) m.instanceMatrix.needsUpdate = true
    }
  })
  return (eye: T.Vector3) => {
    for (const plot of plots) plot(eye, 16)
  }
}
