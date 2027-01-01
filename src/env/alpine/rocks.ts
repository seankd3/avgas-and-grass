import * as T from 'three'
import { seat } from '../close/seat'
import { castStones, type Block } from '../shade'
import { bury, sunkStone } from '../snowCover'
import { surveyAltitude as altitude, barren, clamp, clearOfFalls, ice, noise, random, smooth } from '../../land'
import { ecology, workerName } from '../../worldsim'
import { discharge, enlist } from '../../roam'
import { lanes } from '../lanes'
import { rockDetailLib, type PbrTerrain } from '../pbrTerrain'
import { clearFootprint } from './footprint'
import { cliffFace } from './cliff'
import { fabrics } from './strata'
import { held as load, loads, moraine } from './flow'
import { granite, kinds, rockKind, type Rock as Kind } from './bedrock'
import { cleavage, fracturedRock, heldBlock, heldShapes, large, looks, rest, shapes, shapesHere } from './fracture'

// Broken rock lying on the high slopes, from fist-sized scree to boulders
// taller than the pilot. Each one is an instance of a few shapes cut from the
// bedrock under it, finished with the same scan as the cliffs.

export type Rock = {
  x: number; y: number; z: number; size: number; kind: Kind; shape: number; matrix: T.Matrix4; tint: number
  /** Height of its middle above the ground there, in its own size. */
  proud: number
  /** Part of a cliff still, not lying on the ground. */
  fast?: boolean
  /** Newly fallen, without lichen. */
  fresh?: boolean
}

const cell = 16
const from = 230 // metres above the sea, where scree takes over from forest
// The simulation may leave bare stones lower down, on cold plains.
const lowest = 12

/**
 * How much a wall sheds on a place at its foot, 0 to 1. Whatever the survey of soils says,
 * nothing keeps the rubble off the first fifty metres below bare steep rock.
 */
const bearings = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)])
export function shedOn(x: number, z: number) {
  const y = altitude(x, z)
  let most = 0
  for (const reach of [22, 44]) for (const [c, s] of bearings)
    most = Math.max(most, smooth(0.8, 1.2, (altitude(x + c * reach, z + s * reach) - y) / reach))
  return most && most * (1 - ice(x, z)) * (1 - 0.7 * smooth(0.3, 0.8, ecology(x, z)?.canopy ?? 0))
}

// How far down a rockfall a place lies: 0 under the wall, 1 at the toe and
// beyond, 0.5 where nothing falls from above.
const stride = 12, longest = 96
export function runout(x: number, z: number) {
  const gx = altitude(x + 8, z) - altitude(x - 8, z), gz = altitude(x, z + 8) - altitude(x, z - 8)
  const steep = Math.hypot(gx, gz)
  if (steep < 0.5) return 0.5
  const ux = (gx / steep) * stride, uz = (gz / steep) * stride
  const y = altitude(x, z)
  const walk = (way: 1 | -1, done: (rise: number) => boolean) => {
    let last = y
    for (let k = 1; k <= longest / stride; k++) {
      const h = altitude(x + way * ux * k, z + way * uz * k)
      if (done((way * (h - last)) / stride)) return k - 1
      last = h
    }
  }
  const above = walk(1, rise => rise > 0.95)
  if (above === undefined) return 0.5
  const below = walk(-1, rise => rise < 0.36) ?? longest / stride
  return (above + 0.5) / (above + below + 0.5)
}

// Small pieces lodge near the wall. Large ones carry on to the bottom.
function sizeOf(kind: Kind, pick: number, fall: number, hollow: number, lean: number) {
  const p = pick ** 4 ** (0.5 - fall)
  const huge = pick > 0.99 ? 2.2 * lean : 0
  // Joints 1.25 to 2 m apart free granite in blocks of that width.
  if (kind === granite && p > 0.84) return 1 + 0.6 * ((p - 0.84) / 0.16) + huge
  return 0.16 + 0.5 * p ** 2 + (p > 0.86 ? 1.5 * ((p - 0.86) / 0.14) ** 2 * (0.5 + hollow) : 0) + huge
}

