// 3D world-space VR menu/dialog slate, on-foot hint strip, and blackout/comfort fade.
// Mirrors the live HTML menus (#home, #overlay) directly into stereo 3D because
// Meta Quest Browser does not display HTML DOM elements inside immersive-vr sessions.
import * as T from 'three'
import type { VRPointerRay } from './input'

export type VRMenuItem = {
  readonly label: string
  readonly selected: boolean
  readonly click: () => void
}

export type VRMenuSnapshot = {
  readonly open: boolean
  readonly eyebrow: string
  readonly title: string
  readonly detailLines: readonly string[]
  readonly items: readonly VRMenuItem[]
}

type HitRect = {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly index: number
  readonly click: () => void
}

const SLATE_W = 1024
const SLATE_H = 768
const WORLD_W = 1.32
const WORLD_H = WORLD_W * (SLATE_H / SLATE_W)

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const result: string[] = []
  for (const raw of text.split('\n')) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const words = trimmed.split(/\s+/)
    let line = ''
    for (const word of words) {
      const test = line ? `${line} ${word}` : word
      if (ctx.measureText(test).width > maxWidth && line) {
        result.push(line)
        line = word
      } else {
        line = test
      }
    }
    if (line) result.push(line)
  }
  return result
}

const CLOSED_MENU: VRMenuSnapshot = {
  open: false,
  eyebrow: '',
  title: '',
  detailLines: [],
  items: [],
}

/** Read the currently visible DOM menu (#home or #overlay) into a structured VR snapshot. */
export function readDomMenu(doc: Document, mode: 'home' | 'flight' | 'walk', modal: string): VRMenuSnapshot {
  const open = Boolean(modal || mode === 'home')
  if (!open) return CLOSED_MENU

  if (modal) {
    const eyebrow = doc.getElementById('eyebrow')?.textContent?.trim() ?? ''
    const title = doc.getElementById('heading')?.textContent?.trim() ?? ''
    const detailEl = doc.getElementById('detail')
    const detailLines: string[] = []
    if (detailEl) {
      const paragraphs = detailEl.querySelectorAll('p')
      if (paragraphs.length > 0) {
        paragraphs.forEach((p) => {
          const spans = Array.from(p.children)
            .map((c) => c.textContent?.trim() ?? '')
            .filter(Boolean)
          if (spans.length > 1) detailLines.push(spans.join('   ·   '))
          else if (p.textContent?.trim()) detailLines.push(p.textContent.trim())
        })
      } else if (detailEl.textContent?.trim()) {
        detailLines.push(detailEl.textContent.trim())
      }
    }
    const buttons = Array.from(doc.querySelectorAll<HTMLButtonElement>('#options button:not([hidden])'))
    const items: VRMenuItem[] = buttons.map((el) => ({
      label: el.textContent?.trim() ?? '',
      selected: el.classList.contains('pad-selected'),
      click: () => el.click(),
    }))
    return { open: true, eyebrow, title, detailLines, items }
  }

  const eyebrow = 'Spruce Creek Air Service  ·  Alaska 1997'
  const title = 'Avgas and Grass'
  const when = doc.getElementById('when')?.textContent?.trim() ?? ''
  const tire = doc.getElementById('tire')?.textContent?.trim() ?? ''
  const detailLines = [
    [when, tire ? `N72AK  /  ${tire}` : 'N72AK'].filter(Boolean).join('   ·   '),
    'Point with controller & pull trigger, or use stick + A. Hold right stick click to recenter.',
  ]
  const buttons = Array.from(doc.querySelectorAll<HTMLButtonElement>('#home .actions button:not([hidden])')).filter(
    (el) => el.id !== 'vr-enter',
  )
  const items: VRMenuItem[] = buttons.map((el) => ({
    label: el.textContent?.trim() ?? '',
    selected: el.classList.contains('pad-selected'),
    click: () => el.click(),
  }))
  return { open: true, eyebrow, title, detailLines, items }
}

