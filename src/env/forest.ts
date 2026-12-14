import * as T from 'three'
import { stripDistance, apron, bank, noise, random, river, smooth, strips, waterWidth } from '../land'
import { flyway, streamStands } from './stands'
import type { Obstacle } from '../world'
import { groundModels, species, treeModels } from './boughs'
import { canopy, shadowBounds } from './terrain'
import { sunlight } from './weather'

const shadowWidth = 2048,
  shadowHeight = 4096

// Long evening shadows and ambient occlusion remain visible beyond the
// aircraft's small, high-resolution shadow camera. Bake only static vegetation.
function shadowField() {
  const bytes = new Uint8Array(shadowWidth * shadowHeight).fill(255)
  const texture = new T.DataTexture(bytes, shadowWidth, shadowHeight, T.RedFormat)
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return {
    texture,
    stamp(x: number, z: number, h: number, w: number) {
      const length = Math.ceil(h / sunlight.y)
      for (let i = 0; i < length; i++) {
        const u = Math.floor(
          ((x - sunlight.x * i - shadowBounds.x) / shadowBounds.z + 0.5) * shadowWidth,
        )
        const v = Math.floor(
          ((z - sunlight.z * i - shadowBounds.y) / shadowBounds.w + 0.5) * shadowHeight,
        )
        const r = Math.ceil(w * 0.32 * (1 - i / length))
        for (let j = -r; j <= r; j++) {
          const k = (v + j) * shadowWidth + u
          bytes[k] = Math.min(bytes[k], i < h * 0.4 ? 48 : 65 + Math.round((89 * i) / length))
        }
      }
    },
  }
}

type Surface = (x: number, z: number) => number
type Tree = {
  x: number
  y: number
  z: number
  h: number
  width: number
  id: number
  angle: number
  tint: T.Color
}
const cellSize = 600
const farBase = 320,
  metresPerHeight = 116
// Refresh after moving five metres. The overlap covers that movement
// plus the full transition to the projected canopy.
const refresh = 5,
  nearEnd = 47,
  nearRadius = nearEnd + refresh + 1
type Stand = { x: number; z: number; trees: Tree[] }

function protectedGround(x: number, z: number) {
  return (
    apron(x, z) < 12 ||
    strips.some((s) => Math.abs(x - s.x) < 48 && Math.abs(z - s.z) < s.length / 2 + 430)
  )
}

