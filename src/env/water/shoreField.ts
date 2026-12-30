import * as T from 'three'
import { apron, approach, bank, clamp, noise, random, smooth, surveyAltitude } from '../../land'
import { townGap } from '../../clearings'
import { nearSupply } from '../../places/settlements'
import { trailGap } from '../../wildlife/trails'
import { inland, landAt, wayGap } from '../../worldsim'
import { rockKind, kinds, type Rock as Kind } from '../alpine/bedrock'
import { nearPier } from '../alpine/footprint'
import { fracturedRock, rest, shapes, shapesHere } from '../alpine/fracture'
import { rockMaterial } from '../alpine/rocks'
import { seat } from '../close/seat'
import { reflectLayer } from '../../render/reflection'
import type { PbrTerrain } from '../pbrTerrain'
import { cragginess, inlandFrom, tideBands } from './tideline'

// What lies along the edge of the sea: ledges of bedrock running into the water
// under steep land, boulders and cobbles at their foot, and drift logs left at
// the high line of the beaches. Pieces may lie on the sea bed. The water draws
// those through its own depth.

export type Stone = { x: number; y: number; z: number; size: number; kind: Kind; shape: number; tint: number; proud: number; matrix: T.Matrix4 }
export type Log = { x: number; y: number; z: number; length: number; tone: number; matrix: T.Matrix4 }
export type Plot = { stones: Stone[]; logs: Log[] }

const cell = 16, radius = 36
const span = 24, perSize = 200
const nothing: Plot = { stones: [], logs: [] }

/** Moorings, roads, runways and streams stay open. */
function open(x: number, z: number, r: number) {
  return apron(x, z) > 6 + r && !approach(x, z, r) && wayGap(x, z) > r + 1 && townGap(x, z) > r + 14 &&
    trailGap(x, z) > r && !nearPier(x, z, r + 4) && !nearSupply(x, z, r) && !inland(x, z)
}

