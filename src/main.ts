import './style.css'
import * as T from 'three'
import { Plane, step, kt, ft, rad } from './flight'
import { altitude, clamp, runway, strips } from './land'
import { aircraft } from './aircraft'
import { landscape } from './world'
import { collisions } from './collision'
import { Sound } from './audio'

const $ = (id: string) => document.getElementById(id)!
const canvas = $('view') as HTMLCanvasElement
const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' })
if (!context) {
  $('loading').textContent = 'WebGL 2 unavailable. Enable hardware acceleration or try another browser.'
  throw new Error('WebGL 2 unavailable')
}
const renderer = new T.WebGLRenderer({
  canvas,
  context,
  antialias: true,
  powerPreference: 'high-performance',
})
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(55, 1, 0.045, 17000)
const world = landscape(scene),
  aircraftModel = aircraft(scene),
  p = new Plane()
const collision = await collisions(world.obstacles)
const sound = new Sound(),
  keys = new Set<string>()
type Mode = 'home' | 'flight' | 'walk'
let mode: Mode = 'home',
  modal = '',
  cockpit = false,
  practice = false,
  from = 0,
  drag = false
let yaw = 0,
  tilt = 0,
  orbit = 0,
  zoom = 1
const eye = new T.Vector3(),
  temp = new T.Vector3()
const axis = (positive: string, negative: string) =>
  Number(keys.has(positive)) - Number(keys.has(negative))