function populate(
  surface: Surface,
  obstacles: Obstacle[],
  shadows: ReturnType<typeof shadowField>,
) {
  const rng = random(235),
    stands = new Map<string, Stand>()
  function plant(kind: keyof typeof species, x: number, y: number, z: number, h: number) {
    const { start, count, width: ratio } = species[kind]
    const id = start + Math.floor(rng() * count)
    const width = h * ratio * (0.8 + rng() * 0.46)
    const tint = new T.Color().setRGB(0.84 + rng() * 0.31, 0.94 + rng() * 0.15, 0.85 + rng() * 0.36)
    if (kind === 'black') tint.multiply(new T.Color(0.64, 0.84, 0.95))
    if (kind === 'birch' || kind === 'aspen' || kind === 'poplar') {
      const autumn = noise(x / 46 + 34, z / 48) * 0.65 + rng() * 0.35
      tint.setRGB(0.64 + autumn * 1.27, 0.77 + autumn * 0.13, 0.91 - autumn * 0.58)
    }
    tint.multiplyScalar(0.65 + rng() * 0.62)
    const a = Math.floor(x / cellSize),
      b = Math.floor(z / cellSize),
      key = a + ',' + b
    if (!stands.has(key))
      stands.set(key, { x: (a + 0.5) * cellSize, z: (b + 0.5) * cellSize, trees: [] })
    stands.get(key)!.trees.push({ x, y, z, h, width, id, angle: rng() * Math.PI * 2, tint })
    shadows.stamp(x, z, h, kind === 'snag' ? 0.35 : width)
    // Keep a solid core for wing strikes, while leaving space to walk
    // between boughs. Flexible riverside brush is not a solid tree.
    if (kind !== 'alder' && kind !== 'willow') {
      const core = kind === 'snag' ? 0.025 * h : Math.min(width * 0.44, h * 0.15)
      obstacles.push({ x, y, z, h, w: core, d: core })
    }
  }

  // Jittered plots prevent several mature trunks occupying the same place.
  // Follow the existing ground colour field, with a wetter river corridor
  // and separate scales for treeline, burns and individual groves.
  for (let u = flyway.left; u < flyway.right; u += 6)
    for (let v = flyway.top; v < flyway.bottom; v += 6) {
      const x = u + 0.65 + rng() * 4.7,
        z = v + 0.65 + rng() * 4.7
      const d = bank(x, z)
      if (d < 15 || protectedGround(x, z)) continue
      const y = surface(x, z)
      const treeline = 245 + noise(x / 205 + 3, z / 173) * 168
      if (y > treeline || y < 1) continue
      const elevation = smooth(115, treeline, y)
      const slope = Math.max(Math.abs(surface(x + 6, z) - y), Math.abs(surface(x, z + 6) - y)) / 6
      const fertile = smooth(15, 35, d) * (1 - smooth(70, 166, d))
      const woods = canopy(x, z)
      const patch = noise(x / 38 - 5, z / 42)
      const density = Math.max(woods * (0.21 + 0.81 * patch), fertile * 0.93)
      if (
        rng() >
        density *
          (1 - elevation) *
          (1 - 0.42 * smooth(78, 197, y)) *
          (1 - smooth(0.5, 1.12, slope)) *
          (1 - smooth(1360, 1590, Math.abs(x)))
      )
        continue
      const burn = noise(x / 176 - 19, z / 215 + 6) * 0.77 + patch * 0.23 > 0.808 && d > 85
      if (burn && rng() < 0.56) continue
      const poor =
        elevation > 0.38 || density < 0.46 || (noise(x / 95 + 6, z / 125) < 0.32 && fertile < 0.25)
      const grove = noise(x / 69 + 84, z / 77) * 0.66 + patch * 0.19 + rng() * 0.15
      const deciduous = grove > 0.706 - fertile * 0.081 && elevation < 0.45
      const kind =
        burn || rng() < 0.019
          ? 'snag'
          : deciduous
            ? fertile > 0.45
              ? 'poplar'
              : patch > 0.6
                ? 'aspen'
                : 'birch'
            : poor || rng() < 0.21
              ? 'black'
              : 'white'
      const h =
        (kind === 'black' ? 6 + rng() * 10 : kind === 'white' ? 12 + rng() * 13 : 8 + rng() * 11) *
        (1 - elevation * 0.54) *
        (0.76 + 0.26 * patch + fertile * 0.13) *
        (rng() < 0.13 ? 0.54 : 1)
      plant(kind, x, y, z, h)
    }
  for (let z = -3800; z < 1480; z += 2.5)
    for (const sign of [-1, 1]) {
      const edge = river(z) + sign * waterWidth(z)
      for (let i = 0; i < 6; i++) {
        const x = edge + sign * (4 + i * 3.1 + rng() * 2.6),
          v = z + rng() * 2.4
        if (noise(x / 27, v / 32) + rng() * 0.44 < 0.62 || protectedGround(x, v)) continue
        const y = surface(x, v)
        if (y > 0.55 && y < 9) plant(i < 3 ? 'willow' : 'alder', x, y, v, 1.6 + rng() * 2.8)
      }
    }
  return [...stands.values()]
}

// Complementary screen-door coverage avoids transparent sorting and depth
// artifacts where full branches give way to the projected canopy.
const fade = `smoothstep(32., ${nearEnd}., distance(cameraPosition, instanceMatrix[3].xyz))`
const dither = 'fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))'
function crownsMaterial(crowns: T.Texture, time: T.IUniform<number>) {
  const mat = new T.MeshBasicMaterial({ map: crowns, alphaTest: 0.31, side: T.DoubleSide })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wind = time
    shader.uniforms.sun = { value: sunlight }
    const vars = 'varying vec2 overheadUV; varying float blendTop, fade;\n'
    shader.vertexShader =
      vars +
      'uniform float wind; uniform vec3 sun;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      vec3 root=instanceMatrix[3].xyz;
      vec3 eye=cameraPosition-root;
      float dist=length(eye);
      vec3 right=normalize(vec3(eye.z,0.,-eye.x)+vec3(.0001,0.,0.));
      float id=instanceColor.r;
      float w=instanceMatrix[0].x, h=instanceMatrix[1].y;
      float slope=clamp(eye.y/max(dist,1.),0.,1.);
      blendTop=smoothstep(.75,.98,slope);
      float reach=min(1430.,${farBase}.+h*${metresPerHeight}.);
      fade=${fade}*(1.-smoothstep(reach-490.,reach,dist));
      vec3 up=mix(vec3(0.,1.,0.),cross(normalize(eye),right)*w/h,blendTop);
      vec3 offset=right*position.x*w+up*(uv.y-.5)*h+vec3(0.,h*mix(.49,.74,blendTop),0.);
      offset.x+=.008*h*uv.y*uv.y*sin(wind*1.9+dot(root.xz,vec2(.15,.21)));
      vec3 transformed=offset/vec3(w,h,w);
      if(fade==0.) transformed=vec3(0.);
      vMapUv=(vec2(mod(id,8.),floor(id/8.))*vec2(256.,512.)+vec2(6.)+vec2(uv.x,1.-uv.y)*vec2(244.,500.))/vec2(2048.,1152.);
      overheadUV=(vec2(128.*id+3.,1027.)+uv*122.)/vec2(2048.,1152.);
      vMapUv.y=1.-vMapUv.y;
      overheadUV.y=1.-overheadUV.y;
      // Across-crown shading follows the sun as the pilot turns.
      float light=dot(right,sun)*position.x*1.8+dot(normalize(eye),sun)*.36;
      vec3 tint=vec3(instanceColor.g,instanceColor.b,instanceColor.b*.88);
      vColor.rgb=tint*(.31+.72*uv.y)*(.79+max(-.44,light)*.8);
    `,
      )
    shader.fragmentShader =
      vars +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      if(1.5*fade<=${dither}) discard;
      vec4 sampleColor=texture2D(map,vMapUv,-.45);
      if(blendTop>0.) sampleColor=mix(sampleColor,texture2D(map,overheadUV,-.45),blendTop);
      diffuseColor*=sampleColor;
      diffuseColor.rgb/=max(.62,sampleColor.a);
    `,
      )
  }
  return mat
}