/** The stones and logs of one 16 m plot, the same on every visit. */
export function shorePlot(i: number, j: number): Plot {
  const left = i * cell, top = j * cell, mx = left + cell / 2, mz = top + cell / 2
  const middle = bank(mx, mz)
  if (middle > 26 || middle < -18) return nothing
  const way = inlandFrom(mx, mz), crag = cragginess(mx, mz, middle, way)
  const rng = random(Math.imul(i, 60913) ^ Math.imul(j, 35117) ^ 2903)
  const plot: Plot = { stones: [], logs: [] }
  // Ledges all run the way the beds strike, which turns slowly along a coast.
  const strike = 0.9 + 1.6 * (noise(mx / 900, mz / 900 + 7) - 0.5)
  for (let k = 0; k < 74; k++) {
    const x = left + rng() * cell, z = top + rng() * cell
    const roll = rng(), pick = rng(), yaw = rng(), lean = rng(), tint = rng(), cut = rng()
    const d = bank(x, z)
    if (d < -7 || d > 15) continue
    const rocky = clamp(crag + 0.7 * (noise(x / 23, z / 21) - 0.5))
    // Loose stone gathers in patches, thickest where the waves break.
    const heap = smooth(0.34, 0.66, noise(x / 11 + 3, z / 12)) * smooth(-7, -1, d) * (1 - smooth(6, 12, d))
    let size: number, squat: number, sink = 0, turn = yaw * 6.2832
    if (roll < 0.13 * rocky) {
      size = 1.3 + 2.2 * pick * pick
      squat = 0.42 + 0.3 * lean
      sink = 0.24 * size
      turn = strike + 0.35 * (yaw - 0.5)
    } else if (roll < 0.13 * rocky + (0.05 + 0.27 * rocky) * (0.3 + 0.7 * heap)) {
      size = 0.3 + 0.95 * pick ** 3
      squat = 0.72 + 0.3 * lean
    } else if (roll > 1 - (0.22 + 0.4 * rocky) * heap) {
      size = 0.09 + 0.2 * pick * pick
      squat = 0.6 + 0.3 * lean
    } else continue
    if (!open(x, z, size)) continue
    const kind = rockKind(x, z), shape = Math.floor(cut * shapesHere(x, z))
    // The coarsest cut has too few corners to tell its underside from its top.
    const lie = rest(kind, shape, 2, x, z, size, squat, turn, lean - 0.5, tint - 0.5)
    if (!lie) continue
    const e = lie.matrix.elements
    e[13] -= sink
    plot.stones.push({ x, y: e[13], z, size, kind, shape, tint, proud: (e[13] - lie.ground) / size, matrix: lie.matrix })
  }
  // Logs float in on the highest tides and are left lying along the line.
  const many = (1 - 0.75 * crag) * smooth(0.36, 0.62, noise(mx / 47 + 9, mz / 53))
  for (let k = 0; k < 5; k++) {
    const x = left + rng() * cell, z = top + rng() * cell, roll = rng(), pick = rng(), bend = rng(), tone = rng()
    const d = bank(x, z)
    if (roll > many || Math.abs(d - 9.5) > 3) continue
    const length = 3.5 + 8.5 * pick * pick, r = 0.13 + 0.019 * length
    const heading = Math.atan2(way[0], -way[1]) + (bend - 0.5) * 0.7
    const u = Math.cos(heading) * length / 2, v = Math.sin(heading) * length / 2
    const a = surveyAltitude(x - u, z - v), b = surveyAltitude(x + u, z + v), y = surveyAltitude(x, z)
    // On a tide flat the sea would lift it off again.
    if (Math.min(a, b, y) < 0.7) continue
    // It must lie along the ground, neither bridging a hollow nor through a hump.
    if (Math.abs((a + b) / 2 - y) > 0.3 || Math.abs(a - b) > 0.2 * length) continue
    if (![0, 1, -1].every(t => open(x + t * u, z + t * v, 1) && bank(x + t * u, z + t * v) > 4)) continue
    const lie = Math.max(y, (a + b) / 2) + 0.55 * r
    const along = new T.Vector3(2 * u, b - a, 2 * v).normalize()
    const matrix = new T.Matrix4().compose(new T.Vector3(x, lie, z),
      new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), along), new T.Vector3(length, r, r))
    plot.logs.push({ x, y: lie, z, length, tone, matrix })
  }
  return plot.stones.length || plot.logs.length ? plot : nothing
}

// Rockweed: strands as wide as a finger that hang down the rock in clumps, over
// one another and with dark gaps between. Height of the mat, 0 to 1.
const weedMat = /* glsl */ `
  float weedMat(vec2 u){
    u += .10*(vec2(shellNoise(u*2.9+4.),shellNoise(u*3.1+31.))-.5);
    float clump = shellNoise(vec2(u.x*9.,u.y*5.));
    float strand = shellNoise(vec2(u.x*62.+6.*clump,u.y*11.+9.*clump));
    float blade = shellNoise(vec2(u.x*118.,u.y*34.+5.*clump));
    // Each clump lies over the next. It is thick at its root and frays out
    // below, where the dark of the one beneath shows between its ends.
    float shag = fract(u.y*4.3+2.4*clump+.55*strand);
    float layer = smoothstep(0.,.16,shag)*(1.-.85*shag);
    return clamp(layer*(.42+.30*clump+.34*strand)+.14*blade,0.,1.);
  }
`

