// Independent, synthetic city planning network. No campus readings are rescaled
// or presented as municipal telemetry. Linear steady-state head/flow model.
export type CityNode = { id: number; x: number; y: number; demand: number; head: number; source: boolean }
export type CityPipe = { id: string; a: number; b: number; diameter: number; length: number; conductance: number; flow: number; velocity: number }
export type Point = [number, number]
// Uneven arterial junctions define neighbourhoods, not a warped global grid.
const DISTRICTS: Point[][] = [
  [[235,100],[315,55],[415,85],[500,35],[600,60],[700,115]],
  [[175,170],[290,155],[395,160],[510,140],[625,165],[755,190]],
  [[140,250],[250,240],[390,245],[500,230],[610,250],[705,270]],
  [[80,325],[210,330],[330,310],[460,325],[595,320],[790,330]],
  [[150,400],[245,405],[355,390],[470,400],[625,390],[735,405]],
  [[240,440],[295,465],[405,450],[455,505],[560,470],[640,455]],
]
const boundary = [...DISTRICTS[0], ...DISTRICTS.slice(1).map((r) => r.at(-1)!), ...DISTRICTS.at(-1)!.slice(0, -1).reverse(), ...DISTRICTS.slice(1, -1).reverse().map((r) => r[0])]
export const CITY_OUTLINE = `M${boundary.map((p) => p.join(' ')).join('L')}Z`
export const velocityColor = (v: number) => v < .005 ? '#9ca9af' : v < .5 ? '#50b8b4' : v < 1.5 ? '#67c975' : v < 2 ? '#e2c64c' : '#e37b49'

