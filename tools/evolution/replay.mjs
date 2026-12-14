// A Vite plugin that turns any commit of the game into a frame-by-frame replay of a track.
// The renderer builds each commit with it and drives the page through window.__ggReplay.

// Dev UI and the 2D HUD never appear in the video.
const hidden = ['#hud', '#radio', '#landed', '#ask', '#tools', '#loading', '#home', '#overlay', '#crosshair', '#aim']
const fields = ['x', 'y', 'z', 'heading', 'pitch', 'bank', 'speed', 'vy', 'throttle', 'trim', 'ground']

// Runs in the page before the game. Time stands still until the renderer steps a frame.
function shim({ css, fields, seed }) {
  const R = (window.__ggReplay = { now: 0, queue: [], id: 0, state: null, errors: [], planes: new WeakSet() })
  const epoch = Date.UTC(2026, 11, 14, 3, 0, 0)
  performance.now = () => R.now
  Date.now = () => epoch + R.now
  window.requestAnimationFrame = (cb) => (R.queue.push([++R.id, cb]), R.id)
  window.cancelAnimationFrame = (id) => (R.queue = R.queue.filter((e) => e[0] !== id))
  // Seeded randomness, so every render of a version looks the same.
  let s = seed >>> 0
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // Without a GPU timer the game's adaptive resolution stays at native size.
  const extension = WebGL2RenderingContext.prototype.getExtension
  WebGL2RenderingContext.prototype.getExtension = function (name) {
    return /disjoint_timer_query/i.test(name) ? null : extension.call(this, name)
  }
  const note = (e) => R.errors.push(String(e?.stack ?? e?.message ?? e).slice(0, 500))
  addEventListener('error', (e) => note(e.error ?? e.message))
  addEventListener('unhandledrejection', (e) => note(e.reason))
  // The game has loaded once its frame loop asks for a frame.
  R.ready = () => R.queue.length > 0
  // Advances time by `ms`, sets the replayed state and runs one frame of the game.
  R.step = (state, ms) => {
    R.state = state
    R.now += ms
    const queue = R.queue
    R.queue = []
    for (const [, cb] of queue) {
      try {
        cb(R.now)
      } catch (e) {
        note(e)
      }
    }
    const overlay = document.getElementById('overlay')
    return { alive: R.queue.length > 0, dialog: !!overlay && !overlay.hidden, errors: R.errors.length }
  }
  // Replaces the flight model: the airplane goes wherever the track says, and never crashes or
  // finishes a flight, which would open a dialog and stop the game.
  R.install = (Plane) => {
    if (typeof Plane !== 'function' || !Plane.prototype) return
    Object.defineProperty(Plane.prototype, 'completed', { get: () => false, configurable: true })
    Plane.prototype.tick = function () {
      if (!R.planes.has(this)) {
        R.planes.add(this)
        Object.defineProperty(this, 'crash', { get: () => '', set() {}, configurable: true })
      }
      const state = R.state
      if (!state) return
      for (const k of fields) if (k in state && k in this) this[k] = state[k]
    }
  }
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
}

// Sets the view from the track at the top of the camera update. Each assignment is guarded, so
// a version without one of these variables (or with a constant) keeps its own.
const viewHook = `{const v=globalThis.__ggReplay?.state;if(v){${['cockpit', 'orbit', 'tilt', 'lens', 'binoculars']
  .map((k) => `if(v.${k}!==undefined)try{${k}=v.${k}}catch{}`)
  .join('')}}}`

export function replay({ seed = 1 } = {}) {
  const css = hidden.join(',') + '{display:none!important}*{cursor:none!important}'
  const patched = { plane: false, camera: false }
  return {
    name: 'gg-evolution-replay',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        {
          tag: 'script',
          children: `(${shim})(${JSON.stringify({ css, fields, seed })})`,
          injectTo: 'head-prepend',
        },
      ],
    },
    transform(code, id) {
      if (!/\/src\/.*\.[jt]s$/.test(id.split('?')[0])) return
      let out = code
      if (/\bexport\s+class\s+Plane\b/.test(code)) {
        out += '\n;globalThis.__ggReplay?.install(Plane);\n'
        patched.plane = true
      }
      const camera = out.replace(/(\bfunction\s+updateCamera\s*\([^)]*\)\s*(?::\s*\w+\s*)?\{)/, `$1${viewHook}`)
      if (camera !== out) {
        out = camera
        patched.camera = true
      }
      return out === code ? undefined : { code: out, map: null }
    },
    buildEnd() {
      // A version this cannot steer would just show a parked airplane; fail its build instead.
      if (!patched.plane) this.error('No `export class Plane` found to replace with the replay.')
      if (!patched.camera) this.warn('No `updateCamera` found; the view will not follow the track.')
    },
  }
}
