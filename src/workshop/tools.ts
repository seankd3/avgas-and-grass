import * as E from '../engineering'
import { resize } from './design'

// Keep the datum end in place, including on rotated stock.
export function saw(a: E.Assembly, n: E.PartNode, mm: number) {
  const length = Number(n.part.params.lengthM)
  const kept = mm / 1000
  if (!Number.isFinite(kept) || kept <= 0 || kept >= length) throw Error('Choose a cut inside the stock')
  const shift = E.rotate(n.pose.quaternion, [(kept - length) / 2, 0, 0])
  return E.setPose(
    resize(a, n.id, { lengthM: kept }),
    n.id,
    E.pose(E.add(n.pose.position, shift), n.pose.quaternion),
  )
}
export function drill(a: E.Assembly, n: E.PartNode, x: number, z: number, d: number) {
  const pattern = E.drillPattern(String(n.part.params.bores))
  pattern.push([x, z, d])
  return resize(a, n.id, { bores: JSON.stringify(pattern) })
}

export function drillPlan(
  host: HTMLElement,
  part: E.PartSpec,
  x: HTMLInputElement,
  z: HTMLInputElement,
  d: HTMLInputElement,
) {
  const w = Number(part.params.widthM) * 1000,
    h = Number(part.params.heightM) * 1000
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const stroke = Math.max(w, h) / 580
  svg.setAttribute('viewBox', [-w / 2, -h / 2, w, h].join(' '))
  svg.setAttribute('aria-label', 'Drill layout in millimetres')
  function mark(tag: string, attrs: Record<string, string | number>) {
    const node = document.createElementNS(svg.namespaceURI, tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
    svg.append(node)
    return node
  }
  mark('rect', {
    x: -w / 2,
    y: -h / 2,
    width: w,
    height: h,
    fill: '#465553',
    stroke: '#c4d9cb',
    'stroke-width': stroke * 2,
  })
  for (const hole of part.ports)
    if (hole.kind === 'bolt-hole')
      mark('circle', {
        cx: hole.position[0] * 1000,
        cy: hole.position[2] * 1000,
        r: hole.boltDiameterMm! / 2,
        fill: '#121b1b',
        stroke: '#c4d9cb',
        'stroke-width': stroke,
      })
  const point = mark('circle', { stroke: '#f3cb8a', 'stroke-width': stroke * 2, fill: '#d2ad6940' })
  const cross = mark('path', { stroke: '#f3cb8a', 'stroke-width': stroke, 'stroke-dasharray': stroke * 5 })
  function update() {
    const a = Number(x.value),
      b = Number(z.value)
    point.setAttribute('cx', String(a))
    point.setAttribute('cy', String(b))
    point.setAttribute('r', String(Math.max(0, Number(d.value) / 2)))
    cross.setAttribute('d', `M ${-w / 2} ${b} h ${w} M ${a} ${-h / 2} v ${h}`)
  }
  svg.onpointerdown = (e) => {
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
    if (Math.abs(at.x) > w / 2 || Math.abs(at.y) > h / 2) return
    x.value = String(Math.round(at.x))
    z.value = String(Math.round(at.y))
    update()
  }
  x.oninput = z.oninput = d.oninput = update
  update()
  host.hidden = false
  host.replaceChildren(svg)
}