export function createVRUI(
  scene: T.Scene,
  xrCamera: T.PerspectiveCamera,
  actions: { recenter: () => void; exitVR: () => void },
) {
  // ── 1. World-space 3D Menu Slate ──
  const canvas = document.createElement('canvas')
  canvas.width = SLATE_W
  canvas.height = SLATE_H
  const ctx = canvas.getContext('2d')!
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4

  const slateGeo = new T.PlaneGeometry(WORLD_W, WORLD_H)
  const slateMat = new T.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const slate = new T.Mesh(slateGeo, slateMat)
  slate.name = 'vr-menu-slate'
  slate.renderOrder = 990
  slate.visible = false
  scene.add(slate)

  // ── 2. On-foot Action Hint Strip ──
  const hintCanvas = document.createElement('canvas')
  hintCanvas.width = 512
  hintCanvas.height = 64
  const hintCtx = hintCanvas.getContext('2d')!
  const hintTexture = new T.CanvasTexture(hintCanvas)
  hintTexture.colorSpace = T.SRGBColorSpace
  const hintGeo = new T.PlaneGeometry(0.46, 0.058)
  const hintMat = new T.MeshBasicMaterial({
    map: hintTexture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const hintMesh = new T.Mesh(hintGeo, hintMat)
  hintMesh.name = 'vr-hint-strip'
  hintMesh.renderOrder = 992
  hintMesh.visible = false
  xrCamera.add(hintMesh)
  hintMesh.position.set(0, -0.22, -1.25)

  // ── 3. Blackout & Snap-Turn Comfort Fade Sphere ──
  const fadeGeo = new T.SphereGeometry(0.24, 14, 10)
  const fadeMat = new T.MeshBasicMaterial({
    color: 0x000000,
    side: T.BackSide,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const fadeMesh = new T.Mesh(fadeGeo, fadeMat)
  fadeMesh.name = 'vr-fade-sphere'
  fadeMesh.renderOrder = 999
  fadeMesh.visible = false
  xrCamera.add(fadeMesh)

  const raycaster = new T.Raycaster()
  const forward = new T.Vector3()
  const up = new T.Vector3(0, 1, 0)

  let wasOpen = false
  let lastKey = ''
  let lastHint = ''
  let hoveredIndex = -1
  let hoverDistance = Infinity
  let scrollY = 0
  let maxScrollY = 0
  let hitRects: HitRect[] = []
  let snapBlink = 0

  function anchorSlate(worldCamera: T.PerspectiveCamera) {
    worldCamera.getWorldDirection(forward)
    // Keep the menu level with the horizon even if the player was looking down at the panel.
    forward.y = T.MathUtils.clamp(forward.y, -0.25, 0.25)
    if (forward.lengthSq() < 1e-4) forward.set(0, 0, -1)
    forward.normalize()
    slate.position.copy(worldCamera.position).addScaledVector(forward, 1.55)
    slate.lookAt(worldCamera.position.x, slate.position.y, worldCamera.position.z)
    slate.up.copy(up)
    slate.updateMatrixWorld(true)
  }

  function redrawSlate(snap: VRMenuSnapshot) {
    hitRects = []
    ctx.clearRect(0, 0, SLATE_W, SLATE_H)

    // Warm dark Spruce Creek 1997 slate background + brass border
    ctx.fillStyle = 'rgba(13, 25, 26, 0.94)'
    ctx.fillRect(0, 0, SLATE_W, SLATE_H)
    ctx.strokeStyle = 'rgba(217, 187, 131, 0.55)'
    ctx.lineWidth = 4
    ctx.strokeRect(10, 10, SLATE_W - 20, SLATE_H - 20)

    const padX = 52
    let y = 58
    if (snap.eyebrow) {
      ctx.fillStyle = '#d9bb83'
      ctx.font = '600 20px "IBM Plex Mono", monospace'
      ctx.fillText(snap.eyebrow.toUpperCase(), padX, y)
      y += 42
    }
    if (snap.title) {
      ctx.fillStyle = '#f3ebd8'
      ctx.font = '500 44px "IBM Plex Serif", Georgia, serif'
      ctx.fillText(snap.title, padX, y)
      y += 22
    }

    ctx.strokeStyle = 'rgba(237, 228, 203, 0.25)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(padX, y)
    ctx.lineTo(SLATE_W - padX, y)
    ctx.stroke()
    y += 28

    // Scrollable body region (above footer bar)
    const footerTop = SLATE_H - 86
    const bodyTop = y
    const bodyH = footerTop - bodyTop - 12

    ctx.save()
    ctx.beginPath()
    ctx.rect(padX - 6, bodyTop, SLATE_W - padX * 2 + 12, bodyH)
    ctx.clip()

    let cursor = bodyTop - scrollY
    if (snap.detailLines.length > 0) {
      ctx.fillStyle = 'rgba(237, 228, 203, 0.82)'
      ctx.font = '400 22px "IBM Plex Sans", sans-serif'
      for (const raw of snap.detailLines) {
        const lines = wrapLines(ctx, raw, SLATE_W - padX * 2)
        for (const line of lines) {
          if (cursor + 28 >= bodyTop && cursor <= footerTop) {
            ctx.fillText(line, padX, cursor + 22)
          }
          cursor += 30
        }
        cursor += 6
      }
      cursor += 10
    }

    // Menu buttons
    const btnH = 54
    const btnGap = 10
    const btnW = SLATE_W - padX * 2
    for (let i = 0; i < snap.items.length; i++) {
      const item = snap.items[i]
      const by = cursor
      const active = i === hoveredIndex || (hoveredIndex < 0 && item.selected)
      if (by + btnH >= bodyTop && by <= footerTop) {
        ctx.fillStyle = active ? 'rgba(217, 187, 131, 0.24)' : 'rgba(243, 235, 216, 0.06)'
        ctx.fillRect(padX, by, btnW, btnH)
        ctx.strokeStyle = active ? '#e6c88a' : 'rgba(237, 228, 203, 0.22)'
        ctx.lineWidth = active ? 2.5 : 1.2
        ctx.strokeRect(padX, by, btnW, btnH)

        ctx.fillStyle = active ? '#ffe5ad' : '#f3ebd8'
        ctx.font = `${active ? 600 : 500} 25px "IBM Plex Sans", sans-serif`
        ctx.fillText(item.label, padX + 20, by + 35)

        if (active) {
          ctx.fillStyle = '#e6c88a'
          ctx.font = '600 24px "IBM Plex Mono", monospace'
          ctx.fillText('→', padX + btnW - 42, by + 35)
        }

        const clippedTop = Math.max(by, bodyTop)
        const clippedBottom = Math.min(by + btnH, footerTop)
        if (clippedBottom > clippedTop) {
          hitRects.push({
            x: padX,
            y: clippedTop,
            w: btnW,
            h: clippedBottom - clippedTop,
            index: i,
            click: item.click,
          })
        }
      }
      cursor += btnH + btnGap
    }
    ctx.restore()

    const totalContent = cursor + scrollY - bodyTop
    maxScrollY = Math.max(0, totalContent - bodyH)
    if (scrollY > maxScrollY) scrollY = maxScrollY

    // Scroll indicator when content overflows
    if (maxScrollY > 4) {
      const barX = SLATE_W - 28
      const ratio = bodyH / Math.max(bodyH, totalContent)
      const thumbH = Math.max(36, bodyH * ratio)
      const thumbY = bodyTop + (scrollY / maxScrollY) * (bodyH - thumbH)
      ctx.fillStyle = 'rgba(237, 228, 203, 0.14)'
      ctx.fillRect(barX, bodyTop, 6, bodyH)
      ctx.fillStyle = '#d9bb83'
      ctx.fillRect(barX, thumbY, 6, thumbH)
    }

    // VR quick-action footer bar (Recenter + Exit VR)
    ctx.strokeStyle = 'rgba(237, 228, 203, 0.22)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(padX, footerTop)
    ctx.lineTo(SLATE_W - padX, footerTop)
    ctx.stroke()

    const footerActions: [string, () => void][] = [
      ['Recenter view', actions.recenter],
      ['Exit VR', actions.exitVR],
    ]
    const fBtnW = 220
    const fBtnH = 44
    const fY = footerTop + 18
    for (let j = 0; j < footerActions.length; j++) {
      const [label, fn] = footerActions[j]
      const fx = padX + j * (fBtnW + 18)
      const idx = snap.items.length + j
      const active = idx === hoveredIndex
      ctx.fillStyle = active ? 'rgba(217, 187, 131, 0.26)' : 'rgba(243, 235, 216, 0.07)'
      ctx.fillRect(fx, fY, fBtnW, fBtnH)
      ctx.strokeStyle = active ? '#e6c88a' : 'rgba(237, 228, 203, 0.28)'
      ctx.lineWidth = active ? 2 : 1.2
      ctx.strokeRect(fx, fY, fBtnW, fBtnH)
      ctx.fillStyle = active ? '#ffe5ad' : '#d9bb83'
      ctx.font = '500 20px "IBM Plex Mono", monospace'
      ctx.fillText(label, fx + 18, fY + 29)
      hitRects.push({ x: fx, y: fY, w: fBtnW, h: fBtnH, index: idx, click: fn })
    }

    texture.needsUpdate = true
  }

  function updateHint(text: string, layer: number) {
    hintMesh.layers.set(layer)
    if (!text) {
      hintMesh.visible = false
      lastHint = ''
      return
    }
    hintMesh.visible = true
    if (text === lastHint) return
    lastHint = text
    hintCtx.clearRect(0, 0, 512, 64)
    hintCtx.fillStyle = 'rgba(13, 25, 26, 0.82)'
    hintCtx.fillRect(8, 8, 496, 48)
    hintCtx.strokeStyle = 'rgba(217, 187, 131, 0.5)'
    hintCtx.lineWidth = 2
    hintCtx.strokeRect(8, 8, 496, 48)
    hintCtx.fillStyle = '#f8f2e2'
    hintCtx.font = '500 22px "IBM Plex Mono", monospace'
    hintCtx.textAlign = 'center'
    hintCtx.textBaseline = 'middle'
    hintCtx.fillText(text, 256, 33, 476)
    hintTexture.needsUpdate = true
  }

  function triggerSnapBlink() {
    snapBlink = 1
  }

  function hide() {
    slate.visible = false
    hintMesh.visible = false
    fadeMesh.visible = false
    wasOpen = false
    hoveredIndex = -1
    hoverDistance = Infinity
    scrollY = 0
    maxScrollY = 0
    hitRects = []
    lastKey = ''
    lastHint = ''
    snapBlink = 0
  }

  function update(opts: {
    presenting: boolean
    snapshot: VRMenuSnapshot
    worldCamera: T.PerspectiveCamera
    ray: VRPointerRay
    triggerPressed: boolean
    scrollDelta: number
    hintText: string
    blackout: number
    vignetteEnabled: boolean
    layer: number
    dt: number
  }) {
    if (!opts.presenting) {
      hide()
      return { hovered: false, distance: Infinity }
    }

    // Comfort fade sphere (crash blackout + brief snap-turn blink)
    if (snapBlink > 0) snapBlink = Math.max(0, snapBlink - opts.dt * 9)
    const blinkOpacity = opts.vignetteEnabled ? snapBlink * 0.42 : 0
    const fadeOpacity = Math.max(opts.blackout, blinkOpacity)
    fadeMesh.layers.set(opts.layer)
    fadeMesh.visible = fadeOpacity > 0.01
    if (fadeMesh.visible) fadeMat.opacity = T.MathUtils.clamp(fadeOpacity, 0, 1)

    // On-foot world-space hint strip (hidden while a menu is open)
    updateHint(opts.snapshot.open ? '' : opts.hintText, opts.layer)

    // Menu slate: keep raycaster layer synchronized with slate layer so
    // cockpit/hands passes on cabinLayer remain clickable.
    slate.layers.set(opts.layer)
    raycaster.layers.set(opts.layer)
    if (!opts.snapshot.open) {
      slate.visible = false
      wasOpen = false
      hoveredIndex = -1
      hoverDistance = Infinity
      scrollY = 0
      hitRects = []
      lastKey = ''
      return { hovered: false, distance: Infinity }
    }

    slate.visible = true
    if (!wasOpen) {
      anchorSlate(opts.worldCamera)
      scrollY = 0
      wasOpen = true
    }

    if (opts.scrollDelta !== 0 && maxScrollY > 0) {
      scrollY = T.MathUtils.clamp(scrollY + opts.scrollDelta * opts.dt * 420, 0, maxScrollY)
    }

    // Ensure hitRects are populated before raycasting when content or scroll changed.
    const contentKey =
      opts.snapshot.eyebrow +
      '|' +
      opts.snapshot.title +
      '|' +
      opts.snapshot.detailLines.join('\n') +
      '|' +
      opts.snapshot.items.map((it) => `${it.label}:${it.selected ? 1 : 0}`).join(',') +
      '|' +
      Math.round(scrollY)

    if (!lastKey.startsWith(contentKey + '|')) {
      redrawSlate(opts.snapshot)
      lastKey = `${contentKey}|${hoveredIndex}`
    }

    // Intersect controller ray with slate plane
    let nextHover = -1
    let clickedRect: HitRect | undefined
    hoverDistance = Infinity
    if (opts.ray.active) {
      raycaster.set(opts.ray.origin, opts.ray.direction)
      const hits = raycaster.intersectObject(slate, false)
      if (hits.length > 0 && hits[0].uv) {
        hoverDistance = hits[0].distance
        const px = hits[0].uv.x * SLATE_W
        const py = (1 - hits[0].uv.y) * SLATE_H
        for (const r of hitRects) {
          if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
            nextHover = r.index
            clickedRect = r
            break
          }
        }
      }
    }
    hoveredIndex = nextHover

    const key = `${contentKey}|${hoveredIndex}`
    if (key !== lastKey) {
      redrawSlate(opts.snapshot)
      lastKey = key
    }

    if (opts.triggerPressed && clickedRect) {
      clickedRect.click()
    }

    return { hovered: hoverDistance < Infinity, distance: hoverDistance }
  }

  function dispose() {
    slate.removeFromParent()
    hintMesh.removeFromParent()
    fadeMesh.removeFromParent()
    slateGeo.dispose()
    slateMat.dispose()
    texture.dispose()
    hintGeo.dispose()
    hintMat.dispose()
    hintTexture.dispose()
    fadeGeo.dispose()
    fadeMat.dispose()
  }

  function hitTest(ray: VRPointerRay, layer: number): boolean {
    if (!slate.visible || !ray.active) return false
    slate.layers.set(layer)
    raycaster.layers.set(layer)
    raycaster.set(ray.origin, ray.direction)
    return raycaster.intersectObject(slate, false).length > 0
  }

  return { overlay: slate, update, hitTest, hide, triggerSnapBlink, dispose }
}