let frozen = false
function resize() {
  frozen = false
  renderer.setPixelRatio(
    Math.min(1.5, devicePixelRatio, Math.sqrt(2750000 / (innerWidth * innerHeight))),
  )
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)
function visible(id: string, show: boolean) {
  $(id).hidden = !show
}
function setMode(next: Mode) {
  frozen = false
  mode = next
  modal = ''
  keys.clear()
  drag = false
  zoom = 1
  yaw = tilt = orbit = 0
  visible('overlay', false)
  visible('home', mode === 'home')
  visible('hud', mode !== 'home')
  visible('crosshair', mode === 'walk')
  visible('instruments', mode === 'flight')
  visible('bearing', mode === 'flight')
  $('tire').textContent = p.wheels + ' tires'
  if (next !== 'home') sound.start()
}
function home() {
  p.reset()
  cockpit = false
  practice = false
  from = 0
  setMode('home')
}
function launch(origin = 0, approach = false) {
  from = origin
  practice = approach
  p.reset(from, practice)
  cockpit = false
  setMode('flight')
}
function walk() {
  if (!p.ground || p.speed > 0.1) return
  p.throttle = 0
  cockpit = false
  setMode('walk')
  eye.set(p.x - 3.35 * Math.cos(p.heading), p.y + 0.25, p.z - 3.35 * Math.sin(p.heading))
  yaw = p.heading + Math.PI / 2
  tilt = -0.125
}
function startWalk() {
  home()
  walk()
}
function resume() {
  modal = ''
  visible('overlay', false)
  keys.clear()
}
function dialog(
  name: string,
  subtitle: string,
  title: string,
  detail: string,
  choices: [string, () => void][],
) {
  modal = name
  keys.clear()
  drag = false
  visible('overlay', true)
  $('eyebrow').textContent = subtitle
  $('heading').textContent = title
  $('detail').innerHTML = detail
  $('options').replaceChildren(
    ...choices.map(([caption, action], i) => {
      const el = document.createElement('button')
      el.className = i === 0 ? 'primary' : 'secondary'
      el.textContent = caption
      el.onclick = action
      return el
    }),
  )
}
let backToPause = false
function dismiss() {
  const paused = modal === 'help' && backToPause
  resume()
  if (paused) pause()
}
function help() {
  backToPause = modal === 'pause'
  dialog(
    'help',
    'Flight manual  /  N72AK',
    'Controls',
    [
      ['Throttle up / down', 'W / S'],
      ['Nose up / down', '↓ / ↑'],
      ['Bank or steer', 'A / D  or  ← / →'],
      ['Rudder', 'Q / E'],
      ['Brake + idle', 'Space'],
      ['Cockpit / chase', 'C'],
      ['Look around', 'Drag mouse'],
      ['Exit / board', 'F'],
      ['Change tires on foot', 'T'],
      ['Walk', 'W A S D'],
      ['Restart / pause', 'R / Esc'],
    ]
      .map(([a, b]) => '<p>' + a + '<b>' + b + '</b></p>')
      .join(''),
    [['Back', dismiss]],
  )
}
function pause() {
  if (modal || mode === 'home') return
  dialog(
    'pause',
    'N72AK  /  ' + p.wheels + ' tires',
    'Paused',
    'Land on the gravel and brake to a full stop. Walk up to the main gear to try a different set of tires.',
    [
      ['Resume', resume],
      ['Controls', help],
      ['Restart', () => launch(from, practice)],
      ['Main menu', home],
    ],
  )
}
function finish() {
  if (p.crash) {
    dialog(
      'result',
      'Flight ended',
      p.crash,
      'Try a shallow approach with level wings. Touch down below ' +
        (p.gear.sink * ft).toFixed(0) +
        ' ft/s vertical speed.',
      [
        ['Try again', () => launch(from, practice)],
        ['Practice landing', () => launch(from, true)],
        ['Main menu', home],
      ],
    )
  } else {
    const time = p.time.toFixed(1)
    const record = 'gg-time-' + from + '-' + practice
    let best = ''
    try {
      const value = Math.min(p.time, Number(localStorage.getItem(record)) || Infinity)
      localStorage.setItem(record, String(value))
      best = '<p>Best time <b>' + value.toFixed(1) + ' s</b></p>'
    } catch {
      /* Persistence may be disabled. */
    }
    dialog(
      'result',
      'Arrived  /  ' + p.target.name,
      'Welcome in',
      '<p>Flight time <b>' +
        time +
        ' s</b></p>' +
        best +
        '<p>Touchdown <b>' +
        (p.touchdown * ft).toFixed(1) +
        ' ft/s</b></p>',
      [
        ['Fly back', () => launch(1 - from)],
        ['Fly again', () => launch(from, practice)],
        ['Main menu', home],
      ],
    )
  }
}
$('start').onclick = () => launch()
$('practice').onclick = () => launch(0, true)
$('walk').onclick = startWalk
$('pause').onclick = pause
document.querySelectorAll<HTMLButtonElement>('.help').forEach((btn) => (btn.onclick = help))
$('fullscreen').onclick = () => {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen()
}
function mute() {
  sound.muted = !sound.muted
  $('sound')
    .querySelector('use')!
    .setAttribute('href', sound.muted ? '#muted' : '#volume')
  $('sound').setAttribute('aria-pressed', String(sound.muted))
}
$('sound').onclick = mute
const closeToPlane = () => Math.hypot(eye.x - p.x, eye.z - p.z) < 4.5
const byWheel = () =>
  [-1, 1].some(
    (s) =>
      Math.hypot(
        eye.x - p.x - s * 1.07 * Math.cos(p.heading) - 0.56 * Math.sin(p.heading),
        eye.z - p.z - s * 1.07 * Math.sin(p.heading) + 0.56 * Math.cos(p.heading),
      ) < 2.65,
  )
addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const k = e.code
  if (k === 'Space' || k.startsWith('Arrow')) e.preventDefault()
  if (e.repeat) return
  if (k === 'KeyM') return mute()
  if (modal) {
    if (k === 'Escape') return modal === 'result' ? home() : dismiss()
    if (k === 'KeyR' && mode !== 'home') return launch(from, practice)
    if (k === 'KeyH' && modal === 'help') dismiss()
    return
  }
  if (k === 'KeyH') return help()
  if (mode === 'home') {
    if (k === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) launch()
    return
  }
  if (k === 'Escape') return pause()
  if (k === 'KeyR') return launch(from, practice)
  if (k === 'KeyC' && mode === 'flight') {
    cockpit = !cockpit
    orbit = tilt = 0
    zoom = 1
  }
  if (k === 'KeyF') {
    if (mode === 'flight') walk()
    else if (closeToPlane()) setMode('flight')
  }
  if (k === 'KeyT' && mode === 'walk' && byWheel()) p.swap()
  keys.add(k)
})
addEventListener('keyup', (e) => keys.delete(e.code))
addEventListener('blur', () => {
  keys.clear()
  pause()
})
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  drag = true
}
canvas.onpointerup = canvas.onpointercancel = () => {
  drag = false
  if (cockpit) orbit = tilt = 0
}
canvas.onpointermove = (e) => {
  if (!drag || modal) return
  if (mode === 'walk') yaw += e.movementX * 0.005
  else orbit += e.movementX * 0.006
  tilt = clamp(tilt - e.movementY * 0.004, -1.34, 1.15)
}
canvas.onwheel = (e) => {
  zoom = clamp(zoom + e.deltaY * 0.001, 0.72, 2.3)
}
function walkStep() {
  yaw += axis('ArrowRight', 'ArrowLeft') * step * 1.9
  tilt = clamp(tilt + axis('ArrowUp', 'ArrowDown') * step * 1.4, -1.35, 1.25)
  const f = axis('KeyW', 'KeyS'),
    s = axis('KeyD', 'KeyA')
  temp.copy(eye)
  const amount = (keys.has('ShiftLeft') ? 6 : 3.3) * step
  temp.x += amount * (Math.sin(yaw) * f + Math.cos(yaw) * s)
  temp.z += amount * (-Math.cos(yaw) * f + Math.sin(yaw) * s)
  const land = altitude(temp.x, temp.z)
  temp.y = land + 1.68
  if (
    land > 0.1 &&
    Math.hypot(temp.x - p.x, temp.z - p.z) > 0.97 &&
    Math.hypot(temp.x - p.x, temp.z - p.z) < 100 &&
    !collision.blocked(temp)
  )
    eye.copy(temp)
}
function tick() {
  if (mode === 'walk') return walkStep()
  p.tick({
    power: axis('KeyW', 'KeyS'),
    pitch: axis('ArrowDown', 'ArrowUp'),
    roll: clamp(axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft'), -1, 1),
    rudder: axis('KeyE', 'KeyQ'),
    brake: keys.has('Space'),
  })
  aircraftModel.pose(p, 0, true, cockpit)
  if (!p.crash && collision.hits(aircraftModel.root.position, aircraftModel.root.quaternion))
    p.crash = 'Obstacle strike'
  if (p.crash || p.completed) finish()
}
function updateCamera() {
  const root = aircraftModel.root
  camera.clearViewOffset()
  if (mode === 'home') {
    camera.fov = 36
    const portrait = camera.aspect < 1
    const distance = portrait ? 20 / camera.aspect : Math.max(13.75, 23.5 / camera.aspect)
    camera.position
      .copy(root.position)
      .addScaledVector(temp.set(-0.862, 0.128, -0.52).normalize(), distance)
    camera.lookAt(p.x, p.y + 0.66, p.z + 0.14)
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      -innerWidth * (portrait ? 0.05 : 0.127),
      innerHeight * (portrait ? -0.005 : -0.047),
      innerWidth,
      innerHeight,
    )
  } else if (mode === 'walk') {
    camera.fov = 72
    camera.position.copy(eye)
    camera.rotation.set(tilt, -yaw, 0, 'YXZ')
  } else if (cockpit) {
    camera.fov = 76
    camera.position.set(0, 0.795, -0.088).applyQuaternion(root.quaternion).add(root.position)
    camera.quaternion.copy(root.quaternion)
    camera.rotateY(-orbit)
    camera.rotateX(tilt - 0.18)
  } else {
    camera.fov = 56
    const a = p.heading + orbit,
      d = 15.2 * zoom,
      b = clamp(0.245 - tilt - p.pitch * 0.5, -0.95, 1.37)
    camera.position.set(
      p.x - d * Math.sin(a) * Math.cos(b),
      p.y + d * Math.sin(b),
      p.z + d * Math.cos(a) * Math.cos(b),
    )
    camera.position.y = Math.max(camera.position.y, altitude(camera.position.x, camera.position.z) + 1)
    camera.lookAt(p.x + 2 * Math.sin(p.heading), p.y + 0.78, p.z - 2 * Math.cos(p.heading))
  }
  camera.updateProjectionMatrix()
}
function html(id: string, content: string) {
  const el = $(id)
  if (el.dataset.last !== content) {
    el.innerHTML = content
    el.dataset.last = content
  }
}
function hud() {
  if (mode === 'home') return
  $('hud').classList.toggle('pilot', cockpit)
  html(
    'route',
    '<small>' +
      (mode === 'walk'
        ? 'On foot'
        : practice
          ? 'Landing practice'
          : strips[from].name + ' → ' + p.target.name) +
      '</small>N72AK &nbsp; / &nbsp; ' +
      p.wheels,
  )
  if (mode === 'walk') {
    html(
      'tip',
      '<b>WASD</b> Walk · Drag to look' +
        (byWheel() ? ' · <b>T</b> Swap tires' : '') +
        (closeToPlane() ? ' · <b>F</b> Board' : ' · Return to the plane'),
    )
    return
  }
  const a = Math.atan2(p.target.x - p.x, p.z - p.target.z) - p.heading
  html(
    'bearing',
    '<b style="transform:rotate(' +
      Math.round(a / rad) +
      'deg)">↑</b> &nbsp;' +
      p.target.name +
      ' · ' +
      Math.round(p.distance) +
      ' m',
  )
  const gauge = (label: string, n: number, unit: string) =>
    '<div><small>' + label + '</small>' + Math.round(n) + ' <span>' + unit + '</span></div>'
  html(
    'instruments',
    gauge('Airspeed', p.speed * kt, 'kt') +
      gauge('Height', Math.max(0, p.agl) * ft, 'ft') +
      gauge('Vertical', p.vy * ft, 'ft/s') +
      gauge('Power', p.throttle * 100, '%') +
      gauge('Heading', (360 + ((p.heading / rad) % 360)) % 360, '°'),
  )
  let tip = ''
  if (p.ground) {
    if (runway(p.x, p.z) === p.target) tip = '<b>Space</b> Hold brakes to stop on the strip'
    else if (p.distance < 320) tip = '<b>W</b> Taxi onto the gravel · <b>A / D</b> Steer'
    else if (p.speed < 0.1) tip = '<b>W</b> Hold to throttle up · <b>F</b> Exit plane'
    else tip = p.speed < 19 ? '<b>W</b> Full power · <b>A / D</b> Steer' : '<b>↓</b> Pull up to take off'
  } else if (p.speed < 18) tip = '<b>Low airspeed</b> · Add power and lower the nose'
  else if (p.distance < 850)
    tip = '<b>S</b> Reduce power · Aim for 45–50 kt · Tap <b>↓</b> to soften touchdown'
  else if (p.time < 20) tip = '<b>↓ / ↑</b> Nose up / down · <b>A / D</b> Bank · <b>C</b> Cockpit'
  html('tip', tip)
}
let last = performance.now(),
  lag = 0,
  hudTimer = 0
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  const freeze = !!modal || mode === 'home'
  if (freeze && frozen) {
    requestAnimationFrame(frame)
    return
  }
  frozen = freeze
  if (!modal && mode !== 'home') {
    lag += dt
    while (lag >= step && !modal) {
      tick()
      lag -= step
    }
  } else lag = 0
  aircraftModel.pose(p, modal ? 0 : dt, mode === 'flight', cockpit)
  updateCamera()
  if (freeze || now > hudTimer) {
    hud()
    sound.update(p.throttle, p.speed, !modal && mode === 'flight')
    hudTimer = now + 75
  }
  world.update(camera, aircraftModel.root.position)
  renderer.render(scene, camera)
  requestAnimationFrame(frame)
}
home()
visible('loading', false)
requestAnimationFrame(frame)