/** Boulders from this size up are drawn beyond the plots around the eye. */
const boulder = 0.9
/** Scree underfoot is smaller than this, everything else larger. */
const litterSize = 0.158
// Within that many plots shapesHere() promises enough meshes for every shape in sight.
const nearPlots = 11, farPlots = 27
/** How far off a rock is drawn, in metres. It sinks into the ground over the last fifth. */
export const seenTo = (size: number) => size < litterSize ? 9 + size * 75 : Math.min(24 + size * 230, (size < boulder ? nearPlots : farPlots) * cell - 8)

// How the blocks of each kind are built: length, height and depth against their size.
const builds: Record<Kind, readonly [number, number, number]> = {
  0: [1.5, 0.75, 1.15], 1: [1.05, 1.25, 1], 2: [1.45, 0.75, 0.9], 3: [0.7, 1.6, 0.7],
}
const dips = Object.values(fabrics).map(({ bed }) => new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), bed.clone().normalize()))
const setting = new T.Quaternion(), upright = new T.Euler(), place = new T.Vector3(), stretch = new T.Vector3()
/**
 * Blocks that still hold in the cliffs of a plot. The land is a height field and its faces can
 * only swell. These give a wall its corners: they stand out of the face and along the lips of
 * ledges, sunk well into the rock and squared to the joints it splits on (strata.ts).
 */
export function wallPieces(i: number, j: number): Rock[] {
  const left = i * cell, top = j * cell, pieces: Rock[] = []
  const heights = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].map(([u, v]) => altitude(left + u * cell, top + v * cell))
  if (Math.max(...heights) - Math.min(...heights) < 11 || Math.min(...heights) < 40) return pieces
  const rng = random(Math.imul(i, 60013) ^ Math.imul(j, 28411) ^ 9173)
  for (let k = 0; k < 18; k++) {
    const x = left + rng() * cell, z = top + rng() * cell
    const pick = rng(), stay = rng(), turn = rng() - 0.5, tint = rng(), cut = rng(), lean = rng() - 0.5
    // Blocks come in clusters, where the rock is most broken. Most sites fail on that alone, before any look at the land.
    const broken = smooth(0.4, 0.66, 0.6 * noise(x / 21 + 9, z / 19) + 0.4 * noise(x / 7, z / 8 - 5))
    if (stay > Math.max(0.05 + 0.5 * broken, 0.1 + 0.4 * broken)) continue
    const gx = (altitude(x + 2, z) - altitude(x - 2, z)) / 4, gz = (altitude(x, z + 2) - altitude(x, z - 2)) / 4
    const slope = Math.hypot(gx, gz), y = altitude(x, z)
    let size = 0.8 + 2.7 * pick ** 2.4
    if (slope > 1.1) {
      if (stay > 0.05 + 0.5 * broken) continue
      const face = cliffFace(x, y, z), len = Math.hypot(gx, 1, gz)
      place.set(face?.x ?? x, face?.y ?? y, face?.z ?? z)
      // Its middle lies in the face, so only corners stand clear.
      const sunk = 0.46 * size
      place.x += (gx / len) * sunk
      place.y -= (1 / len) * sunk
      place.z += (gz / len) * sunk
    } else {
      // On a level place it must be the lip of a drop.
      const edge = bearings.find(([c, s]) => altitude(x + 3 * c, z + 3 * s) < y - 3.2)
      if (!edge || stay > 0.1 + 0.4 * broken) continue
      // Set back into the ledge, for a block out on the very tip would look balanced there.
      size *= 0.75
      place.set(x + 0.15 * size * edge[0], y - 0.5 * size, z + 0.15 * size * edge[1])
    }
    if (barren(x, z) || ice(x, z) > 0.2 || clearOfFalls(x, z) < 1 || !clearFootprint(x, z, size)) continue
    const kind = rockKind(x, z), [length, height, depth] = builds[kind]
    setting.setFromEuler(upright.set(0.1 * lean, -fabrics[kind].joint + 0.2 * turn + Math.floor(cut * 4) * Math.PI / 2, 0.08 * turn, 'YXZ')).premultiply(dips[kind])
    pieces.push({
      x: place.x, y: place.y, z: place.z, size, kind, shape: Math.floor(((cut * 7) % 1) * heldShapes), tint: 0.2 + 0.35 * tint, proud: 0.99, fast: true,
      matrix: new T.Matrix4().compose(place, setting, stretch.set(length * size, height * size, depth * size)),
    })
  }
  return pieces
}

