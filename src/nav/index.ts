import type * as T from 'three'
import type { Plane } from '../flight'
import { clamp, smooth, strips } from '../land'
import { group } from '../shapes'
import { gps } from './gps'
import { kneeboard } from './kneeboard'

export function createNavigation(aircraft: T.Group) {
  const root = group(aircraft)
  const pilot = group(root)
  const board = kneeboard(pilot)
  const draw = gps(root)
  // The GPS unit is everything on the root except the pilot's kneeboard; it can be unclipped and stowed.
  const unit = root.children.filter((c) => c !== pilot)
  let stowed = false
  function toggleGps() {
    stowed = !stowed
    for (const part of unit) part.visible = !stowed
  }
  root.traverse(o => { o.castShadow = false })
  let raised = false, lift = 0, plotted = true, scope = false, drawn = false
  let waypoint = 0, origin = -1, job = -1, refresh = 0, held = 0

  function setWaypoint(index: number) {
    if (!strips[index]) return
    waypoint = index
    refresh = 0
  }
  /** The waypoint in use. A staked strip can be taken up under it (a career reset): then it is home. */
  function current() {
    if (!strips[waypoint]) setWaypoint(0)
    return waypoint
  }
  function nextWaypoint() {
    setWaypoint((current() + 1) % strips.length)
  }
  function toggleBoard() {
    raised = !raised
    return raised
  }
  function page() {
    scope = !scope
    refresh = 0
  }
  function plotCourse() {
    plotted = !plotted
    if (plotted) setWaypoint(job)
  }
  function setJob(from: number, destination: number) {
    origin = from
    job = destination
    plotted = true
    board.route(from, destination)
    setWaypoint(destination)
  }
  // A short click acts on the tool in hand. A hold advances exactly one waypoint.
  function stick(dt: number, down: boolean) {
    if (down) {
      if (held < 0.5 && held + dt >= 0.5) nextWaypoint()
      held += dt
    } else {
      if (held > 0 && held < 0.5) raised ? plotCourse() : page()
      held = 0
    }
  }
  function update(dt: number, plane: Plane, from: number, seated: boolean) {
    if (origin !== from || job !== plane.destination) setJob(from, plane.destination)
    pilot.visible = seated
    if (!seated) {
      raised = false
      lift = 0
    }
    if (!seated || !dt) held = 0
    lift = clamp(lift + (raised ? 1 : -1) * dt * 3.4)
    board.pose(smooth(0, 1, lift), plotted)
    if (!seated || stowed) {
      if (!drawn) {
        draw(plane, strips[current()], scope)
        drawn = true
      }
      refresh = 0
      return
    }
    refresh -= dt
    if (refresh <= 0) {
      draw(plane, strips[current()], scope)
      drawn = true
      refresh = 0.2
    }
  }
  return { root, update, notes: board.notes, stakes: board.stakes, waypoint: current, setJob, setWaypoint, nextWaypoint, page, plotCourse, toggleBoard, toggleGps, stick }
}
