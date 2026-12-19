import { useMemo, useRef, useState } from 'react'
import { CITY_OUTLINE, createCityModel, velocityColor } from './cityModel'

export function CityNetwork() {
  const model = useMemo(() => createCityModel(), [])
  const [selected, setSelected] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  const moved = useRef(false)
  const svg = useRef<SVGSVGElement>(null!)
  const pipe = model.pipes.find((p) => p.id === selected)
  const demand = model.nodes.reduce((s, n) => s + n.demand, 0)
  const reset = () => { setZoom(1); setOffset({ x: 0, y: 0 }) }
  const line = (p: (typeof model.pipes)[number]) => {
    const a = model.nodes[p.a], b = model.nodes[p.b]
    return `M${a.x} ${a.y}L${b.x} ${b.y}`
  }
  return <section className="municipal-view">
    <div className="municipal-toolbar"><div><h2>City distribution</h2><span>Independent planning model · read-only</span></div><div className="municipal-options"><select aria-label="Inspect city pipe" value={selected ?? ''} onChange={(e) => setSelected(e.target.value || null)}><option value="">Inspect a pipe…</option>{model.pipes.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}</select><div className="municipal-counts"><span><b>{model.nodes.length}</b> junctions</span><span><b>{model.pipes.length}</b> pipes</span><span><b>2</b> reservoirs</span></div></div></div>
    <div className="municipal-map">
      <svg ref={svg} viewBox="0 0 900 550" role="img" aria-label="Citywide water distribution network colored by modeled pipe velocity" onPointerDown={(e) => {
        if (e.button !== 0) return
        drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }; moved.current = false
        e.currentTarget.setPointerCapture(e.pointerId)
      }} onPointerMove={(e) => {
        if (!drag.current) return
        const matrix = e.currentTarget.getScreenCTM()
        const scale = matrix ? 1 / matrix.a : 1
        const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y
        if (Math.abs(dx) + Math.abs(dy) > 4) moved.current = true
        setOffset({ x: drag.current.ox + dx * scale, y: drag.current.oy + dy * scale })
      }} onPointerUp={(e) => {
        drag.current = null
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        if (moved.current) return
        // Pointer capture enables panning; hit-testing here keeps pipe selection precise.
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-city-pipe]')
        if (target) setSelected(target.getAttribute('data-city-pipe'))
      }} onPointerCancel={() => { drag.current = null }}>
        <defs><filter id="municipal-shadow"><feGaussianBlur stdDeviation="7" /></filter></defs>
        <rect width="900" height="550" fill="#f5f7f8" />
        <g transform={`translate(${450 * (1 - zoom) + offset.x} ${275 * (1 - zoom) + offset.y}) scale(${zoom})`}>
          <g fill="none" stroke="#e5e9eb" strokeWidth="9" opacity=".7"><path d="M-20 150L132 94L215 -15M15 525L105 435L65 370L24 382M760 10L812 136L870 182L940 160M800 500L847 398L925 342M240 530L245 488L148 468" /></g>
          <path d="M30 -20Q155 80 86 229T100 560" stroke="#dceaf0" strokeWidth="33" fill="none" />
          <path d={CITY_OUTLINE} fill="#8498a5" filter="url(#municipal-shadow)" opacity=".22" stroke="#8498a5" strokeWidth="13" />
          <path d={CITY_OUTLINE} fill="#f2f4f4" stroke="#7f939b" strokeWidth="1.5" strokeDasharray="4 3" />
          <g>{model.blocks.map((block, i) => {
            const cx = block.reduce((s, p) => s + p[0], 0) / block.length, cy = block.reduce((s, p) => s + p[1], 0) / block.length
            const d = `M${block.map((p) => `${cx + (p[0] - cx) * .76} ${cy + (p[1] - cy) * .76}`).join('L')}Z`
            return <path key={i} d={d} fill={i % 27 === 0 ? '#e1ebe3' : i % 3 === 0 ? '#e1e5e7' : '#e6eaeb'} stroke="#f8f9fa" strokeWidth=".7" />
          })}</g>
          <g className="municipal-streets" fill="none" stroke="#fff" strokeWidth="4.5">{model.pipes.filter((p) => p.diameter >= .4).map((p) => <path key={p.id} d={line(p)} />)}</g>
          <g className="municipal-pipes">{model.pipes.map((p) => <path key={p.id} d={line(p)} fill="none" stroke={velocityColor(p.velocity)} strokeWidth={p.diameter >= .4 ? 2.1 : .85} strokeLinecap="round" strokeLinejoin="round" />)}</g>
          <path d={CITY_OUTLINE} transform="translate(-4.5 -2.75) scale(1.01)" fill="none" stroke="#435c66" strokeWidth="1" strokeDasharray="3 3" pointerEvents="none" />
          {pipe && <path d={line(pipe)} fill="none" stroke="#344867" strokeWidth="5" strokeLinecap="round" />}
          <g>{model.pipes.map((p) => <path key={p.id} d={line(p)} data-city-pipe={p.id} fill="none" stroke="transparent" strokeWidth="8"><title>{p.id} · {p.velocity.toFixed(2)} m/s</title></path>)}</g>
          {model.sources.map((id, i) => { const n = model.nodes[id]; return <g key={id} transform={`translate(${n.x} ${n.y})`}><circle r="14" fill="white" stroke="#607f8f" /><path d="M-10 -5H10L0 7Z" fill="#91cddd" stroke="#263e4c" strokeWidth="1.8" /><text x="0" y="-21" textAnchor="middle">R{i + 1}</text></g> })}
          {[['NORTH', 382, 105], ['WEST', 209, 251], ['CENTRAL', 452, 276], ['EAST', 680, 287], ['SOUTH', 459, 437]].map(([name, x, y]) => <text key={name} x={x} y={y} className="municipal-district">{name}</text>)}
        </g>
        <g transform="translate(840 53)"><path d="M0 -17L-6 2L0 -2L6 2Z" fill="#4c6473" /><text y="18" textAnchor="middle">N</text></g>
      </svg>
      <div className="municipal-zoom"><button aria-label="Zoom in on city network" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + .35))}>+</button><button onClick={reset} aria-label="Fit city network">Fit</button><button aria-label="Zoom out on city network" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .35))}>−</button></div>
      <div className="municipal-legend"><b>Pipe velocity <small>m/s</small></b>{[[0, '≈ 0'], [.2, '0 – 0.5'], [.8, '0.5 – 1.5'], [1.7, '1.5 – 2'], [2.5, '> 2']].map(([v, label]) => <span key={label}><i style={{ background: velocityColor(Number(v)) }} />{label}</span>)}<span className="municipal-boundary"><i />Service boundary</span></div>
      {pipe && <aside className="municipal-inspector"><button aria-label="Close city pipe details" onClick={() => setSelected(null)}>×</button><small>SELECTED PIPE</small><h3>{pipe.id}</h3><dl><div><dt>Velocity</dt><dd>{pipe.velocity.toFixed(2)} <small>m/s</small></dd></div><div><dt>Flow</dt><dd>{Math.abs(pipe.flow).toFixed(1)} <small>L/s</small></dd></div><div><dt>Diameter</dt><dd>{Math.round(pipe.diameter * 1000)} <small>mm</small></dd></div><div><dt>Length</dt><dd>{Math.round(pipe.length)} <small>m</small></dd></div></dl></aside>}
    </div>
    <footer className="municipal-footer"><span>Illustrative city · synthetic data, not surveyed GIS</span><span>{(demand * 86.4 / 1000).toFixed(1)} ML/day demand · steady state</span><span>Drag to pan · click a pipe to inspect</span></footer>
  </section>
}