/** What a glacier carries on its back: blocks and cobbles, thick along the moraines and none elsewhere. */
export function icePieces(i: number, j: number, fine: boolean): Rock[] {
  const span = fine ? 8 : cell, left = i * span, top = j * span, pieces: Rock[] = []
  const wears = (u: number, v: number) => moraine(left + u * span, top + v * span, altitude(left + u * span, top + v * span))
  if (Math.max(wears(0.5, 0.5), wears(0, 0), wears(1, 0), wears(0, 1), wears(1, 1)) < 0.15) return pieces
  const rng = random(Math.imul(i, 71993) ^ Math.imul(j, 35027) ^ (fine ? 811 : 4243))
  for (let k = 0, all = fine ? 80 : 46; k < all; k++) {
    const x = left + rng() * span, z = top + rng() * span, pick = rng(), stay = rng(), yaw = rng() * 6.2832, lean = rng(), tint = rng(), cut = rng()
    if (stay > moraine(x, z, altitude(x, z)) * (0.35 + 0.9 * noise(x / 6, z / 7)) || clearOfFalls(x, z) < 1) continue
    // Nothing has sorted it. Grit, cobbles and a few blocks as large as a car lie together.
    const size = fine ? 0.05 + 0.105 * pick * pick : 0.16 + 0.42 * pick ** 2.2 + (pick > 0.9 ? 1.9 * ((pick - 0.9) / 0.1) ** 3 : 0)
    if (!clearFootprint(x, z, size)) continue
    const kind = rockKind(x, z), shape = Math.floor(cut * shapesHere(x, z))
    const lie = rest(kind, shape, fine ? 1 : size > large ? 7 : 2, x, z, size, 0.8 + 0.4 * lean, yaw, 1.4 * (lean - 0.5), 1.4 * (tint - 0.5))
    if (!lie) continue
    const seat = lie.matrix.elements[13]
    pieces.push({ x, y: seat, z, size, kind, shape, matrix: lie.matrix, tint: 0.35 + 0.6 * tint, proud: (seat - lie.ground) / size, fresh: true })
  }
  return pieces
}

