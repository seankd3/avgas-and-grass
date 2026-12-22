import * as T from 'three'
import { altitude, barren, clamp, noise, random, smooth } from '../../land'
import { ecology } from '../../worldsim'
import { rockDetailLib, type PbrTerrain } from '../pbrTerrain'
import { clearFootprint } from './footprint'
import { fracturedRock, shapes } from './fracture'

// Broken rock lying on the high slopes, from fist-sized scree to boulders
// taller than the pilot. Each one is an instance of a few fractured shapes,
// finished with the same scanned granite as the cliffs.

export type Rock = { x: number; y: number; z: number; size: number; shape: number; matrix: T.Matrix4; tint: number }

const cell = 16
const from = 230 // metres above the sea, where scree takes over from forest

// The rocks of one 16 m plot. The same plot always returns the same rocks.
export function rockPlot(i: number, j: number, fine: boolean): Rock[] {
  const span = fine ? 8 : cell
  const left = i * span, top = j * span
  const mid = altitude(left + span / 2, top + span / 2)
  if (mid < from - 30) return []
  const rng = random(Math.imul(i, 28411) ^ Math.imul(j, 91807) ^ (fine ? 5309 : 77))
  const rocks: Rock[] = []
  const quaternion = new T.Quaternion(), tilt = new T.Quaternion(), euler = new T.Euler()
  const normal = new T.Vector3(), y1 = new T.Vector3(0, 1, 0)
  const count = fine ? 85 : 30
  for (let k = 0; k < count; k++) {
    const x = left + rng() * span, z = top + rng() * span
    const roll = rng(), pick = rng(), yaw = rng() * 6.2832, lean = rng(), tint = rng(), shape = Math.floor(rng() * shapes)
    const y = altitude(x, z)
    if (y < from) continue
    const scree = ecology(x, z)?.scree ?? smooth(420, 700, y)
    const drift = noise(x / 27 + 5, z / 31 - 9) * 0.65 + noise(x / 8, z / 9) * 0.35
    // Most sites fail on cover alone. Leave them before sampling the slope.
    const broken = smooth(0.12, 0.7, scree)
    if (roll > 2.06 * broken * smooth(0.36, 0.62, drift + 0.25) || barren(x, z)) continue
    const dx = (altitude(x + 3, z) - altitude(x - 3, z)) / 6, dz = (altitude(x, z + 3) - altitude(x, z - 3)) / 6
    const slope = Math.hypot(dx, dz)
    // Rock gathers in chutes and at the foot of walls, clings to broken
    // ledges, and falls away from faces too steep to hold it.
    const far = 14 / Math.max(0.2, slope), ux = dx * far, uz = dz * far
    const above = (altitude(x + ux, z + uz) - y) / Math.max(1, Math.hypot(ux, uz))
    const hollow = smooth(0.02, 0.35, above - slope)
    const holds = smooth(0.1, 0.42, slope) * (1 - smooth(0.95, 1.5, slope))
    const cover = clamp((0.16 + holds + 0.9 * hollow) * broken * smooth(0.36, 0.62, drift + 0.25 * hollow))
    if (roll > cover) continue
    const size = fine
      ? 0.05 + 0.15 * pick * pick
      : 0.16 + 0.5 * pick ** 2 + (pick > 0.86 ? 1.5 * ((pick - 0.86) / 0.14) ** 2 * (0.5 + hollow) : 0) +
        (pick > 0.99 ? 2.2 * lean : 0)
    if (!clearFootprint(x, z, size)) continue
    const inv = 1 / Math.hypot(dx, 1, dz)
    normal.set(-dx * inv, inv, -dz * inv)
    tilt.setFromUnitVectors(y1, normal).slerp(quaternion.identity(), 0.25)
    quaternion.setFromEuler(euler.set((lean - 0.5) * 0.7, yaw, (tint - 0.5) * 0.7)).premultiply(tilt)
    // Settle a third of the rock into the ground, on its downhill side too.
    const low = Math.min(y, altitude(x - dx * inv * size, z - dz * inv * size), altitude(x + size * 0.6, z), altitude(x, z + size * 0.6))
    const seat = Math.max(low, y - 0.55 * size) + 0.12 * size
    const matrix = new T.Matrix4().compose(
      new T.Vector3(x, seat, z), quaternion, new T.Vector3(size, size * (0.8 + 0.4 * lean), size))
    rocks.push({ x, y: seat, z, size, shape, matrix, tint })
  }
  return rocks
}

