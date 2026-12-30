import * as E from '../engineering'
import { resize } from './design'

/** Holes a saw has left behind keep the places they were drilled, measured from the new centre. */
function sawnHoles(a: E.Assembly, { id, part }: E.PartNode, end: number, slope: number, shift: number) {
  const holes: [number, number][] = []
  for (const c of part.cuts ?? []) {
    if (c.kind !== 'hole') continue
    const r = c.diameterM / 2
    // A tube's hole crosses both walls, so the blade has to clear it over the whole depth.
    const lean = Math.abs(slope) * (part.stock!.form === 'timber' ? r : part.stock!.yM / 2)
    if (c.xM - r >= end + lean) continue
    if (c.xM + r > end - lean) {
      if (a.connections.some((l) => [l.a, l.b].some((e) => e.node === id && e.port === c.port)))
        throw Error('The saw would run through ' + c.port + '. Cut clear of it')
      // Nothing goes through it, so it is only a mark on the stock and goes with the cut.
      continue
    }
    holes.push([Number(c.port.slice(5)), (c.xM - shift) * 1000])
  }
  return holes
}

/**
 * Saw a piece to `mm` along its centreline, the blade leaning `deg` in the plane of its depth: a
 * positive angle leaves the top longer. The −X end stays where it was, including on rotated stock.
 */
export function saw(a: E.Assembly, n: E.PartNode, mm: number, deg = 0) {
  const length = Number(n.part.params.lengthM)
  const kept = mm / 1000
  if (!Number.isFinite(kept) || kept <= 0 || kept > length || (kept === length && !deg)) throw Error('Choose a cut inside the stock')
  if (!Number.isFinite(deg) || Math.abs(deg) > E.MAX_MITRE_DEG) throw Error(`Saw angles go to ${E.MAX_MITRE_DEG}° either way`)
  const changes: Record<string, E.ParamValue> = { lengthM: kept }
  const { stock } = n.part
  if (!stock) {
    if (deg) throw Error('This stock is cut square')
  } else {
    const was = E.readCuts(n.part.params.cuts)
    const slope = Math.tan((deg * Math.PI) / 180), old = Math.tan((was.mitre[1] * Math.PI) / 180)
    const end = kept - length / 2
    if (kept + (Math.abs(slope - old) * stock.yM) / 2 > length + 1e-9) throw Error('The angled cut runs past the end of the stock')
    const shift = (kept - length) / 2
    const lean = (Math.abs(slope) * stock.yM) / 2
    const notches = (n.part.cuts ?? []).flatMap((c): E.Worked['notches'] => {
      if (c.kind !== 'notch' || c.fromM >= end + lean) return []
      if (slope && c.toM > end - lean) throw Error('The angled cut runs into a notch')
      const to = Math.min(c.toM, end)
      return [[((c.fromM + to) / 2 - shift) * 1000, (to - c.fromM) * 1000, c.depthM * 1000, c.face]]
    })
    changes.cuts = E.writeCuts({ mitre: [was.mitre[0], deg], notches, holes: sawnHoles(a, n, end, slope, shift) }) ?? ''
  }
  const shift = E.rotate(n.pose.quaternion, [(kept - length) / 2, 0, 0])
  return E.setPose(resize(a, n.id, changes), n.id, E.pose(E.add(n.pose.position, shift), n.pose.quaternion))
}
/** Cut a housing across a timber: its middle `x` from the centre, along the grain, all in mm. */
export function notch(a: E.Assembly, n: E.PartNode, x: number, length: number, depth: number, face: 'top' | 'bottom') {
  if (![x, length, depth].every(Number.isFinite) || length <= 0 || depth <= 0) throw Error('Give the notch a length and a depth')
  const work = E.readCuts(n.part.params.cuts)
  return resize(a, n.id, { cuts: E.writeCuts({ ...work, notches: [...work.notches, [x, length, depth, face]] })! })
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