// The rocks of one 16 m plot. The same plot always returns the same rocks, and
// asked for its boulders alone, the same boulders.
export function rockPlot(i: number, j: number, fine: boolean, boulders = false): Rock[] {
  const span = fine ? 8 : cell
  const left = i * span, top = j * span
  const mid = altitude(left + span / 2, top + span / 2)
  if (mid < lowest) return []
  // A quick look about tells whether there is a wall at all.
  const walled = bearings.some(([c, s], k) => k % 2 === 0 && altitude(left + span / 2 + 36 * c, top + span / 2 + 36 * s) - mid > 22)
  if (!walled && mid < from - 30 && !((ecology(left + span / 2, top + span / 2)?.scree ?? 0) > 0.12)) return []
  const rng = random(Math.imul(i, 28411) ^ Math.imul(j, 91807) ^ (fine ? 5309 : 77))
  const rocks: Rock[] = []
  // Neighbouring plots share the corners.
  let falls: number[] | undefined
  const fallAt = (u: number, v: number) => {
    falls ??= [runout(left, top), runout(left + span, top), runout(left, top + span), runout(left + span, top + span)]
    return (falls[0] * (1 - u) + falls[1] * u) * (1 - v) + (falls[2] * (1 - u) + falls[3] * u) * v
  }
  let sheds: number[] | undefined
  const shedAt = (u: number, v: number) => {
    sheds ??= [shedOn(left, top), shedOn(left + span, top), shedOn(left, top + span), shedOn(left + span, top + span)]
    return (sheds[0] * (1 - u) + sheds[1] * u) * (1 - v) + (sheds[2] * (1 - u) + sheds[3] * u) * v
  }
  // Below a wall its waste lies thick, whatever the survey says of the soil.
  const count = (fine ? 85 : 30) * (walled ? 2 : 1)
  for (let k = 0; k < count; k++) {
    const x = left + rng() * span, z = top + rng() * span
    const roll = rng(), pick = rng(), yaw = rng() * 6.2832, lean = rng(), tint = rng(), cut = rng()
    if (boulders && pick < 0.7) continue
    const y = altitude(x, z)
    if (y < lowest) continue
    const known = ecology(x, z)?.scree
    const shed = walled ? shedAt((x - left) / span, (z - top) / span) : 0
    if (y < from && !(known! > 0.12) && shed < 0.12) continue
    const scree = Math.max(known ?? smooth(420, 700, y), 0.85 * shed)
    const drift = noise(x / 27 + 5, z / 31 - 9) * 0.65 + noise(x / 8, z / 9) * 0.35
    // Most sites fail on cover alone. Leave them before sampling the slope.
    const broken = smooth(0.12, 0.7, scree)
    // Stones lie in drifts, but where frost has shattered everything they lie all over.
    const shattered = smooth(0.6, 0.95, scree)
    if (roll > Math.max(2.06 * broken * Math.max(shattered, smooth(0.36, 0.62, drift + 0.25)), smooth(0.25, 0.7, shed)) || barren(x, z)) continue
    const dx = (altitude(x + 3, z) - altitude(x - 3, z)) / 6, dz = (altitude(x, z + 3) - altitude(x, z - 3)) / 6
    const slope = Math.hypot(dx, dz)
    // Rock gathers in chutes and at the foot of walls, clings to broken
    // ledges, and falls away from faces too steep to hold it.
    const far = 14 / Math.max(0.2, slope), ux = dx * far, uz = dz * far
    const above = (altitude(x + ux, z + uz) - y) / Math.max(1, Math.hypot(ux, uz))
    const hollow = smooth(0.02, 0.35, above - slope)
    const holds = smooth(0.1, 0.42, slope) * (1 - smooth(0.95, 1.5, slope))
    // Frost heaves a whole sheet of stones out of level ground.
    const frost = 0.45 * shattered * (1 - smooth(0.2, 0.5, slope))
    const apron = 0.75 * smooth(0.25, 0.7, shed) * smooth(0.12, 0.45, slope) * (1 - smooth(1, 1.5, slope)) * (0.45 + 0.55 * smooth(0.3, 0.55, drift))
    const cover = clamp(frost + apron + (0.16 + holds + 0.9 * hollow) * broken * smooth(0.36, 0.62, drift + 0.25 * hollow))
    if (roll > cover) continue
    const kind = rockKind(x, z)
    const size = fine ? 0.05 + 0.105 * pick * pick
      : sizeOf(kind, pick, fallAt((x - left) / span, (z - top) / span), hollow, lean)
    if ((boulders && size < boulder) || !clearFootprint(x, z, size)) continue
    const shape = Math.floor(cut * shapesHere(x, z))
    const lie = rest(kind, shape, fine ? 1 : size > large ? 7 : 2, x, z, size, 0.8 + 0.4 * lean, yaw, lean - 0.5, tint - 0.5)
    if (!lie) continue
    // What frost has heaved out of level ground still stands in it, some deeper than others.
    if (!fine && size < 1.6) lie.matrix.elements[13] -= size * (0.1 + 0.3 * ((tint * 37) % 1)) * shattered * (1 - smooth(0.2, 0.5, slope))
    const seat = lie.matrix.elements[13]
    rocks.push({ x, y: seat, z, size, kind, shape, matrix: lie.matrix, tint, proud: (seat - lie.ground) / size })
  }
  return rocks
}

/** The snow and plants of the simulated land, as the ground shader reads them (fields.ts). */
export type Cover = { cover: T.IUniform<T.DataArrayTexture>; middle: T.IUniform<T.Vector2>; snowlineShiftM: T.IUniform<number> }
/**
 * Snowfields that never melt are metres deep. Most of the rock on them has gone
 * under, and of the rest only the tops show. The ground takes its white from the
 * same map and the same height (material.ts).
 */