export function rockMaterial(pbr: Pick<PbrTerrain, 'albedo' | 'normal'>) {
  const material = new T.MeshLambertMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pbrAlbedo = pbr.albedo
    shader.uniforms.pbrNormal = pbr.normal
    const vars = 'varying vec3 rockAt, rockNormal; varying vec4 rockSeat;\n'
    shader.vertexShader = vars + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      mat3 turn = mat3(instanceMatrix);
      // Texture follows the rock, so each piece shows a different part.
      float span = length(turn[0]);
      rockAt = position*span + fract(instanceMatrix[3].xyz*vec3(.137,.211,.173))*3.;
      rockNormal = normal;
      rockSeat = vec4((turn*position).y/span, instanceColor.xyz);
    `)
    // instanceColor carries tint, lichen and reach, never a plain colour.
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', '')
    shader.fragmentShader = vars + 'uniform highp sampler2DArray pbrAlbedo;\n' + rockDetailLib +
      shader.fragmentShader
        .replace('#include <color_fragment>', `
          vec3 rn = normalize(rockNormal);
          vec3 planes = rn*rn;
          planes = trimWeights(planes*planes,.06);
          vec3 q = rockAt/1.7, qx = dFdx(q), qy = dFdy(q);
          vec4 scan = vec4(0.);
          vec3 bumps = vec3(0.);
          for(int k=0;k<3;k++){
            float w = k==0 ? planes.x : k==1 ? planes.y : planes.z;
            if(w<=0.) continue;
            vec2 uv = k==0 ? q.zy : k==1 ? q.xz : q.xy;
            vec2 ux = k==0 ? qx.zy : k==1 ? qx.xz : qx.xy;
            vec2 uy = k==0 ? qy.zy : k==1 ? qy.xz : qy.xy;
            vec4 colour = textureGrad(pbrAlbedo,vec3(uv,6.),ux,uy);
            vec2 n = photoNormal(textureGrad(pbrNormal,vec3(uv,6.),ux,uy).rg,6.);
            scan += w*colour;
            bumps += w*(k==0 ? vec3(0.,n.y,n.x) : k==1 ? vec3(n.x,0.,n.y) : vec3(n.x,n.y,0.));
          }
          bumps -= rn*dot(rn,bumps);
          float luma = dot(scan.rgb,vec3(.3,.58,.12));
          // Keep the scan's lichen on sheltered old rock. Fresh fall is bare.
          vec3 bare = luma*mix(vec3(1.06,1.03,.99),vec3(1.22,1.02,.82),rockSeat.y);
          diffuseColor.rgb = mix(bare,scan.rgb,rockSeat.z*(.35+.65*clamp(rn.y,0.,1.)))*(.80+.62*rockSeat.y);
          diffuseColor.rgb *= .58+.62*scan.a;
          // Soil and shade gather where the rock enters the ground.
          diffuseColor.rgb *= mix(.38,1.,smoothstep(-.12,.34,rockSeat.x));
        `)
        .replace('#include <normal_fragment_maps>', `
          // Carry the bump through the instance rotation held by the normal.
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 ax = dFdx(rockAt), ay = dFdy(rockAt);
          vec3 side = cross(py,normal), over = cross(normal,px);
          float area = dot(px,side);
          vec3 lift = (side*dot(ax,bumps)+over*dot(ay,bumps))*sign(area);
          normal = normalize(normal+1.15*lift/max(1e-9,abs(area)));
        `)
  }
  return material
}

// Plots around the eye, nearest first. Building stops at the deadline, so a
// fast pass over a ridge fills in over a few frames instead of stalling one.
function plots(radius: number, fine: boolean) {
  const size = fine ? 8 : cell
  const offsets: [number, number][] = []
  for (let i = -radius; i <= radius; i++)
    for (let j = -radius; j <= radius; j++) if (i * i + j * j <= (radius + 0.5) ** 2) offsets.push([i, j])
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
  const built = new Map<number, Rock[]>()
  return (eye: T.Vector3, deadline: number, visit: (plot: Rock[]) => void) => {
    const a = Math.floor(eye.x / size), b = Math.floor(eye.z / size)
    if (built.size > offsets.length * 3) built.clear()
    let full = true, fresh = 0
    for (const [i, j] of offsets) {
      const key = (a + i) * 65536 + b + j
      let plot = built.get(key)
      if (!plot) {
        if (fresh && performance.now() > deadline) {
          full = false
          continue
        }
        built.set(key, (plot = rockPlot(a + i, b + j, fine)))
        fresh++
      }
      visit(plot)
    }
    return full
  }
}

const capacity = { near: 420, far: 2600, scree: 5200 }

export function rockField(scene: T.Scene, pbr: Pick<PbrTerrain, 'albedo' | 'normal'>) {
  const material = rockMaterial(pbr)
  const layers = (['near', 'far', 'scree'] as const).map((layer) => {
    const meshes = Array.from({ length: shapes }, (_, k) => {
      const geometry = fracturedRock(4021 + k * 977, layer === 'near' ? 7 : layer === 'far' ? 2 : 1)
      const mesh = new T.InstancedMesh(geometry, material, capacity[layer])
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(capacity[layer] * 3), 3)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.receiveShadow = true
      mesh.castShadow = layer === 'near'
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.count = 0
      mesh.visible = false
      scene.add(mesh)
      return mesh
    })
    return meshes
  })
  const [near, far, scree] = layers
  const coarse = plots(11, false), litter = plots(3, true)
  const last = new T.Vector3(Infinity, 0, 0)
  let complete = false
  function put(meshes: T.InstancedMesh[], rock: Rock) {
    const mesh = meshes[rock.shape]
    if (mesh.count >= mesh.instanceMatrix.count) return
    rock.matrix.toArray(mesh.instanceMatrix.array as Float32Array, mesh.count * 16)
    const c = mesh.instanceColor!.array as Float32Array
    c[mesh.count * 3] = rock.tint
    c[mesh.count * 3 + 1] = clamp(1.5 * noise(rock.x / 19, rock.z / 23) - 0.25)
    mesh.count++
  }
  function update(eye: T.Vector3) {
    if (complete && last.distanceToSquared(eye) < 9) return
    last.copy(eye)
    for (const mesh of layers.flat()) mesh.count = 0
    const height = eye.y - altitude(eye.x, eye.z)
    const deadline = performance.now() + 1.6
    if (height < 190) {
      complete = coarse(eye, deadline, (plot) => {
        for (const rock of plot) {
          const d = Math.hypot(rock.x - eye.x, rock.y - eye.y, rock.z - eye.z)
          // Retire each rock once it covers only a couple of pixels.
          if (d > 24 + rock.size * 230) continue
          put(d < 5 + rock.size * 13 ? near : far, rock)
        }
      })
      if (height < 14) complete = litter(eye, deadline, (plot) => {
        for (const rock of plot) if (Math.hypot(rock.x - eye.x, rock.z - eye.z) < 9 + rock.size * 75) put(scree, rock)
      }) && complete
    } else complete = true
    for (const mesh of layers.flat()) {
      mesh.visible = mesh.count > 0
      if (!mesh.count) continue
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, mesh.count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }
  material.addEventListener('dispose', () => {
    for (const mesh of layers.flat()) {
      mesh.geometry.dispose()
      mesh.dispose()
      scene.remove(mesh)
    }
  })
  return Object.assign(update, { pending: () => !complete })
}
