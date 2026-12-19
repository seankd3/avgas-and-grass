import type * as T from 'three'
import type { Plane } from '../flight'
import { strips } from '../land'
import { clamp, smooth } from '../math'
import { group } from '../shapes'
import type { Point } from './course'
import { gps, pages } from './gps'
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
  let raised = false, lift = 0, plotted = true, pageIndex = 0, drawn = false
  let waypoint = 0, origin = -1, job = -1, refresh = 0, held = 0

  let position: Point | undefined, selectedAt: Point | undefined
  function setWaypoint(index: number) {
    if (index !== 0 && !strips[index]) return
    waypoint = index
    // Freeze the direct-to leg here, even if the CDI is hidden or the GPS is stowed.
    selectedAt = position && { x: position.x, z: position.z }
    refresh = 0
  }
  /** The waypoint in use. A staked strip can be taken up under it (a career reset): then it is home. */
  function current() {
    if (waypoint !== 0 && !strips[waypoint]) setWaypoint(0)
    return waypoint
  }
  function nextWaypoint() {
    if (strips.length) setWaypoint((current() + 1) % strips.length)
  }
  function toggleBoard() {
    raised = !raised
    return raised
  }
  function page() {
    pageIndex = (pageIndex + 1) % pages.length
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
    if (strips[from] && strips[destination]) board.route(from, destination)
    setWaypoint(strips[destination] ? destination : 0)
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
    position = plane
    if (origin !== from || job !== plane.destination) setJob(from, plane.destination)
    pilot.visible = seated
    if (!seated) {
      raised = false
      lift = 0
    }
    if (!seated || !dt) held = 0
    lift = clamp(lift + (raised ? 1 : -1) * dt * 3.4)
    board.pose(smooth(0, 1, lift), plotted && !!strips[origin] && !!strips[job])
    const target = strips[current()]
    selectedAt ??= { x: plane.x, z: plane.z }
    const visible = seated && !stowed
    refresh = visible ? refresh - dt : 0
    if (!drawn || (visible && refresh <= 0)) {
      const start = strips[origin]
      const leg = start && (start.x !== target?.x || start.z !== target?.z) ? start : selectedAt
      draw(plane, target, pages[pageIndex], leg)
      drawn = true
      refresh = visible ? 0.2 : 0
    }
  }
  return { root, update, notes: board.notes, stakes: board.stakes, waypoint: current, setJob, setWaypoint, nextWaypoint, page, plotCourse, toggleBoard, toggleGps, stick }
}