function drown<M extends T.Material>(material: M, land?: Cover) {
  if (!land) return material
  const before = material.onBeforeCompile, key = material.customProgramCacheKey
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    shader.uniforms.cover = land.cover
    shader.uniforms.landMiddle = land.middle
    shader.uniforms.snowlineShiftM = land.snowlineShiftM
    shader.vertexShader = 'uniform highp sampler2DArray cover; uniform vec2 landMiddle; uniform float snowlineShiftM;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      vec3 stands = instanceMatrix[3].xyz;
      float surveyed = textureLod(cover,vec3((stands.xz-landMiddle+22010.)/44020.,1.),0.).r;
      float firn = smoothstep(.42,.66,mix(smoothstep(900.,1050.,stands.y-snowlineShiftM),surveyed,.64));
      if(firn>0.) {
        float under = firn*mix(.45,1.9,fract(dot(stands.xz,vec2(.731,1.173))));
        mvPosition += viewMatrix*vec4(0.,-under*length(instanceMatrix[0].xyz),0.,0.);
        gl_Position = projectionMatrix*mvPosition;
        ${material instanceof T.MeshDepthMaterial ? '' : 'rockSeat.x -= under;'}
      }
    `)
  }
  material.customProgramCacheKey = function () { return key.call(this) + '|drown' }
  return material
}

/** About where the outer feet of a rock stand, from its middle. */
const footprint = '.6*length(instanceMatrix[0].xyz)'
const stoneDrop = sunkStone('length(instanceMatrix[0].xyz)')

export function rockMaterial(pbr: Pick<PbrTerrain, 'albedo' | 'normal'>) {
  const material = new T.MeshLambertMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pbrAlbedo = pbr.albedo
    shader.uniforms.pbrNormal = pbr.normal
    shader.uniforms.rockLooks = { value: Object.values(looks).map(({ tone, streaks }) => new T.Vector4(...tone, streaks)) }
    const vars = 'varying vec3 rockAt, rockNormal, rockSeat; varying vec4 rockLook; varying float rockPrint, rockHeld;\n'
    shader.vertexShader = `uniform vec4 rockLooks[${kinds}];\n` + vars + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      mat3 turn = mat3(instanceMatrix);
      // Texture follows the rock, so each piece shows a different part.
      float span = length(turn[0]);
      // Far off it sinks out of sight a little at a time, never all at once.
      float seenTo = span<${litterSize} ? 9.+span*75. : min(24.+span*230.,span<${boulder} ? ${nearPlots * cell - 8}. : ${farPlots * cell - 8}.);
      float away = distance(cameraPosition,instanceMatrix[3].xyz), sunk = smoothstep(.8,.98,away/seenTo);
      // The ground out there is drawn from fewer points, so settle deeper into it.
      float deeper = .4*smoothstep(90.,240.,away);
      if(sunk+deeper>0.) transformed = transformed*(1.-sunk)-inverse(turn)*vec3(0.,span*max(deeper,sunk*(fract(instanceColor.z)+.02)),0.);
      rockAt = position*span + fract(instanceMatrix[3].xyz*vec3(.137,.211,.173))*3.;
      rockNormal = normal;
      // One print covers the whole of a boulder, or it would show twice on a side.
      rockPrint = 1.7*max(1.,span);
      rockLook = rockLooks[int(instanceColor.z)];
      // Height above the ground, then tint and lichen.
      // A block that stands in a wall wears the light of the wall (terrain.ts), not that of the ground.
      // So does fresh rubble on a glacier, which no lichen has reached.
      rockHeld = max(step(.985,fract(instanceColor.z)),.75*step(instanceColor.y,-.5));
      rockSeat = vec3((turn*position).y/span+fract(instanceColor.z), instanceColor.x, max(0.,instanceColor.y));
    `)
    // instanceColor carries tint, lichen, and kind plus height, never a plain colour.
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', '')
    shader.fragmentShader = vars + 'uniform highp sampler2DArray pbrAlbedo;\n' + rockDetailLib +
      shader.fragmentShader
        .replace('#include <color_fragment>', `
          vec3 rn = normalize(rockNormal);
          vec3 planes = rn*rn;
          planes = trimWeights(planes*planes,.06);
          vec3 q = rockAt/rockPrint, qx = dFdx(q), qy = dFdy(q);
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
          // The rubble of a glacier is fresh, dusted with its own flour, and as pale as the gravel it lies in.
          bool floured = rockHeld>.5 && rockHeld<.9;
          diffuseColor.rgb *= floured ? mix(rockLook.rgb,vec3(dot(rockLook.rgb,vec3(.33))),.5)*1.9 : rockLook.rgb;
          if(rockLook.w>0.){
            // Beds lie flat in the piece. Old rock is streaked along its cleavage.
            float grain = (rockLook.w>9. ? dot(rockAt,vec3(${cleavage.toArray().map(n => n.toFixed(3))})) : rockAt.y)*rockLook.w
              +.35*sin(rockAt.x*2.3+rockAt.z*1.7)+.5*(scan.a-.5);
            float streak = .6*sin(6.2832*grain)+.4*sin(14.9*grain+1.3);
            diffuseColor.rgb *= 1.+.24*streak*(1.-smoothstep(.15,.5,fwidth(grain)));
          }
          diffuseColor.rgb *= .58+.62*scan.a;
          // Soil and shade gather where the rock enters the ground.
          diffuseColor.rgb *= mix(.38,1.,smoothstep(-.05,.36,rockSeat.x));
          if(floured) diffuseColor.rgb *= mix(1.84,1.,smoothstep(-.05,.36,rockSeat.x));
        `)
        // The ground beside them takes a cool, dimmer light from the sky (terrain.ts).
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= mix(vec3(.66,.77,.93)*(.7+.3*clamp(rn.y,0.,1.)),vec3(.86,.93,1.03),rockHeld);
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
  material.userData.snowCap = 'true'
  return bury(seat(material, 'instanceMatrix[3].xyz', footprint), 'instanceMatrix[3]', stoneDrop)
}