/** The rock of the hills, wearing the marks of the tide. */
function shoreMaterial(pbr: Pick<PbrTerrain, 'albedo' | 'normal'>) {
  const material = rockMaterial(pbr), before = material.onBeforeCompile, key = material.customProgramCacheKey
  const sky = 'reflectedLight.indirectDiffuse *= vec3(.66,.77,.93)*(.7+.3*clamp(rn.y,0.,1.));'
  const foot = 'diffuseColor.rgb *= mix(.38,1.,smoothstep(-.05,.36,rockSeat.x));'
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    if (![foot, sky].every(line => shader.fragmentShader.includes(line))) throw new Error('shoreField: the rock material has changed')
    shader.vertexShader = 'varying vec4 tideAt;\n' + tideBands + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float girth = length(instanceMatrix[0].xyz);
      // Shrink away over the last stretch instead of popping out of sight.
      transformed *= 1.-smoothstep(.82,1.,distance(cameraPosition,instanceMatrix[3].xyz)/(${span}.+${perSize}.*girth));
      tideAt = vec4((instanceMatrix*vec4(position,1.)).xyz,girth);
      // A mat of weed is as thick as a hand and lies in heaps.
      float matted = smoothstep(.35,.7,girth)*(1.-smoothstep(.35,.75,tideAt.y))*smoothstep(-.3,.1,normal.y);
      vec3 heap = position*girth*3.4;
      if(matted>0.) transformed += normal*matted*(.16*shellNoise(heap.xz+heap.y*.9)+.07*shellNoise(heap.zx*2.7+heap.y*2.1)-.05)/girth*min(1.,girth);
    `)
    shader.fragmentShader = 'varying vec4 tideAt;\n' + tideBands + weedMat + shader.fragmentShader.replace(foot, `
      // Stones the waves roll about stay bare. Weed needs a rock that keeps still.
      float still = smoothstep(.16,.42,tideAt.w);
      vec3 stoneTone = diffuseColor.rgb;
      float level = tideAt.y+.30*sin(tideAt.x*.83+1.7*sin(tideAt.z*.47))*sin(tideAt.z*.71)+.35*(scan.a-.55);
      vec4 band = tideBands(level,.06+.5*fwidth(tideAt.y));
      // Weed hangs from the tops and sides and leaves the undersides bare.
      float under = 1.-smoothstep(-.4,.1,rn.y);
      band.w += band.x*under;
      band.x *= 1.-under;
      float speck = clamp(.5+1.5*(scan.a-.57),0.,1.);
      vec2 flat2 = planes.y>.5 ? rockAt.xz : planes.x>planes.z ? rockAt.zy : rockAt.xy;
      float weedH = .5; vec2 hang = vec2(0.);
      float pixelM = length(fwidth(rockAt))*.6, weedy = still*(1.-smoothstep(.012,.05,pixelM));
      if(band.x*weedy>.01){
        weedH = weedMat(flat2);
        // Slope of the mat, in the axes of the side it hangs on.
        float e = max(.006,pixelM);
        hang = (vec2(weedMat(flat2+vec2(e,0.)),weedMat(flat2+vec2(0.,e)))-weedH)/e*.022*band.x*weedy;
        bumps = mix(bumps,vec3(0.),.8*band.x);
        bumps -= planes.y>.5 ? vec3(hang.x,0.,hang.y) : planes.x>planes.z ? vec3(0.,hang.y,hang.x) : vec3(hang,0.);
        bumps -= rn*dot(rn,bumps);
        weedH = mix(.5,weedH,weedy);
        speck = mix(speck,clamp(1.5*weedH-.25,0.,1.),band.x*weedy);
      }
      if(band.y>.02){
        speck = mix(speck,shells(flat2,pixelM),band.y);
      }
      stoneTone = mix(stoneTone*(1.-.42*band.x),tideTone(.72*stoneTone,band,speck),still);
      // What the last waves reached is wet, and dark for it.
      float splashed = 1.-smoothstep(.10,.42,level);
      stoneTone *= 1.-.45*splashed*(1.-band.x*still);
      stoneTone *= mix(1.,.35+1.1*weedH,band.x*weedy);
      float soaked = max(splashed,.85*band.x*still);
      diffuseColor.rgb = stoneTone*mix(.5,1.,smoothstep(-.05,.30,rockSeat.x));
    `).replace(sky, sky + `
          // Lambert has no shine of its own. Water on stone and weed throws back the sky and the sun.
          vec3 wetView = normalize(vViewPosition);
          float edgeOn = pow(1.-clamp(dot(normal,wetView),0.,1.),4.);
          reflectedLight.indirectDiffuse += soaked*irradiance*(.012+.10*edgeOn)*clamp(.5+.5*normal.y,0.,1.);
          #if NUM_DIR_LIGHTS > 0
            float spark = pow(clamp(dot(normal,normalize(directionalLights[0].direction+wetView)),0.,1.),34.);
            reflectedLight.directDiffuse += soaked*directLight.color*spark*(.035+.3*edgeOn);
          #endif
    `)
  }
  material.customProgramCacheKey = function () { return key.call(this) + '|shore' }
  return material
}

/** How far off a stone of this size is still drawn. */
const reach = (size: number) => span + perSize * size

function logGeometry() {
  const g = new T.CylinderGeometry(0.72, 1, 1, 9, 6, false).rotateZ(Math.PI / 2)
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), end = Math.max(0, Math.abs(x) - 0.38) / 0.12
    // A slow bow, and a butt that spreads where the roots broke away.
    const a = Math.atan2(z, y), swell = 1 + (x < 0 ? 0.35 * end * end * (1 + 0.4 * Math.sin(3 * a)) : 0)
    p.setXYZ(i, x, y * swell + 0.5 * (0.25 - x * x) - 0.08, z * swell + 0.7 * Math.sin(3.1 * x + 0.4))
  }
  g.computeVertexNormals()
  return g
}

function logMaterial() {
  const material = new T.MeshLambertMaterial()
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec4 grainAt;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      grainAt = vec4(position.x*length(instanceMatrix[0].xyz),atan(position.z,position.y),instanceMatrix[3].xz);
      transformed *= 1.-smoothstep(480.,560.,distance(cameraPosition,instanceMatrix[3].xyz));
    `)
    // Weathered wood is split along its length. Average the lines out once they pass below a pixel.
    shader.fragmentShader = 'varying vec4 grainAt;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 turn = vec2(cos(grainAt.y),sin(grainAt.y));
      float lines = dot(turn,vec2(17.,11.))+1.3*sin(grainAt.x*1.1+turn.x*3.+grainAt.z);
      float check = sin(lines*2.1)*.6+sin(lines*5.3+grainAt.x*.7)*.4;
      diffuseColor.rgb *= 1.+.34*check*(1.-smoothstep(.4,2.2,fwidth(lines)*3.));
      diffuseColor.rgb *= .72+.28*smoothstep(-1.,.6,turn.x);
    `)
  }
  return seat(material, 'instanceMatrix[3].xyz')
}

const capacity = { near: 160, far: 1500, pebble: 2600 }, logCapacity = 420

export function shoreField(scene: T.Scene, pbr: Pick<PbrTerrain, 'albedo' | 'normal'>) {
  const material = shoreMaterial(pbr), cast = seat(new T.MeshDepthMaterial(), 'instanceMatrix[3].xyz')
  const details = { near: 7, far: 2, pebble: 1 }
  const dress = (mesh: T.InstancedMesh, shadow: boolean) => {
    mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.receiveShadow = true
    mesh.castShadow = shadow
    mesh.customDepthMaterial = cast
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.count = 0
    mesh.visible = false
    scene.add(mesh)
    return mesh
  }
  const layers = (['near', 'far', 'pebble'] as const).map((layer) => {
    const cuts = Array.from({ length: kinds * shapes }, (_, k) =>
      fracturedRock(Math.floor(k / shapes) as Kind, k % shapes, details[layer]))
    return { cuts, meshes: Array.from({ length: shapes }, (_, k) => dress(new T.InstancedMesh(cuts[k], material, capacity[layer]), layer === 'near')) }
  })
  const [near, far, pebble] = layers
  const timber = dress(new T.InstancedMesh(logGeometry(), logMaterial(), logCapacity), true)
  const all = [...layers.flatMap(layer => layer.meshes), timber]

  const offsets: [number, number][] = []
  for (let i = -radius; i <= radius; i++)
    for (let j = -radius; j <= radius; j++) if (i * i + j * j <= (radius + 0.5) ** 2) offsets.push([i, j])
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
  const built = new Map<number, Plot>()
  const last = new T.Vector3(Infinity, 0, 0)
  let complete = false, retry = Infinity

  function put({ cuts, meshes }: (typeof layers)[number], stone: Stone) {
    const cut = cuts[stone.kind * shapes + stone.shape]
    let mesh = meshes.find(m => m.geometry === cut)
    if (!mesh) {
      mesh = meshes.find(m => !m.count)
      if (!mesh) return
      mesh.geometry = cut
    }
    if (mesh.count >= mesh.instanceMatrix.count) return
    stone.matrix.toArray(mesh.instanceMatrix.array as Float32Array, mesh.count * 16)
    // Tint, lichen, and kind plus height above the ground, as the rock material reads them.
    mesh.instanceColor!.setXYZ(mesh.count++, stone.tint, 0, stone.kind + clamp(stone.proud, 0.01, 0.99))
  }
  function lay(log: Log) {
    if (timber.count >= logCapacity) return
    log.matrix.toArray(timber.instanceMatrix.array as Float32Array, timber.count * 16)
    // Silver once the bark has gone, brown where it came in lately.
    const fresh = log.tone > 0.7 ? 1 : 0, light = 0.75 + 0.5 * log.tone
    timber.instanceColor!.setXYZ(timber.count++, (fresh ? 0.15 : 0.27) * light, (fresh ? 0.105 : 0.25) * light, (fresh ? 0.07 : 0.215) * light)
  }
  function update(eye: T.Vector3) {
    const height = Math.max(0, eye.y)
    if (complete && last.distanceTo(eye) < 3 + 0.03 * height && performance.now() < retry) return
    last.copy(eye)
    for (const mesh of all) mesh.count = 0
    complete = true
    retry = Infinity
    // The largest ledges fade out by 725 m. Higher than that nothing would show.
    if (height < 700) {
      const a = Math.floor(eye.x / cell), b = Math.floor(eye.z / cell), deadline = performance.now() + 1.2
      if (built.size > offsets.length * 3) built.clear()
      let fresh = 0
      for (const [i, j] of offsets) {
        const key = (a + i) * 65536 + b + j
        let plot = built.get(key)
        if (!plot) {
          // The land here may still be on its way. Look again shortly, and
          // never take its absence for an empty shore.
          if (!landAt((a + i + 0.5) * cell, (b + j + 0.5) * cell)) {
            retry = performance.now() + 700
            continue
          }
          if (fresh && performance.now() > deadline) {
            complete = false
            continue
          }
          built.set(key, (plot = shorePlot(a + i, b + j)))
          fresh++
        }
        for (const stone of plot.stones) {
          const d = Math.hypot(stone.x - eye.x, stone.y - eye.y, stone.z - eye.z)
          if (d < reach(stone.size)) put(stone.size < 0.3 ? pebble : d < 6 + stone.size * 11 ? near : far, stone)
        }
        for (const log of plot.logs) if (Math.hypot(log.x - eye.x, log.y - eye.y, log.z - eye.z) < 560) lay(log)
      }
    }
    for (const mesh of all) {
      mesh.visible = mesh.count > 0
      // They stand in the water's edge, and show there to someone low enough.
      if (height < 90 && !pebble.meshes.includes(mesh)) mesh.layers.enable(reflectLayer)
      else mesh.layers.disable(reflectLayer)
      if (!mesh.count) continue
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, mesh.count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }
  material.addEventListener('dispose', () => {
    cast.dispose()
    timber.geometry.dispose()
    ;(timber.material as T.Material).dispose()
    for (const { cuts } of layers) for (const cut of cuts) cut.dispose()
    for (const mesh of all) {
      mesh.dispose()
      scene.remove(mesh)
    }
  })
  return Object.assign(update, { pending: () => !complete, dispose: () => material.dispose() })
}
