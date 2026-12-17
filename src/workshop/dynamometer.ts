// A temporary bench circuit. Runs the field solver against a switchable
// resistive load or mains, without touching any career inventory.
import {
  petrol,
  type Homebuilt,
} from '../build/homebuilt'
import {
  control,
  fuelled,
  off,
  readDrive,
  stepPanel,
  stepSource,
  type Sample,
  type Station,
} from '../build/power'
export function dynamometer(h: Homebuilt) {
  const pose = { x: 0, y: 0, z: 0, yaw: 0 }
  const source = h.tool === 'generator'
  const panel: Station = { id: 'test', tool: 'bench', drive: readDrive('bench'), pose, fixed: !source }
  const s: Station = { id: 'unit', tool: h.tool, drive: readDrive(h.tool, undefined, petrol(h)), custom: h, pose }
  s.drive.lead = { panel: panel.id, kind: 'heavy' }
  s.drive.on = true
  const samples = new Map<string, Sample>()
  let lag = 0
  const rig = {
    source,
    welding: h.tool === 'welder',
    loadW: Math.round(h.watts * 0.7),
    cut: true,
    tick(dt: number, ambient: number) {
      lag += dt
      while (lag >= 0.05 - 1e-10) {
        lag -= 0.05
        samples.clear()
        stepPanel(panel, [s], samples, ambient, 0.05, {
          loadW: source ? rig.loadW : 0,
          cut: !source && rig.cut,
        })
        if (source) {
          const r = samples.get(s.id) ?? off()
          stepSource(s, r, ambient, 0.05)
          samples.set(s.id, r)
        }
      }
    },
    reset() {
      if (s.drive.trip) control(s)
      if (!s.drive.on && !s.drive.trip) control(s)
    },
    read() {
      const r = samples.get(s.id) ?? off()
      const d = s.drive
      return [
        Math.round(d.rpm) + ' rpm · ' + Math.round(r.watts) + ' W',
        r.volts.toFixed(1) + ' V · ' + r.amps.toFixed(2) + ' A',
        Math.round(d.tempC) + ' °C' + (fuelled(s) ? ' · ' + d.fuelL.toFixed(3) + ' L' : ''),
        d.trip,
        d.brokenGears?.length ? 'Broken gear · ' + d.brokenGears[0] : '',
        h.rt.state.slipping.some(Boolean) ? 'Belt slipping' : '',
      ]
        .filter(Boolean)
        .join('\n')
    },
  }
  return rig
}