/** One plot to lay: of 8 m where it is fine, and of boulders alone where it is far. */
export type Order = { i: number; j: number; fine: boolean; boulders: boolean }
/** Everything that lies or holds in one plot. */
export function layPlot({ i, j, fine, boulders }: Order) {
  const plot = rockPlot(i, j, fine, boulders)
  for (const piece of icePieces(i, j, fine)) if (!boulders || piece.size >= boulder) plot.push(piece)
  if (!fine) for (const piece of wallPieces(i, j)) if (!boulders || piece.size >= boulder) plot.push(piece)
  return plot
}
const packed = 25
/** A plot as plain numbers, to hand from one thread to another. */
export function packPlot(plot: readonly Rock[]) {
  const out = new Float32Array(packed * plot.length)
  plot.forEach((r, k) => {
    out.set([r.x, r.y, r.z, r.size, r.kind, r.shape, r.tint, r.proud, (r.fast ? 1 : 0) + (r.fresh ? 2 : 0)], packed * k)
    out.set(r.matrix.elements, packed * k + 9)
  })
  return out
}
export function unpackPlot(data: Float32Array): Rock[] {
  return Array.from({ length: data.length / packed }, (_, k) => {
    const o = packed * k, [x, y, z, size, kind, shape, tint, proud, kept] = data.subarray(o, o + 9)
    return { x, y, z, size, kind: kind as Kind, shape, tint, proud, fast: !!(kept & 1), fresh: !!(kept & 2), matrix: new T.Matrix4().fromArray(data, o + 9) }
  })
}

