import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityModel, velocityColor } from '../src/cityModel.ts'

const model = createCityModel()

test('city is a dense, connected network independent of the campus', () => {
  assert.ok(model.nodes.length > 400)
  assert.ok(model.pipes.length > 800)
  assert.equal(model.sources.length, 2)
  const seen = new Set([model.sources[0]])
  const queue = [...seen]
  for (let i = 0; i < queue.length; i++) {
    for (const p of model.pipes) {
      const next = p.a === queue[i] ? p.b : p.b === queue[i] ? p.a : null
      if (next != null && !seen.has(next)) { seen.add(next); queue.push(next) }
    }
  }
  assert.equal(seen.size, model.nodes.length)
})

test('all model values are finite and velocities derive from flow and diameter', () => {
  for (const n of model.nodes) assert.ok(Number.isFinite(n.head) && n.head > 0)
  for (const p of model.pipes) {
    assert.ok(Number.isFinite(p.flow) && p.length > 0 && p.diameter > 0)
    const velocity = Math.abs(p.flow) / 1000 / (Math.PI * (p.diameter / 2) ** 2)
    assert.ok(Math.abs(velocity - p.velocity) < 1e-12)
  }
})

test('steady-state flow conserves water at every junction', () => {
  let sourceOutflow = 0, totalDemand = 0
  for (const n of model.nodes) {
    const outflow = model.pipes.reduce((s, p) => s + (p.a === n.id ? p.flow : p.b === n.id ? -p.flow : 0), 0)
    if (n.source) sourceOutflow += outflow
    else {
      assert.ok(Math.abs(outflow + n.demand) < 1e-5, `junction ${n.id} balance`)
      totalDemand += n.demand
    }
  }
  assert.ok(Math.abs(sourceOutflow - totalDemand) < 1e-4)
})

test('model is reproducible and velocity bins have stable boundaries', () => {
  assert.deepEqual(createCityModel(), model)
  assert.equal(velocityColor(.3), '#50b8b4')
  assert.equal(velocityColor(.5), '#67c975')
  assert.equal(velocityColor(1.5), '#e2c64c')
  assert.equal(velocityColor(2), '#e37b49')
})

test('streets contain uneven blocks, branching services and real dead ends', () => {
  const degree = model.nodes.map(() => 0)
  model.pipes.forEach((p) => { degree[p.a]++; degree[p.b]++ })
  assert.ok(degree.filter((d) => d === 1).length > 150)
  assert.ok(model.pipes.length - model.nodes.length + 1 > 300, 'network has loops')
  const lengths = model.pipes.map((p) => p.length).sort((a, b) => a - b)
  assert.ok(lengths[Math.floor(lengths.length * .9)] / lengths[Math.floor(lengths.length * .1)] > 4)
  const bearings = new Set(model.pipes.map((p) => {
    const a = model.nodes[p.a], b = model.nodes[p.b]
    return Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI / 10)
  }))
  assert.ok(bearings.size > 15, 'neighbourhoods must not share one repeated bearing')
})
