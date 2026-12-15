import * as T from 'three'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'

// One static, low-frequency reflection for the walkaround. Unlike the cabin's
// window strips, this gives curved surfaces a cool sky and a dark tree line.
// Direct sun and shadows still come from the weather system.
function outdoors() {
  const c = canvas(512, 256)
  const gradient = c.createLinearGradient(0, 0, 0, 256)
  for (const [t, color] of [
    [0, '#567da9'],
    [0.3, '#a2c7e0'],
    [0.445, '#f5f4e8'],
    [0.51, '#e9dfc9'],
    [0.56, '#675c49'],
    [1, '#413f3b'],
  ] as const)
    gradient.addColorStop(t, color)
  c.fillStyle = gradient
  c.fillRect(0, 0, 512, 256)
  const rand = random(632)
  for (let i = 0; i < 512; i++) {
    const a = (i * Math.PI) / 256
    c.fillStyle = '#58666c'
    c.fillRect(i, 110 + 9 * Math.sin(4 * a) + 4 * Math.cos(11 * a) + rand() * 2, 1, 27)
    c.fillStyle = '#292e22'
    c.fillRect(i, 121 + Math.sin(17 * a) * 2 - rand() * 5, 1, 13 + rand() * 7)
  }
  const map = texture(c)
  map.mapping = T.EquirectangularReflectionMapping
  return map
}

// Gloss varies in hand-sized patches as well as at the scale of the weave.
// Keep it in a separate linear texture so paint colour does not drive gloss.
function orangePeel() {
  const c = canvas(512),
    rand = random(736),
    data = c.createImageData(512, 512)
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const a = (x * Math.PI) / 256,
        b = (y * Math.PI) / 256
      const waves =
        21 * Math.sin(4 * a + Math.sin(7 * b)) +
        13 * Math.cos(8 * b - 2 * a) +
        9 * Math.sin(17 * a + 9 * b)
      const grain = (rand() - 0.5) * 58
      data.data.set([128 + grain, 173 + waves + grain, 0, 255], 4 * (512 * y + x))
    }
  c.putImageData(data, 0, 0)
  const t = new T.CanvasTexture(c.canvas)
  t.wrapS = t.wrapT = T.RepeatWrapping
  const normal = normalMapFromCanvas(c, 0.45, true)
  return { roughness: t, normal }
}

export function exteriorFinishes(cabin: Finishes): Finishes {
  const envMap = outdoors(),
    { roughness: variation, normal } = orangePeel()
  const fogged = <M extends T.Material>(src: M): M => {
    const copy = src.clone() as M
    if ('fog' in copy) (copy as M & { fog: boolean }).fog = true
    return copy
  }
  const painted = (fabric: boolean) => {
    const paint = fogged(cabin.yellow)
    paint.color.setHex(fabric ? 0xffb51a : 0xfeb318)
    paint.envMap = envMap
    paint.envMapIntensity = fabric ? 1.03 : 1.22
    paint.metalness = 0.035
    paint.roughness = fabric ? 0.68 : 0.55
    paint.roughnessMap = variation
    paint.clearcoat = fabric ? 0.35 : 0.58
    paint.clearcoatRoughness = fabric ? 0.57 : 0.39
    paint.clearcoatRoughnessMap = variation
    paint.normalMap = normal
    paint.normalScale = new T.Vector2(1, 1)
    return paint
  }
  return {
    ...cabin,
    // Separate exterior hardware from interior panel/controls so cockpit materials
    // skip wxIntegrate while struts, gear, tires, glazing and engine still fog in exterior views.
    metal: fogged(cabin.metal),
    rim: fogged(cabin.rim),
    seal: fogged(cabin.seal),
    rubber: fogged(cabin.rubber),
    red: fogged(cabin.red),
    glass: fogged(cabin.glass),
    linen: painted(true),
    yellow: painted(false),
  }
}