/** Plots a crew may have before it, about a twentieth of a second of work. */
const backlog = 64
/** A worker that lays plots, so that none is laid in a frame. Without one, the frame lays them itself. */
function rockCrew() {
  let worker = typeof Worker === 'undefined' ? undefined
    : enlist(new Worker(new URL('./rocks.worker.ts', import.meta.url), { type: 'module', name: workerName() }))
  const orders = worker && lanes<string>(worker, backlog), takers = new Map<string, (plot: Rock[]) => void>()
  let told = -1, arrived = 0
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<{ id: number; failed?: boolean; plot: Float32Array }>) => {
      const key = orders!.settle(data)
      if (key === undefined) return
      takers.get(key)?.(unpackPlot(data.plot))
      takers.delete(key)
      arrived++
    }
    worker.onerror = () => stop()
  }
  function stop() {
    discharge(worker)?.terminate()
    worker = undefined
    takers.clear()
    arrived++
  }
  return {
    get works() { return !!worker },
    get busy() { return orders!.size >= backlog },
    /** Counts the plots that have come in. */
    get arrived() { return arrived },
    ask(key: string, order: Order, take: (plot: Rock[]) => void) {
      if (told !== loads) {
        told = loads
        worker!.postMessage({ load: load() })
      }
      if (orders!.hopeless(key)) return take([])
      if (orders!.send(key, order)) takers.set(key, take)
    },
    stop,
  }
}

// Plots around the eye, nearest first. Without a crew, building stops at the deadline, so a
// fast pass over a ridge fills in over a few frames instead of stalling one.
function plots(crew: ReturnType<typeof rockCrew>, radius: number, fine: boolean, inside = -1) {
  const size = fine ? 8 : cell, boulders = inside >= 0, name = `${radius} ${fine}`
  const offsets: [number, number][] = []
  for (let i = -radius; i <= radius; i++)
    for (let j = -radius; j <= radius; j++) {
      const far2 = i * i + j * j
      if (far2 <= (radius + 0.5) ** 2 && (!boulders || far2 > (inside + 0.5) ** 2)) offsets.push([i, j])
    }
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
  const built = new Map<number, { i: number; j: number; of: number; rocks: Rock[] }>()
  return (eye: T.Vector3, deadline: number, visit: (plot: Rock[]) => void) => {
    const a = Math.floor(eye.x / size), b = Math.floor(eye.z / size)
    if (built.size > offsets.length * 3) for (const [key, { i, j }] of built) if (Math.hypot(i - a, j - b) > radius + 3) built.delete(key)
    let full = true, fresh = 0
    for (const [u, v] of offsets) {
      const i = a + u, j = b + v, key = i * 65536 + j
      let plot = built.get(key)
      if (plot?.of !== loads) {
        const of = loads, order = { i, j, fine, boulders }
        if (crew.works) {
          full = false
          if (!crew.busy) crew.ask(`${name} ${of} ${key}`, order, rocks => built.set(key, { i, j, of, rocks }))
          plot = built.get(key)
        } else if (fresh && performance.now() > deadline) full = false
        else {
          built.set(key, plot = { i, j, of, rocks: layPlot(order) })
          fresh++
        }
      }
      // What lay there under the last map of the ice stays until the new is ready.
      if (plot) visit(plot.rocks)
    }
    return full
  }
}

const capacity = { near: 420, far: 2600, scree: 5200, held: 300, heldFar: 1300 }