export function createCityModel() {
  const nodes: CityNode[] = [], pipes: CityPipe[] = []
  const blocks: Point[][] = []
  let seed = 4171
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const area = (p: Point[]) => Math.abs(p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]; return sum + a[0] * b[1] - a[1] * b[0] }, 0)) / 2
  const center = (p: Point[]): Point => [p.reduce((s, a) => s + a[0], 0) / p.length, p.reduce((s, a) => s + a[1], 0) / p.length]
  const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  const cut = (polygon: Point[], nx: number, ny: number, distance: number, side: number) => {
    const out: Point[] = []
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length]
      const da = (a[0] * nx + a[1] * ny - distance) * side, db = (b[0] * nx + b[1] * ny - distance) * side
      if (da >= 0) out.push(a)
      if ((da >= 0) !== (db >= 0)) out.push(mix(a, b, da / (da - db)))
    }
    return out
  }
  // Split each neighbourhood into unequal, locally aligned street blocks.
  // Different street bearings, interrupted streets and inset cul-de-sacs avoid
  // the repeated sinusoidal lattice of the previous map.
  const subdivide = (p: Point[], bearing: number, target: number, depth = 0) => {
    if (area(p) < target || depth > 7) { blocks.push(p); return }
    const angle = bearing + (depth % 2 ? Math.PI / 2 : 0) + (random() - .5) * .18
    const nx = Math.cos(angle), ny = Math.sin(angle)
    const projections = p.map((v) => v[0] * nx + v[1] * ny)
    const low = Math.min(...projections), high = Math.max(...projections)
    const distance = low + (high - low) * (.32 + random() * .36)
    const left = cut(p, nx, ny, distance, 1), right = cut(p, nx, ny, distance, -1)
    if (left.length < 3 || right.length < 3 || Math.min(area(left), area(right)) < 75) { blocks.push(p); return }
    subdivide(left, bearing, target, depth + 1); subdivide(right, bearing, target, depth + 1)
  }
  type Street = { a: Point; b: Point; main: boolean }
  const streets: Street[] = []
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const polygon = [DISTRICTS[row][col], DISTRICTS[row][col + 1], DISTRICTS[row + 1][col + 1], DISTRICTS[row + 1][col]]
      for (let i = 0; i < 4; i++) streets.push({ a: polygon[i], b: polygon[(i + 1) % 4], main: true })
      const bearing = (-40 + random() * 100) * Math.PI / 180
      subdivide(polygon, bearing, 270 + random() * 460)
    }
  }
  for (const block of blocks) {
    for (let i = 0; i < block.length; i++) streets.push({ a: block[i], b: block[(i + 1) % block.length], main: false })
    if (area(block) > 140 && random() < .46) {
      const edge = Math.floor(random() * block.length)
      const start = mix(block[edge], block[(edge + 1) % block.length], .25 + random() * .5)
      const c = center(block), elbow = mix(start, c, .55)
      const end = mix(c, block[(edge + 2) % block.length], .18)
      streets.push({ a: start, b: elbow, main: false }, { a: elbow, b: end, main: false })
    }
  }
  const ids = new Map<string, number>()
  const node = (p: Point) => {
    const key = `${p[0].toFixed(3)},${p[1].toFixed(3)}`
    let id = ids.get(key)
    if (id == null) {
      id = nodes.length; ids.set(key, id)
      nodes.push({ id, x: p[0], y: p[1], demand: .35 + random() * 1.8, head: 60, source: false })
    }
    return id
  }
  streets.forEach((s) => { node(s.a); node(s.b) })
  const seen = new Map<string, CityPipe>()
  // Split long segments at ALL joining street endpoints, so T-junctions and
  // dead-end services are truly connected, not just drawn on top of a pipe.
  for (const street of streets) {
    const dx = street.b[0] - street.a[0], dy = street.b[1] - street.a[1], length2 = dx * dx + dy * dy
    if (length2 < .01) continue
    const points = nodes.map((n) => ({ id: n.id, t: ((n.x - street.a[0]) * dx + (n.y - street.a[1]) * dy) / length2, cross: Math.abs((n.x - street.a[0]) * dy - (n.y - street.a[1]) * dx) / Math.sqrt(length2) }))
      .filter((p) => p.t >= -1e-6 && p.t <= 1 + 1e-6 && p.cross < .001).sort((a, b) => a.t - b.t)
    for (let i = 1; i < points.length; i++) {
      const a = nodes[points[i - 1].id], b = nodes[points[i].id]
      const length = Math.hypot(a.x - b.x, a.y - b.y) * 12
      if (length < .1) continue
      const key = [a.id, b.id].sort((x, y) => x - y).join(',')
      const existing = seen.get(key)
      if (existing) {
        if (street.main) existing.diameter = .4
        continue
      }
      const diameter = street.main ? .4 : .12 + Math.floor(random() * 4) * .025
      const pipe = { id: `C-${pipes.length + 1}`, a: a.id, b: b.id, diameter, length, conductance: 0, flow: 0, velocity: 0 }
      seen.set(key, pipe); pipes.push(pipe)
    }
  }
  pipes.forEach((p) => { p.conductance = 18 * (p.diameter / .2) ** 4 * 300 / p.length })
  const nearest = (point: Point) => nodes.reduce((best, n) => Math.hypot(n.x - point[0], n.y - point[1]) < Math.hypot(best.x - point[0], best.y - point[1]) ? n : best).id
  const sources = [nearest(DISTRICTS[1][1]), nearest(DISTRICTS[4][4])]
  sources.forEach((id, i) => { nodes[id].source = true; nodes[id].head = i === 0 ? 64 : 60; nodes[id].demand = 0 })
  const adjacency = nodes.map(() => [] as { id: number; c: number }[])
  pipes.forEach((p) => { adjacency[p.a].push({ id: p.b, c: p.conductance }); adjacency[p.b].push({ id: p.a, c: p.conductance }) })
  const diagonal = adjacency.map((list) => list.reduce((s, n) => s + n.c, 0))
  const rhs = nodes.map((n) => n.source ? 0 : -n.demand + adjacency[n.id].reduce((s, a) => s + (nodes[a.id].source ? a.c * nodes[a.id].head : 0), 0))
  const multiply = (v: number[]) => nodes.map((n) => n.source ? 0 : diagonal[n.id] * v[n.id] - adjacency[n.id].reduce((s, a) => s + (nodes[a.id].source ? 0 : a.c * v[a.id]), 0))
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)
  // Conjugate-gradient solve of the symmetric junction balance equations.
  const x = nodes.map((n) => n.source ? 0 : 60)
  const ax = multiply(x)
  let residual = rhs.map((v, i) => v - ax[i])
  let z = residual.map((v, i) => v / diagonal[i])
  let direction = [...z], rz = dot(residual, z)
  for (let k = 0; k < 6000 && dot(residual, residual) > 1e-15; k++) {
    const ad = multiply(direction), alpha = rz / dot(direction, ad)
    for (let i = 0; i < x.length; i++) x[i] += alpha * direction[i]
    residual = residual.map((v, i) => v - alpha * ad[i])
    z = residual.map((v, i) => v / diagonal[i])
    const next = dot(residual, z)
    direction = z.map((v, i) => v + next / rz * direction[i]); rz = next
  }
  nodes.forEach((n) => { if (!n.source) n.head = x[n.id] })
  pipes.forEach((p) => { p.flow = p.conductance * (nodes[p.a].head - nodes[p.b].head); p.velocity = Math.abs(p.flow) / 1000 / (Math.PI * (p.diameter / 2) ** 2) })
  return { nodes, pipes, sources, blocks }
}
