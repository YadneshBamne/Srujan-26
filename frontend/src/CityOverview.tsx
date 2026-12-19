import { useEffect, useState, type ReactNode } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { NetworkMap } from './NetworkMap'
import { CityNetwork } from './CityNetwork'
import { live, post, useLive, type Msg, type Network } from './live'

const SERIES = ['#9e89ee', '#2dcebd', '#53bce0', '#f394b0', '#eec06d', '#90c8a4']
export function CityOverview({ net, sel, setSel, details }: { net: Network; sel: string; setSel: (s: string) => void; details: ReactNode }) {
  const m = useLive(300)
  const [more, setMore] = useState(false)
  const [network, setNetwork] = useState<'area' | 'city'>('area')
  const [commandBusy, setCommandBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<number | null>(null)
  const [samples, setSamples] = useState<{ time: string; supply: number; use: number }[]>([])
  const r = m?.physical_readings ?? m?.readings ?? {}
  const v = (id: string) => r[id] ?? 0
  const supplied = net.buildings.reduce((n, b) => n + v('B' + b.id), 0)
  const used = net.buildings.reduce((n, b) => n + v('C' + b.id), 0)
  const storage = net.buildings.reduce((n, b) => n + v('L' + b.id) * b.tank_l / 100, 0)
  const capacity = net.buildings.reduce((n, b) => n + b.tank_l, 0)
  useEffect(() => {
    const sample = (msg: Msg) => {
      const data = msg.physical_readings ?? msg.readings
      const row = { time: msg.sim_time.slice(11, 16), supply: net.buildings.reduce((n, b) => n + (data['B' + b.id] ?? 0), 0), use: net.buildings.reduce((n, b) => n + (data['C' + b.id] ?? 0), 0) }
      setSamples((prev) => {
        const last = prev.at(-1)
        if (last?.time === row.time) return last.supply === row.supply && last.use === row.use ? prev : [...prev.slice(0, -1), row]
        return [...prev.slice(-35), row]
      })
    }
    live.listeners.add(sample)
    return () => { live.listeners.delete(sample) }
  }, [net])
  const clear = async (id: number) => {
    setPending(id); setError('')
    try { const res = await post(`/api/faults/${id}/clear`); if (res.detail) setError(String(res.detail)) }
    catch { setError('Could not repair fault. Please retry.') }
    finally { setPending(null) }
  }
  const command = async (path: string, body: object) => {
    setCommandBusy(true); setError('')
    try { const result = await post(path, body); if (result.detail) setError(String(result.detail)) }
    catch { setError('Command failed. Please retry.') }
    finally { setCommandBusy(false) }
  }
  const b = net.buildings.find((x) => x.id === sel) ?? net.buildings[0]
  const faults = m?.faults ?? []
  const isolated = m?.pump === 'OFF' || m?.quality?.valve === 'CLOSED' || Object.values(m?.valves ?? {}).some((v) => v === 'CLOSED')
  const networkSwitch = <div className="supply-network-switch" role="group" aria-label="Supply network"><button aria-pressed={network === 'area'} onClick={() => setNetwork('area')}>Area network <small>Live controls</small></button><button aria-pressed={network === 'city'} onClick={() => setNetwork('city')}>City network <small>Planning view</small></button></div>
  if (network === 'city') return <div className="city-overview">{networkSwitch}<CityNetwork /></div>
  return <div className="city-overview">
    {networkSwitch}
    <header className="city-heading"><div><span className="city-eyebrow">WATER OPERATIONS</span><h1>Area water supply</h1><p>Campus network <i /> {net.buildings.length} connections · {Object.keys(net.zones).length} zones</p></div><span className={`city-health ${faults.length || isolated ? 'attention' : ''}`}>{!m ? 'Connecting…' : faults.length ? `${faults.length} active fault${faults.length === 1 ? '' : 's'}` : isolated ? 'Supply isolated' : 'Network healthy'}</span></header>
    <section className="city-metrics" aria-label="Live water summary">
      {[['Source flow', v('M0').toFixed(0), 'L/min', 'Physical source flow before pipeline losses.'], ['Delivered', supplied.toFixed(0), 'L/min', 'Water actually reaching building inlets.'], ['Consumption', used.toFixed(0), 'L/min', 'Buildings can use stored tank water even when supply is off.'], ['Tank storage', (100 * storage / capacity).toFixed(0), '%', 'Volume-weighted physical storage across all tanks.']].map(([label, value, unit, tip], i) => <div key={label} title={tip}><span><i style={{ background: SERIES[i] }} />{label}</span><strong>{m ? value : '—'}<small>{unit}</small></strong></div>)}
    </section>
    <div className="city-main-grid area-main-grid">
      <section className="city-card local-network"><div className="city-card-title"><h2>Area network</h2><span>● Live supply</span></div><NetworkMap net={net} sel={sel} onSelect={setSel} /></section>
      <section className="city-card city-delivery"><div className="city-card-title"><h2>Building supply</h2><span>L/min</span></div><div className="city-delivery-list">{net.buildings.map((building, i) => {
        const flow = v('B' + building.id)
        const fill = Number((building as unknown as { fill_lpm: number }).fill_lpm) || building.tank_l / 240
        return <button key={building.id} className={sel === building.id ? 'selected' : ''} onClick={() => setSel(building.id)} title={`${building.name}: ${flow.toFixed(1)} L/min delivered; tank ${v('L' + building.id).toFixed(1)}%`}><span>{building.name}</span><div><i style={{ width: `${Math.min(100, flow / fill * 100)}%`, background: SERIES[i % SERIES.length] }} /></div><b>{m?.inlets?.[building.id] === 'tank_supply' ? 'Idle' : flow.toFixed(0)}</b></button>
      })}</div><div className="city-selected"><div><small>SELECTED CONNECTION</small><h3>{b.name}</h3></div><div className="city-tank-meter"><i style={{ height: `${v('L' + b.id)}%` }} /></div><div><strong>{v('L' + b.id).toFixed(1)}%</strong><small>Tank level</small></div></div><div className="city-selected-flow"><span>Inlet <b>{v('B' + b.id).toFixed(1)}</b></span><span>Usage <b>{v('C' + b.id).toFixed(1)}</b></span><small>L/min</small></div><p className="inlet-explanation">{m?.inlets?.[b.id] === 'tank_supply' ? 'Using tank water · auto-refill at 80%' : m?.inlets?.[b.id] === 'refilling' ? 'Refilling · stops at 95%' : m?.inlets?.[b.id] === 'isolated' ? 'Supply route closed' : 'Waiting for supply'}</p><div className="local-controls" aria-label="Area supply controls">
        <button disabled={commandBusy} onClick={() => command('/api/pump', { on: m?.pump === 'OFF' })}>{m?.pump === 'OFF' ? 'Start pump' : 'Stop pump'}</button>
        {Object.entries(net.zones).map(([key, zone]) => <button key={key} disabled={commandBusy} aria-pressed={m?.valves[zone.valve] === 'OPEN'} onClick={() => command(`/api/valves/${zone.valve}`, { state: m?.valves[zone.valve] === 'OPEN' ? 'CLOSED' : 'OPEN' })}>Zone {key} <span>{m?.valves[zone.valve] ?? '—'}</span></button>)}
        <button disabled={commandBusy} onClick={() => command(`/api/valves/${b.valve}`, { state: m?.valves[b.valve] === 'OPEN' ? 'CLOSED' : 'OPEN' })}>{m?.valves[b.valve] === 'OPEN' ? 'Close' : 'Open'} selected inlet</button>
        <button className="refill-now" disabled={commandBusy || !m || v('L' + b.id) >= 95 || m.inlets?.[b.id] === 'isolated' || m.inlets?.[b.id] === 'refilling'} onClick={() => command(`/api/buildings/${b.id}/refill`, {})}>Refill now</button>
      </div>{error && <p className="local-command-error" role="alert">{error}</p>}<button className="city-details-button" onClick={() => setMore(!more)} aria-expanded={more}>{more ? 'Hide connection details ↑' : 'Inspect connection →'}</button></section>
    </div>
    <div className="city-bottom-grid">
      <section className="city-card"><div className="city-card-title"><h2>Supply & consumption</h2><span><i className="city-key supply" />Delivered <i className="city-key use" />Used · L/min</span></div><div className="city-trend">{samples.length < 2 ? <p>Collecting live samples…</p> : <ResponsiveContainer width="100%" height="100%"><AreaChart data={samples} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><defs><linearGradient id="city-trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a78bef" stopOpacity={.22} /><stop offset="1" stopColor="#a78bef" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#f0f2f7" /><XAxis dataKey="time" tick={{ fill: '#9ba4b5', fontSize: 9 }} minTickGap={55} axisLine={false} tickLine={false} /><YAxis tick={{ fill: '#9ba4b5', fontSize: 9 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ border: '1px solid #ececf4', borderRadius: 10, fontSize: 11 }} /><Area type="monotone" dataKey="supply" name="Delivered" stroke="#a18ae9" fill="url(#city-trend-fill)" strokeWidth={2} isAnimationActive={false} /><Area type="monotone" dataKey="use" name="Used" stroke="#28cdb5" fill="transparent" strokeWidth={2} isAnimationActive={false} /></AreaChart></ResponsiveContainer>}</div></section>
      <section className="city-card city-faults"><div className="city-card-title"><h2>Network activity</h2><span>{faults.length} active</span></div>{error && <p role="alert">{error}</p>}{faults.length ? <ul>{faults.map((f) => <li key={f.id}><i /><div><b>{f.type.replaceAll('_', ' ')}</b><small>{net.buildings.find((b) => b.pipe === f.target || b.id === f.target)?.name ?? f.target ?? 'Source supply'}</small></div><button disabled={pending !== null} onClick={() => clear(f.id)}>{pending === f.id ? 'Repairing…' : 'Repair'}</button></li>)}</ul> : <div className="city-calm"><span>✓</span><b>All clear</b><small>No active faults in the network</small></div>}</section>
    </div>
    {more && <section className="city-deep-details"><button onClick={() => setMore(false)}>Close details ×</button>{details}</section>}
    <footer className="city-note">Area network · Live simulation · Click a building to select</footer>
  </div>
}
