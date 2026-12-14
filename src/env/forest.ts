import * as T from 'three'
import { apron, bank, random, strips } from '../land'
import type { Obstacle } from '../world'
import { canopy, shadowBounds } from './terrain'
import { sunlight } from './weather'

// Draw individual boughs once, then reuse their silhouettes across the valley.
// Overlapping shaded sprays keep detail even when a whole tree is a dozen pixels.
function foliage(birch: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 768
  const ctx = canvas.getContext('2d')!
  const rng = random(birch ? 261 : 729)
  const stroke = (x: number, y: number, u: number, v: number, width: number, color: string) => {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  stroke(192, 768, 192, 12, birch ? 9 : 13, birch ? '#a99d83' : '#483c30')
  const branches = birch ? 87 : 182
  for (let i = branches; i > 0; i--) {
    const t = i / branches
    const y = (birch ? 537 : 655) * t + 14
    const side = rng() > 0.5 ? 1 : -1
    const r = birch ? Math.sin(t * 2.7) ** 0.58 : t ** 0.72
    const dx = r * side * (44 + rng() * 112)
    const dy = birch ? -rng() * y * 0.32 : r * (rng() * 82 - 17)
    const shade = (1 - t) * 0.54 + rng() * 0.34 + (side < 0 ? 0.13 : 0)
    stroke(192, y, 192 + dx, y + dy, 2 + t * 3, birch ? '#78664b' : '#342f22')
    const light = birch ? 12 + shade * 22 : 7 + shade * 22
    for (let j = 0; j < 45; j++) {
      const f = rng()
      const x = 192 + dx * f
      const a = y + dy * f
      const endX = x + side * (rng() * 22 + 2) * (birch ? 1 : r)
      const endY = a + (rng() - 0.42) * (birch ? 76 : 72 * r + 8) * (1.4 - f)
      const color =
        'hsl(' + (birch ? 69 : 112) + ', ' + (birch ? 31 : 19) + '%, ' + (light + rng() * 6) + '%)'
      stroke(x, a, endX, endY, birch ? 7 : 4, color)
      for (let k = 0; k < 5; k++) {
        const u = endX + rng() * 14 - 7,
          v = endY + rng() * 14 - 7
        if (birch) {
          ctx.fillStyle = color
          ctx.fillRect(u, v, 5 + rng() * 7, 4 + rng() * 8)
        } else stroke(endX, endY, u, v, 2, color)
      }
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}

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

export function forest(
  scene: T.Scene,
  obstacles: Obstacle[],
  surface: (x: number, z: number) => number,
) {
  const rng = random(235)
  const shadows = shadowField()
  const time = { value: 0 }
  const cards = new T.BufferGeometry()
  // prettier-ignore
  cards.setAttribute('position',new T.Float32BufferAttribute([
    -.5,0,0, .5,0,0, .5,1,0, -.5,1,0,
    0,0,-.5, 0,0,.5, 0,1,.5, 0,1,-.5,
  ],3))
  cards.setAttribute(
    'uv',
    new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2),
  )
  cards.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
  const paints = [false, true].map((birch) => {
    const mat = new T.MeshBasicMaterial({
      map: foliage(birch),
      alphaTest: 0.31,
      side: T.DoubleSide,
    })
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.wind = time
      shader.vertexShader =
        'uniform float wind;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        transformed.x += .014*position.y*position.y*sin(wind*1.9+dot(instanceMatrix[3].xz,vec2(.15,.21)));
      `,
        )
    }
    return mat
  })
  const disposeShadow = () => {
    shadows.texture.dispose()
    cards.removeEventListener('dispose', disposeShadow)
  }
  cards.addEventListener('dispose', disposeShadow)
  const cells = new Map<string, { species: number; trees: Obstacle[] }>()
  for (let i = 0; i < 104000; i++) {
    const x = (rng() - 0.5) * 3180,
      z = (rng() - 0.5) * 5520 - 1200
    const y = surface(x, z)
    if (y > 360 || bank(x, z) < 17 || apron(x, z) < 12 || rng() > canopy(x, z) * (1 - y / 485))
      continue
    if (strips.some((s) => Math.abs(x - s.x) < 48 && Math.abs(z - s.z) < s.length / 2 + 430))
      continue
    const birch = rng() < 0.125
    const h = (birch ? 5 : 8) + rng() ** 1.8 * (birch ? 8 : 16)
    const o = { x, y: y - 1.15, z, h, w: h * 0.15, d: h * 0.15 }
    obstacles.push(o)
    const key = [Math.floor(x / 860), Math.floor(z / 860), birch].join(',')
    if (!cells.has(key)) cells.set(key, { species: Number(birch), trees: [] })
    cells.get(key)!.trees.push(o)
  }
  const obj = new T.Object3D(),
    color = new T.Color()
  for (const { species, trees } of cells.values()) {
    const mesh = new T.InstancedMesh(cards, paints[species], trees.length)
    trees.forEach(({ x, y, z, h }, i) => {
      const width = h * (species ? 0.56 : 0.28) * (1 + rng() * 0.53)
      shadows.stamp(x, z, h, width)
      obj.position.set(x, y, z)
      obj.rotation.y = rng() * Math.PI
      obj.scale.set(width, h, width)
      obj.updateMatrix()
      mesh.setMatrixAt(i, obj.matrix)
      mesh.setColorAt(
        i,
        color
          .setRGB(0.78 + rng() * 0.7, 0.84 + rng() * 0.37, 0.81 + rng() * 0.54)
          .multiplyScalar(0.72 + rng() * 0.58),
      )
    })
    mesh.renderOrder = 2
    scene.add(mesh)
    const dispose = () => {
      mesh.dispose()
      cards.removeEventListener('dispose', dispose)
    }
    cards.addEventListener('dispose', dispose)
  }
  return {
    shadows: shadows.texture,
    update(seconds: number) {
      time.value = seconds
    },
  }
}
