// Where things sit in the 3D campus, derived from /api/network positions (x, z in metres).
import type { Network } from './live'

export type V3 = [number, number, number]
export type Pipe = { id: string; flow: string; path: V3[]; valve?: string }
export type Node = { id: string; label: string; pos: V3; flow: string; pressure: string; level?: string; valve?: string; building?: string }

const Y = 0.45                     // pipes run just above the ground so judges can see them
export const HEADER = 12           // zone header pipes run at z = ±12
export const JUNCTION: V3 = [-30, Y, 0]

export function layout(n: Network) {
  const [px, pz] = n.pump.pos
  const pipes: Pipe[] = [{ id: 'T1', flow: 'M0', path: [[px + 4, Y, pz], JUNCTION] }]
  const nodes: Node[] = [{ id: 'M0', label: 'Main meter', pos: [-40, Y, 0], flow: 'M0', pressure: 'PR_M0' }]
  const valves: { id: string; pos: V3; axis: 'x' | 'z' }[] = []
  const maxX = Math.max(...n.buildings.map((b) => b.pos[0])) + 2
  for (const [k, z] of Object.entries(n.zones)) {
    const s = z.pos[1] < 0 ? -1 : 1
    pipes.push({ id: z.pipe, flow: z.meter, valve: z.valve, path: [JUNCTION, [-30, Y, s * HEADER], [maxX, Y, s * HEADER]] })
    nodes.push({ id: z.meter, label: `Zone ${k} meter`, pos: [-22, Y, s * HEADER], flow: z.meter, pressure: 'PR_' + z.meter, valve: z.valve })
    valves.push({ id: z.valve, pos: [-30, Y, s * 6], axis: 'z' })
  }
  for (const b of n.buildings) {
    const [x, z] = b.pos
    const s = z < 0 ? -1 : 1
    pipes.push({ id: b.pipe, flow: 'B' + b.id, valve: b.valve, path: [[x, Y, s * HEADER], [x, Y, z - s * 4]] })
    nodes.push({ id: 'B' + b.id, label: `${b.name} inlet`, pos: [x + 1.4, Y, s * 16.5], flow: 'B' + b.id, pressure: 'PR_B' + b.id,
      level: 'L' + b.id, valve: b.valve, building: b.id })
    valves.push({ id: b.valve, pos: [x, Y, s * 14], axis: 'z' })
  }
  return { pipes, nodes, valves, pump: [px, 0, pz] as V3 }
}

/** Point at fraction t (0..1) along a polyline. */
export function along(path: V3[], t: number): V3 {
  const seg = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[2] - path[i][2]))
  let d = t * seg.reduce((a, b) => a + b, 0)
  for (let i = 0; i < seg.length; i++) {
    if (d <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, d / seg[i]) : 0
      const [a, b] = [path[i], path[i + 1]]
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
    }
    d -= seg[i]
  }
  return path[path.length - 1]
}

export const pathLength = (path: V3[]) => path.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - path[i][0], p[2] - path[i][2]), 0)

export const COLORS = {
  // Deep water palette. bg is the sky and the scene clear colour, so the whole
  // 3D world sits on the same navy the dashboard uses.
  bg: '#CFE4EF', ground: '#8CB68C', pipe: '#6E93A6', water: '#6FD3F2', alert: '#FF6B5A', warn: '#F0B53A', ok: '#3FD3BE',
  power: '#FF6B5A', gnd: '#8FA9BC', signal: '#F0B53A', analog: '#3FD3BE', i2c: '#A78BFA',
}

/** Which pipes / buildings have an open alert (what the system has detected). */
// ---- data journey: its row of stations is fitted to the part of the window the HUD leaves free
export const JOURNEY_HALF_W = 15                                       // half the row's width, in world units
/** Pixels between the left edge and the alert column. */
export const journeyFreeW = (w: number) => Math.max(300, w - (w <= 1100 ? 284 : 344) - 24)

export function alertMap(alerts: { type: string; location: string; severity: string }[]) {
  const m: Record<string, 'alert' | 'warn'> = {}
  for (const a of alerts) {
    if (a.type === 'sensor_fault') continue
    m[a.location] = a.severity === 'critical' || a.severity === 'high' ? 'alert' : (m[a.location] ?? 'warn')
  }
  return m
}