export function rockField(scene: T.Scene, pbr: Pick<PbrTerrain, 'albedo' | 'normal'>, land?: Cover) {
  const material = drown(rockMaterial(pbr), land)
  const cast = drown(bury(seat(new T.MeshDepthMaterial(), 'instanceMatrix[3].xyz', footprint), 'instanceMatrix[3]', stoneDrop), land)
  // Every kind is cut once, before the first frame. A mesh takes up whichever
  // shape is in sight, so there are never more draws than shapes of one kind.
  const details = { near: 7, far: 2, scree: 1 }
  const blocks = Array.from({ length: heldShapes }, (_, k) => heldBlock(k))
  const layers = (['near', 'far', 'scree', 'held', 'heldFar'] as const).map((layer) => {
    const cuts = layer === 'held' || layer === 'heldFar' ? blocks : Array.from({ length: kinds * shapes }, (_, k) =>
      fracturedRock(Math.floor(k / shapes) as Kind, k % shapes, details[layer]))
    const meshes = Array.from({ length: Math.min(shapes, cuts.length) }, (_, k) => {
      const mesh = new T.InstancedMesh(cuts[k], material, capacity[layer])
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(capacity[layer] * 3), 3)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.receiveShadow = true
      mesh.castShadow = layer === 'near' || layer === 'held'
      mesh.customDepthMaterial = cast
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.count = 0
      mesh.visible = false
      scene.add(mesh)
      return mesh
    })
    return { cuts, meshes }
  })
  const [near, far, scree, held, heldFar] = layers
  const all = layers.flatMap(layer => layer.meshes)
  const crew = rockCrew(), coarse = plots(crew, nearPlots, false), beyond = plots(crew, farPlots, false, nearPlots), litter = plots(crew, 3, true)
  const last = new T.Vector3(Infinity, 0, 0)
  let complete = false, of = loads, arrived = 0, rested = 0
  function put({ cuts, meshes }: (typeof layers)[number], rock: Rock) {
    const cut = cuts[rock.fast ? rock.shape : rock.kind * shapes + rock.shape]
    let mesh = meshes.find(m => m.geometry === cut)
    if (!mesh) {
      mesh = meshes.find(m => !m.count)
      if (!mesh) return
      mesh.geometry = cut
    }
    if (mesh.count >= mesh.instanceMatrix.count) return
    rock.matrix.toArray(mesh.instanceMatrix.array as Float32Array, mesh.count * 16)
    const c = mesh.instanceColor!.array as Float32Array
    c[mesh.count * 3] = rock.tint
    c[mesh.count * 3 + 1] = rock.fast ? 0 : rock.fresh ? -1 : clamp(1.5 * noise(rock.x / 19, rock.z / 23) - 0.25)
    c[mesh.count * 3 + 2] = rock.kind + clamp(rock.proud, 0.01, 0.99)
    mesh.count++
  }
  function update(eye: T.Vector3) {
    const still = of === loads && last.distanceToSquared(eye) < 9
    if (still && complete) return
    // Laying out what has come in goes over every rock in sight, so a few plots are taken in at once.
    if (still && crew.works && (crew.arrived === arrived || ++rested < 6)) return
    arrived = crew.arrived
    rested = 0
    last.copy(eye)
    of = loads
    for (const mesh of all) mesh.count = 0
    const height = eye.y - altitude(eye.x, eye.z)
    const deadline = performance.now() + 1.6
    complete = true
    if (height < farPlots * cell) {
      const show = (plot: Rock[]) => {
        for (const rock of plot) {
          const d = Math.hypot(rock.x - eye.x, rock.y - eye.y, rock.z - eye.z)
          if (d < seenTo(rock.size)) put(rock.fast ? d < 48 ? held : heldFar : d < 5 + rock.size * 13 ? near : d < 130 ? far : scree, rock)
        }
      }
      // The live shadow map ends 40 m out. Past it the ground has to be told.
      const shades: Block[] = []
      complete = coarse(eye, deadline, plot => {
        show(plot)
        for (const { x, z, size, proud, fast } of plot) if (size > 0.42 && !fast) shades.push({ x, z, w: 1.3 * size, d: 1.3 * size, h: size * (proud + 0.45) })
      })
      if (complete) castStones('rocks', eye, shades, (nearPlots - 1) * cell)
      // Farther boulders are worked out once everything around the eye lies.
      complete = beyond(eye, complete ? deadline : 0, show) && complete
      if (height < 14) complete = litter(eye, deadline, (plot) => {
        for (const rock of plot) if (Math.hypot(rock.x - eye.x, rock.y - eye.y, rock.z - eye.z) < seenTo(rock.size)) put(scree, rock)
      }) && complete
    }
    for (const mesh of all) {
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
    crew.stop()
    cast.dispose()
    for (const { cuts } of layers) for (const cut of cuts) cut.dispose()
    for (const mesh of all) {
      mesh.dispose()
      scene.remove(mesh)
    }
  })
  return Object.assign(update, { pending: () => !complete, dispose: () => material.dispose() })
}