function branchMaterial(map: T.Texture, time: T.IUniform<number>, ground: boolean) {
  const mat = new T.MeshStandardMaterial({
    map,
    alphaTest: ground ? 0.235 : 0.44,
    roughness: 0.98,
    vertexColors: true,
    side: T.DoubleSide,
  })
  mat.customProgramCacheKey = () => (ground ? 'undergrowth' : 'branches')
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wind = time
    shader.vertexShader =
      'varying float fade; uniform float wind;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      fade=${ground ? 'smoothstep(20.,32.,distance(cameraPosition,instanceMatrix[3].xyz))' : fade};
      float gust=sin(wind*1.9+dot(instanceMatrix[3].xz,vec2(.15,.21)));
      transformed.x+=.026*position.y*position.y*gust;
    `,
      )
    shader.fragmentShader =
      'varying float fade;\n' +
      shader.fragmentShader
        .replace('#include <map_fragment>', 'diffuseColor*=texture2D(map,vMapUv,-1.15);')
        .replace(
          '#include <alphatest_fragment>',
          `
        #include <alphatest_fragment>
        if(1.5*fade-.5>${dither}) discard;
        diffuseColor.rgb/=max(.38,diffuseColor.a);
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `
        #include <normal_fragment_begin>
        // Shade a spray as a volume, even when we see the back of a card.
        normal*=faceDirection;
      `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
        #include <emissivemap_fragment>
        float through=max(0.,-dot(normal,directionalLights[0].direction));
        totalEmissiveRadiance+=diffuseColor.rgb*through*vec3(.32,.27,.13);
      `,
        )
  }
  return mat
}

export function forest(scene: T.Scene, obstacles: Obstacle[], surface: Surface) {
  const shadows = shadowField(),
    time = { value: 0 }
  const stands = populate(surface, obstacles, shadows)
  const { models, branches, crowns } = treeModels()
  const cards = new T.PlaneGeometry()
  const far = crownsMaterial(crowns, time)
  const close = branchMaterial(branches, time, false),
    ground = branchMaterial(branches, time, true)
  function batch(g: T.BufferGeometry, mat: T.Material, size: number) {
    const mesh = new T.InstancedMesh(g, mat, size)
    mesh.castShadow = mat === close
    mesh.renderOrder = 2
    scene.add(mesh)
    // On live reload main disposes geometries and materials, but instance
    // buffers are owned by the InstancedMesh itself.
    const release = () => {
      mesh.dispose()
      g.removeEventListener('dispose', release)
    }
    g.addEventListener('dispose', release)
    return mesh
  }
  cards.addEventListener('dispose', () => shadows.texture.dispose())
  const matrix = new T.Matrix4(),
    color = new T.Color()
  // Sort once. The prefix of taller stems keeps distant ridgelines
  // populated without submitting every sapling in the valley.
  const distant = stands.map((stand) => {
    stand.trees.sort((a, b) => b.h - a.h)
    const mesh = batch(cards, far, stand.trees.length)
    stand.trees.forEach(({ x, y, z, h, width, id, tint }, i) => {
      mesh.setMatrixAt(i, matrix.makeScale(width, h, width).setPosition(x, y, z))
      mesh.setColorAt(i, color.setRGB(id, tint.r, tint.g))
    })
    mesh.computeBoundingSphere()
    return { stand, mesh }
  })
  // Within 53 m even a full 6 m lattice has fewer than 400 stems.
  // Willow and alder use separate meshes with three rows per bank.
  const near = models.map((g) => batch(g, close, 512))
  const surrounding = streamStands(scene, obstacles, cards, far, near)
  const { cover: plants, log: wood } = groundModels()
  const cover = plants.map((g) => batch(g, ground, 11 * 11 * 32)),
    logs = batch(wood, ground, 11 * 11)
  const dynamic = [...near, ...cover, logs]
  const last = new T.Vector3(Infinity, 0, 0)
  const obj = new T.Object3D()
  function scatter(camera: T.Vector3) {
    // Reseed each eight-metre plot, so the same logs and shrubs return
    // after circling the field. Only submit plots within walking distance.
    const a = Math.floor(camera.x / 8),
      b = Math.floor(camera.z / 8)
    for (let u = a - 5; u <= a + 5; u++)
      for (let v = b - 5; v <= b + 5; v++) {
        const rng = random(Math.imul(u, 23849) ^ Math.imul(v, 513943))
        for (let i = 0; i < 32; i++) {
          const x = (u + rng()) * 8,
            z = (v + rng()) * 8
          const h = 0.17 + rng() ** 2 * (i % 11 === 0 ? 0.85 : 0.49),
            angle = rng() * Math.PI * 2
          const planar = (camera.x - x) ** 2 + (camera.z - z) ** 2
          if (planar > 38 ** 2) continue
          const y = surface(x, z)
          if (planar + (camera.y - y) ** 2 > 38 ** 2) continue
          if (
            y < 0.6 ||
            bank(x, z) < 4 ||
            apron(x, z) < 3 ||
            strips.some(
              (s) => stripDistance(s, x, z) < 5 || (s.surface === 'sand' && stripDistance(s, x, z) < 55),
            )
          )
            continue
          const log = i === 0 && canopy(x, z) > 0.43 && angle < 2.7
          if (!log && noise(x / 5, z / 5) < 0.27) continue
          const cushion = i % 4 === 1
          obj.rotation.set(0, angle, 0)
          if (log) {
            const length = h * 5 + 2
            const dx = Math.cos(angle) * length * 0.5,
              dz = -Math.sin(angle) * length * 0.5
            const left = surface(x - dx, z - dz),
              right = surface(x + dx, z + dz)
            obj.position.set(x, (left + right) * 0.5 + 0.015 * length, z)
            obj.rotation.z = Math.atan2(right - left, length)
            obj.scale.setScalar(length)
          } else {
            obj.position.set(x, y - (cushion ? 0.016 : 0.05), z)
            obj.scale.set(h * 1.16, cushion ? h * 0.27 : h, h * 1.16)
          }
          obj.updateMatrix()
          const mesh = log ? logs : cover[cushion ? 3 : i % 11 === 0 ? 2 : i % 5 === 0 ? 1 : 0]
          mesh.setMatrixAt(mesh.count++, obj.matrix)
        }
      }
  }
  return {
    shadows: shadows.texture,
    crowns,
    update(seconds: number, camera: T.Vector3) {
      time.value = seconds
      surrounding.update(camera)
      if (camera.distanceToSquared(last) < refresh ** 2) return
      last.copy(camera)
      for (const mesh of dynamic) mesh.count = 0
      for (const { stand, mesh } of distant) {
        const distance = Math.hypot(camera.x - stand.x, camera.z - stand.z)
        const minHeight = (distance - cellSize * Math.SQRT1_2 - refresh - farBase) / metresPerHeight
        let lo = 0,
          hi = stand.trees.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (stand.trees[mid].h >= minHeight) lo = mid + 1
          else hi = mid
        }
        mesh.count = lo
        mesh.visible = lo > 0
        if (
          Math.abs(camera.x - stand.x) > cellSize / 2 + nearRadius ||
          Math.abs(camera.z - stand.z) > cellSize / 2 + nearRadius
        )
          continue
        for (const { x, y, z, h, width, id, angle, tint } of stand.trees) {
          if ((x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2 > nearRadius ** 2)
            continue
          const mesh = near[id]
          obj.position.set(x, y, z)
          obj.rotation.set(0, angle, 0)
          obj.scale.set(width, h, width)
          obj.updateMatrix()
          mesh.setColorAt(mesh.count, tint)
          mesh.setMatrixAt(mesh.count++, obj.matrix)
        }
      }
      surrounding.close(camera)
      if (camera.y < 615 && camera.y - surface(camera.x, camera.z) < 56) scatter(camera)
      for (const mesh of dynamic) {
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        mesh.computeBoundingSphere()
      }
    },
  }
}
