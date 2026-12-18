// View 4: the 2D dashboard (PRD §8.8, UI1, UI4, UI6–UI8). Live values come from the WebSocket; slower
// things (scores, forecast, recommendations, accuracy) are polled from the REST API.
// Five tabs, each sized to fit one screen, in the order of the demo script (DEMO.md).
import { useState } from 'react'
import {
  Area, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceArea, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { useT } from './i18n'
import { MlForecast } from './MlForecast'
import {
  fmtDay, fmtDayHM, fmtHM, isWeekend, post, simIso, simMs, useLive, usePoll,
  type Alert, type Building, type Msg, type Network,
} from './live'
import { Icon } from './Icon'
import { NetworkMap } from './NetworkMap'
import { useTheme, type Palette } from './prefs'
import { printReport } from './report'
import { alertsFor, buildingStatus, SEV_RANK, worstTone } from './status'

type Scores = { campus: number; buildings: Record<string, { name: string; score: number; lpcd: number | null; norm_lpcd: number; reasons: string[] }> }
type Forecast = {
  hourly: { ts: string; value: number; lo: number; hi: number }[]; daily: { date: string; litres: number }[]
  next_7d_litres: number; last_7d_litres: number; change_pct: number; mape_daily_pct: number | null
  backtest?: { ts: string; actual: number; predicted: number }[]
}
type Rec = { kind: string; priority: number; building: string | null; text: string; litres_per_day: number; rupees_per_month: number }
type Score = {
  scenarios: number; clean_scenarios: number; precision: number; naive_precision: number; false_alarms_per_day: number
  naive_false_alarms_per_day: number; per_type: Record<string, { n: number; recall: number; mean_ttd_min: number | null; naive_recall: number; naive_mean_ttd_min: number | null }>
}
type Hist = Record<string, { ts: string; value: number }[]>
type Patterns = {
  campus: { days: number; avg_litres_day: number; weekday_litres: number; weekend_litres: number; trend_pct: number | null; max_day: string; max_litres: number }
  buildings: {
    id: string; name: string; avg_litres_day: number; weekday_litres: number; weekend_litres: number; peak_hour: number
    lpcd: number; norm_lpcd: number; vs_norm_pct: number; night_share_pct: number; trend_pct: number | null; hourly_profile: number[]
  }[]
  daily: ({ date: string; weekend: boolean } & Record<string, number | string | boolean>)[]
  findings: string[]
}
type Nrw = { hours: number; input_l: number; used_l: number; storage_l: number; nrw_l: number; nrw_pct: number | null; now_lpm: number | null; rupees_per_day: number; excluded?: string[] }
type Night = { campus: { last_lpm: number; usual_lpm: number | null; change_pct: number | null; nights: number[] } | null }
type Compare = { limit: number; hours: number; unfair: Record<string, number | null>; fair: Record<string, number | null> }
type Tab = 'overview' | 'patterns' | 'forecast' | 'supply' | 'accuracy'
const TABS: Tab[] = ['overview', 'patterns', 'forecast', 'supply', 'accuracy']

const kl = (l: number) => `${(l / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kL`
const rs = (x: number) => `₹${Math.round(x).toLocaleString('en-IN')}`
const pct = (x: number | null | undefined) => (x == null ? '…' : `${Math.round(x * 100)}%`)

/** Shared chart styling: axes, grid and tooltip follow the theme. */
function chartBits(pal: Palette) {
  const tick = { fill: pal.axis, fontSize: 11 }
  return {
    tick, grid: <CartesianGrid stroke={pal.grid} vertical={false} />,
    tip: { contentStyle: { background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 },
      labelStyle: { color: 'var(--muted)' }, itemStyle: { color: 'var(--text)' } },
    legend: { wrapperStyle: { fontSize: 11, color: pal.muted }, iconSize: 12, iconType: 'plainline' as const },
  }
}

// ---- incident banner -------------------------------------------------------------------------
/** Which injected fault an alert type detects, to show how long detection took. Knock-on alerts (tank low) have none. */
const FAULT_OF: Record<string, string[]> = {
  burst: ['burst'], leak: ['leak'], overflow: ['overflow'], night_flow: ['tap_left_open'], waste: ['tap_left_open'], sensor_fault: ['sensor_fault'],
}

/** The most serious open alert, across the top, while it lasts: what, where, how fast, what was done, cost. */
function IncidentBanner({ onAlert }: { onAlert: (id: number) => void }) {
  const m = useLive(500)
  const { t, ftype } = useT()
  const open = (m?.open_alerts ?? []).filter((a) => (SEV_RANK[a.severity] ?? 9) <= 2)
  if (!m || !open.length) return null
  // most serious first; among equals, the one costing money (the cause, not a knock-on "tank low"), then newest
  const a = open.slice().sort((x, y) => (SEV_RANK[x.severity] - SEV_RANK[y.severity]) || (y.rupees_lost - x.rupees_lost)
    || (simMs(y.start) - simMs(x.start)))[0]
  const f = m.faults.find((x) => x.target === a.location && x.start && FAULT_OF[a.type]?.includes(x.type))
  const lag = f?.start ? Math.max(0, Math.round((simMs(a.start) - simMs(f.start)) / 60000)) : null
  return (
    <div className={`banner ${a.severity}`} role="alert">
      <span className="banner-icon"><Icon name={a.severity === 'critical' ? 'octagon' : 'alert'} size={20} /></span>
      <div className="banner-main">
        <b>{ftype(a.type)} · {a.location_name}<em>{t(`sev.${a.severity}` as 'sev.high')}</em></b>
        <span>
          {t('ban.detected', { t: fmtHM(simMs(a.start)) })}
          {lag != null && <> · {lag <= 5 ? t('ban.same') : t('ban.after', { n: lag })}</>}
          {' · '}{a.action ? <strong className="ok"><Icon name="check" size={13} /> {a.action}</strong> : <strong className="warn">{t('ban.onsite')}</strong>}
        </span>
      </div>
      <div className="banner-num"><b>{rs(a.rupees_lost)}</b><small>{Math.round(a.litres_lost).toLocaleString('en-IN')} L · {t('ban.lost')}</small></div>
      <div className="banner-num good"><b>{kl(m.totals.litres_saved)}</b><small>{t('ban.saved')}</small></div>
      {open.length > 1 && <span className="banner-more">{t('ban.more', { n: open.length - 1 })}</span>}
      <button onClick={() => onAlert(a.id)}>{t('ban.open')} <Icon name="arrow" size={14} /></button>
    </div>
  )
}

// ---- KPIs ------------------------------------------------------------------------------------
function Kpis() {
  const m = useLive(1000)
  const { t } = useT()
  const sc = usePoll<Scores>('/api/scores', 5000)
  const nrw = usePoll<Nrw>('/api/nrw', 5000)
  const night = usePoll<Night>('/api/nightflow', 15000)?.campus
  const serious = (m?.open_alerts ?? []).filter((a) => a.severity === 'critical' || a.severity === 'high').length
  const items: { k: string; v: string; sub?: string; why?: string; tone?: 'good' | 'bad' | 'warn' }[] = [
    { k: t('kpi.score'), why: t('why.score'), v: sc ? `${sc.campus}` : '…', sub: '/ 100', tone: sc ? (sc.campus < 80 ? 'bad' : sc.campus < 95 ? 'warn' : 'good') : undefined },
    { k: t('kpi.nrw'), why: t('why.nrw'), v: nrw?.nrw_pct != null ? `${nrw.nrw_pct}%` : '…',
      sub: nrw ? (nrw.excluded?.length ? t('kpi.nrw_ex', { s: nrw.excluded.join(', ') })
        : t('kpi.nrw_sub', { l: Math.round(nrw.nrw_l).toLocaleString('en-IN'), now: (nrw.now_lpm ?? 0).toFixed(1) })) : undefined,
      tone: nrw?.nrw_pct != null ? (nrw.nrw_pct >= 1 ? 'bad' : nrw.nrw_pct >= 0.5 ? 'warn' : 'good') : undefined },
    { k: t('kpi.night'), why: t('why.night'), v: night ? `${night.last_lpm.toFixed(1)}` : '…', sub: night?.usual_lpm != null ? `L/min · ${t('kpi.night_sub', { usual: night.usual_lpm.toFixed(1) })}` : 'L/min',
      tone: night?.change_pct != null ? (night.change_pct > 20 ? 'bad' : 'good') : undefined },
    { k: t('kpi.lost'), why: t('why.lost'), v: m ? rs(m.totals.rupees_lost) : '…', sub: m ? t('kpi.lost_sub', { kl: Math.round(m.totals.litres_saved / 1000) }) : undefined,
      tone: m && m.totals.rupees_lost > 0 ? 'bad' : 'good' },
    { k: t('kpi.alerts'), why: t('why.alerts'), v: m ? String(m.open_alerts.length) : '…', sub: m ? (m.open_alerts.length ? t('kpi.alerts_sub', { n: serious }) : t('kpi.alerts_ok')) : undefined,
      tone: m ? (serious ? 'bad' : m.open_alerts.length ? 'warn' : 'good') : undefined },
  ]
  return (
    <div className="kpis">
      {items.map((x) => (
        <div key={x.k} className={`kpi-card ${x.tone ?? ''}`}>
          <small>{x.k}</small><b>{x.v}</b>{x.sub && <span>{x.sub}</span>}
          {x.why && <p className="dash-why">{x.why}</p>}
        </div>
      ))}
    </div>
  )
}

// ---- overview --------------------------------------------------------------------------------
function Tags({ b, net, m }: { b: Building; net: Network; m: Msg | null }) {
  const { t } = useT()
  const tags = buildingStatus(b, net, m, t)
  if (!tags.length) return <span className="stag ok">{t('st.ok')}</span>
  return <>{tags.map((x) => <span key={x.key} className={`stag ${x.tone}`}>{x.text}</span>)}</>
}

/** The campus rail: every building as one compact, clickable row with its status in words, not just colour. */
function BuildingRail({ net, sel, setSel }: { net: Network; sel: string; setSel: (b: string) => void }) {
  const m = useLive(500)
  const { t, bname } = useT()
  const sc = usePoll<Scores>('/api/scores', 5000)
  return (
    <div className="panel rail-list">
      <h3>{t('b.title')}</h3>
      {net.buildings.map((b) => {
        const lvl = m?.readings['L' + b.id] ?? 0
        const tags = buildingStatus(b, net, m, t)
        const tone = worstTone(tags)
        return (
          <button key={b.id} className={`rrow ${sel === b.id ? 'sel' : ''}`} onClick={() => setSel(b.id)}>
            <span className={`rdot ${tone}`} aria-hidden="true" />
            <span className="rname">{bname(b.name)}<small>{tags[0]?.text ?? t('st.ok')}</small></span>
            <span className="rscore">{sc?.buildings[b.id]?.score ?? '…'}<em>{Math.round(lvl)}%</em></span>
            <i className="rtank"><i style={{ width: `${Math.max(0, Math.min(100, lvl))}%` }} className={lvl <= 10 ? 'bad' : lvl >= 97 ? 'warn' : ''} /></i>
          </button>
        )
      })}
    </div>
  )
}

/** Selected building: live numbers, status, and its water use + tank level with alert periods shaded. */
function BuildingDetail({ net, b }: { net: Network; b: Building }) {
  const m = useLive(500)
  const { t, bname, ftype } = useT()
  const { pal } = useTheme()
  const c = chartBits(pal)
  const sc = usePoll<Scores>('/api/scores', 5000)
  const [span, setSpan] = useState<'24h' | '30d'>('24h')
  const live = useLive(5000)                     // the window end follows the sim clock; refetch when it moves
  const to = live?.sim_time
  const frm = to ? simIso(simMs(to) - (span === '24h' ? 24 : 30 * 24) * 3600e3) : null
  const h = usePoll<Hist>(to && frm ? `/api/readings?sensor=C${b.id},L${b.id}&frm=${frm}&to=${to}&res=${span === '24h' ? 15 : 180}` : null, 0, `${b.id}|${span}`)
  const all = usePoll<Alert[]>('/api/alerts', 5000)
  const tank = new Map((h?.['L' + b.id] ?? []).map((p) => [p.ts, p.value]))
  const data = (h?.['C' + b.id] ?? []).map((p) => ({ t: simMs(p.ts), use: p.value, tank: tank.get(p.ts) }))
  const x0 = data[0]?.t ?? 0, x1 = data[data.length - 1]?.t ?? 0
  const bucket = (span === '24h' ? 15 : 180) * 60000
  const shades = alertsFor(b, net, all ?? []).map((a) => ({ a, s: Math.max(simMs(a.start), x0), e: Math.min(Math.max(simMs(a.end), simMs(a.start) + bucket), x1) }))
    .filter((x) => x.e > x.s)
  const r = m?.readings ?? {}
  const items: [string, string, string][] = [
    [t('b.use'), (r['C' + b.id] ?? 0).toFixed(1), 'L/min'],
    [t('b.inlet'), (r['B' + b.id] ?? 0).toFixed(1), 'L/min'],
    [t('b.pressure'), (r['PR_B' + b.id] ?? 0).toFixed(2), 'bar'],
    [t('b.tank'), (r['L' + b.id] ?? 0).toFixed(0), '%'],
    [t('b.score'), String(sc?.buildings[b.id]?.score ?? '…'), '/100'],
  ]
  return (
    <div className="panel bdetail">
      <div className="bstat-head">
        <b>{bname(b.name)}</b>
        <small>{t('b.zone', { z: b.zone })} · {t('b.people', { n: b.occupancy })}</small>
        <span className="tags"><Tags b={b} net={net} m={m} /></span>
      </div>
      <div className="bstat-grid">
        {items.map(([k, v, u]) => <div key={k}><small>{k}</small><b>{v}<i>{u}</i></b></div>)}
      </div>
      <div className="phead">
        <h3>{t('h.title', { name: bname(b.name) })} {shades.length > 0 && <small>{t('h.shade')}</small>}</h3>
        <div className="seg">{(['24h', '30d'] as const).map((s) => <button key={s} className={s === span ? 'on' : ''} onClick={() => setSpan(s)}>{s}</button>)}</div>
      </div>
      <p className="dash-why">{t('why.detail')}</p>
      <div className="chart-box">
        {!h ? <p className="sub">{t('loading')}</p> : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ left: -12, right: 0, top: 6 }}>
              {c.grid}
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={span === '24h' ? fmtHM : fmtDay}
                minTickGap={40} tick={c.tick} stroke={pal.grid} />
              <YAxis yAxisId="l" tick={c.tick} stroke={pal.grid} />
              <YAxis yAxisId="t" orientation="right" domain={[0, 100]} tick={c.tick} stroke={pal.grid} unit="%" />
              <Tooltip {...c.tip} labelFormatter={(v) => fmtDayHM(Number(v))}
                formatter={(v, k) => [`${Number(v).toFixed(1)}${k === 'tank' ? '%' : ' L/min'}`, k === 'tank' ? t('h.tank') : t('h.use')]} />
              <Legend {...c.legend} formatter={(k) => (k === 'tank' ? t('h.tank') : t('h.use'))} />
              {shades.map(({ a, s, e }) => (
                <ReferenceArea key={a.id} yAxisId="l" x1={s} x2={e} fill={a.severity === 'critical' || a.severity === 'high' ? pal.bad : pal.warn}
                  fillOpacity={0.07} stroke="none" ifOverflow="hidden"
                  label={{ value: ftype(a.type), position: 'insideTopLeft', fill: pal.muted, fontSize: 10 }} />
              ))}
              <Area yAxisId="t" dataKey="tank" stroke={pal.tankLine} strokeWidth={1.4} fill={pal.tankFill} isAnimationActive={false} />
              <Line yAxisId="l" dataKey="use" stroke={pal.water} dot={false} strokeWidth={2} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}

/** Campus water balance over the last 24 h: in = used + stored + lost. The lost part is non-revenue water. */
function WaterBalance({ net }: { net: Network }) {
  const m = useLive(500)
  const { t } = useT()
  const n = usePoll<Nrw>('/api/nrw', 5000)
  const r = m?.readings ?? {}
  const inflow = r['M0'] ?? 0
  const valid = r['M0'] != null && net.buildings.every((b) => r['B' + b.id] != null)       // a missing meter is not a leak
  const gap = valid ? Math.max(0, inflow - net.buildings.reduce((s, b) => s + (r['B' + b.id] ?? 0), 0)) : 0   // trunk vs inlets, right now
  const lost = n?.nrw_l ?? 0
  const hot = (n?.nrw_pct ?? 0) >= 1 || gap > Math.max(5, inflow * 0.03)
  const total = Math.max(1, n?.input_l ?? 1)
  const seg = [
    { k: t('bal.used'), v: n?.used_l ?? 0, c: 'used' },
    { k: t('bal.stored'), v: Math.max(0, n?.storage_l ?? 0), c: 'stored' },
    { k: t('bal.lost'), v: lost, c: 'lost' },
  ]
  return (
    <div className={`panel bal ${hot ? 'hot' : ''}`}>
      <h3>{t('bal.title')} <small>{t('bal.sub')}</small></h3>
        <p className="dash-why">{t('why.bal')}</p>
      <div className="bal-top">
        <div><small>{t('bal.lost')}</small><b>{n?.nrw_pct ?? '…'}<i>%</i></b></div>
        <div className="bal-right">
          <small>{Math.round(lost).toLocaleString('en-IN')} L</small>
          <em>{t('bal.month', { rs: rs((n?.rupees_per_day ?? 0) * 30) })}</em>
        </div>
      </div>
      <div className="bal-split" aria-hidden="true">
        {seg.map((s) => <i key={s.c} className={s.c} style={{ width: `${(100 * s.v) / total}%` }} />)}
      </div>
      <ul className="bal-legend">
        <li><b>{kl(n?.input_l ?? 0)}</b> {t('bal.in')}</li>
        {seg.map((s) => <li key={s.c}><i className={s.c} />{kl(s.v)} {s.k}</li>)}
      </ul>
      <p className={`sub ${gap > 2 ? 'bad' : ''}`}>{t('bal.pipe', { g: gap.toFixed(1) })}</p>
    </div>
  )
}

function Recs({ limit = 6, compact = false }: { limit?: number; compact?: boolean }) {
  const { t } = useT()
  const recs = usePoll<Rec[]>('/api/recommendations', 4000)
  return (
    <div className={`panel ${compact ? 'recs-compact' : ''}`}>
      <h3>{t('r.title')}</h3>
      <p className="dash-why">{t('why.recs')}</p>
      <ol className="recs">
        {(recs ?? []).slice(0, limit).map((r, i) => (
          <li key={i} className={`p${r.priority}`}><span>{r.text}</span>{r.rupees_per_month > 0 && <em>{t('r.save', { rs: rs(r.rupees_per_month) })}</em>}</li>
        ))}
      </ol>
    </div>
  )
}

function Overview({ net, sel, setSel }: { net: Network; sel: string; setSel: (b: string) => void }) {
  const { t } = useT()
  const b = net.buildings.find((x) => x.id === sel) ?? net.buildings[0]
  return (
    <div className="ov">
      <div className="panel ov-map"><h3>{t('map.title')}</h3><p className="dash-why">{t('why.map')}</p><NetworkMap net={net} sel={sel} onSelect={setSel} /></div>
      <BuildingRail net={net} sel={sel} setSel={setSel} />
      <BuildingDetail net={net} b={b} />
      <div className="ov-side"><WaterBalance net={net} /><Recs limit={3} compact /></div>
    </div>
  )
}

// ---- usage patterns --------------------------------------------------------------------------
/** PS03: "analyse historical consumption patterns". Daily use for 30 days, the pattern per building,
 *  and plain-English findings computed by the backend from the same data. */
function UsagePatterns({ net }: { net: Network }) {
  const { t, bname } = useT()
  const { pal } = useTheme()
  const c = chartBits(pal)
  const p = usePoll<Patterns>('/api/patterns', 60000)
  if (!p) return <div className="panel"><h3>{t('p.title')}</h3><p className="sub">{t('loading')}</p></div>
  const cp = p.campus
  const name = (k: string) => bname(net.buildings.find((b) => b.id === k)?.name ?? k)
  const daily = p.daily.map((d) => ({ ...d, t: simMs(d.date) }))
  const prof = Array.from({ length: 24 }, (_, h) => Object.fromEntries([['h', h], ...p.buildings.map((r) => [r.id, r.hourly_profile[h]])]))
  return (
    <div className="pat-wrap">
      <div className="panel">
        <h3>{t('p.title')} <small>{t('p.sub', { d: cp.days, kl: kl(cp.avg_litres_day) })}</small></h3>
        <div className="chart-box tall">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={daily} margin={{ left: -6, right: 0, top: 4 }}>
              {c.grid}
              <XAxis dataKey="t" tickFormatter={(v) => fmtDay(Number(v))} minTickGap={24} tick={c.tick} stroke={pal.grid} />
              <YAxis tick={c.tick} stroke={pal.grid} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} />
              <Tooltip {...c.tip} labelFormatter={(v) => `${fmtDay(Number(v))}${isWeekend(Number(v)) ? ` (${t('p.weekend')})` : ''}`}
                formatter={(v, k) => [`${(Number(v) / 1000).toFixed(1)} kL`, name(String(k))]} />
              <Legend {...c.legend} iconType="square" iconSize={9} formatter={(k) => name(String(k))} />
              {net.buildings.map((b, i) => <Bar key={b.id} dataKey={b.id} stackId="d" fill={pal.series[i % pal.series.length]} isAnimationActive={false} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="sub">{t('p.bar', { we: kl(cp.weekend_litres), wk: kl(cp.weekday_litres) })}</p>
      </div>
      <div className="panel">
        <table className="acc pat">
          <thead><tr><th>{t('p.building')}</th><th>{t('p.day')}</th><th>{t('p.wkwe')}</th><th>{t('p.peak')}</th><th>{t('p.lpcd')}</th><th>{t('p.night')}</th><th>{t('p.trend')}</th></tr></thead>
          <tbody>{p.buildings.map((r) => (
            <tr key={r.id}>
              <td>{bname(r.name)}</td><td>{kl(r.avg_litres_day)}</td>
              <td>{(r.weekday_litres / 1000).toFixed(1)} / {(r.weekend_litres / 1000).toFixed(1)} kL</td>
              <td>{String(r.peak_hour).padStart(2, '0')}:00</td>
              <td className={r.vs_norm_pct > 5 ? 'bad' : ''}>{r.lpcd.toFixed(0)} <span className="naive">/ {r.norm_lpcd}</span></td>
              <td className={r.night_share_pct > 2 ? 'bad' : ''}>{r.night_share_pct}%</td>
              <td>{r.trend_pct == null ? '—' : `${r.trend_pct > 0 ? '+' : ''}${r.trend_pct}%`}</td>
            </tr>))}</tbody>
        </table>
        <ul className="findings">{p.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
      </div>
      <div className="panel">
        <h3>{t('p.profile')}</h3>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={prof} margin={{ left: -12, right: 6, top: 4 }}>
              {c.grid}
              <XAxis dataKey="h" tickFormatter={(h) => `${String(h).padStart(2, '0')}:00`} interval={2} tick={c.tick} stroke={pal.grid} />
              <YAxis tick={c.tick} stroke={pal.grid} />
              <Tooltip {...c.tip} labelFormatter={(h) => `${String(h).padStart(2, '0')}:00`} formatter={(v, k) => [`${Number(v).toFixed(1)} L/min`, name(String(k))]} />
              <Legend {...c.legend} formatter={(k) => name(String(k))} />
              {net.buildings.map((b, i) => <Line key={b.id} dataKey={b.id} stroke={pal.series[i % pal.series.length]} dot={false} strokeWidth={2} isAnimationActive={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

// ---- forecast --------------------------------------------------------------------------------
function ForecastTab({ net }: { net: Network }) {
  const { t, bname } = useT()
  const { pal } = useTheme()
  const c = chartBits(pal)
  const [who, setWho] = useState('campus')
  const f = usePoll<Forecast>(`/api/forecast?building=${who}`, 30000, who)
  const past = (f?.backtest ?? []).map((p) => ({ t: simMs(p.ts), actual: p.actual, pred: p.predicted }))
  const next = (f?.hourly ?? []).map((p) => ({ t: simMs(p.ts), value: p.value, band: [p.lo, p.hi] as [number, number] }))
  const now = next[0]?.t
  const maxDay = Math.max(1, ...(f?.daily ?? []).map((d) => d.litres))
  return (
    <div className="fc-wrap">
      <div className="panel fc-main">
        <div className="phead">
          <h3>{t('f.title')}</h3>
          <select className="pick" value={who} onChange={(e) => setWho(e.target.value)} aria-label={t('f.title')}>
            <option value="campus">{t('f.campus')}</option>
            {net.buildings.map((b) => <option key={b.id} value={b.id}>{bname(b.name)}</option>)}
          </select>
        </div>
        {f && (
          <div className="fc-stats">
            <div><small>{t('f.next')}</small><b>{kl(f.next_7d_litres)}</b></div>
            <div><small>{t('f.vs')}</small><b>{f.change_pct > 0 ? '+' : ''}{f.change_pct}%</b></div>
            <div><small>{t('f.err')}</small><b>{f.mape_daily_pct ?? '–'}%<i> {t('f.perday')}</i></b></div>
          </div>
        )}
        <h4 className="sub">{t('f.chart')}</h4>
        <div className="chart-box tall">
          {!f ? <p className="sub">{t('loading')}</p> : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={[...past, ...next]} margin={{ left: -10, right: 6, top: 20 }}>
                {c.grid}
                <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={fmtDay} minTickGap={36} tick={c.tick} stroke={pal.grid} />
                <YAxis tick={c.tick} stroke={pal.grid} />
                <Tooltip {...c.tip} labelFormatter={(v) => fmtDayHM(Number(v))}
                  formatter={(v, k) => [Array.isArray(v) ? `${v[0]}–${v[1]} L/min` : `${Number(v).toFixed(1)} L/min`,
                    k === 'actual' ? t('f.actual') : k === 'pred' ? t('f.pred') : t('f.future')]} />
                <Legend {...c.legend} formatter={(k) => (k === 'actual' ? t('f.actual') : k === 'pred' ? t('f.pred') : k === 'value' ? t('f.future') : '')} />
                <Area dataKey="band" stroke="none" fill={pal.band} isAnimationActive={false} legendType="none" />
                <Line dataKey="actual" stroke={pal.text} strokeWidth={1.6} dot={false} isAnimationActive={false} />
                <Line dataKey="pred" stroke={pal.warn} strokeWidth={1.6} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                <Line dataKey="value" stroke={pal.water} strokeWidth={1.8} dot={false} isAnimationActive={false} />
                {now && <ReferenceLine x={now} stroke={pal.muted} strokeDasharray="3 3" label={{ value: t('f.now'), fill: pal.muted, fontSize: 11, position: 'top' }} />}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
        {f && (
          <>
            <h4 className="sub">{t('f.req')}</h4>
            <div className="req">
              {f.daily.map((d) => (
                <div key={d.date}><span><i style={{ height: `${(100 * d.litres) / maxDay}%` }} /></span><b>{kl(d.litres)}</b><small>{fmtDay(simMs(d.date))}</small></div>
              ))}
            </div>
          </>
        )}
      </div>
      <Recs limit={8} />
      <MlForecast />
    </div>
  )
}

// ---- fair supply -----------------------------------------------------------------------------
function SupplyBar({ label, v }: { label: string; v: number | null | undefined }) {
  const tone = v == null ? 'ok' : v < 0.7 ? 'bad' : v < 0.9 ? 'warn' : 'ok'
  return <div className="bar"><span>{label}</span><i className={tone} style={{ width: `${(v ?? 0) * 100}%` }} /><b>{pct(v)}</b></div>
}

function SupplyTab({ net }: { net: Network }) {
  const m = useLive(1000)
  const { t, bname } = useT()
  const live = m?.supply
  // Show a click at once; the server's echo arrives on the next WebSocket frame and then takes over.
  const [want, setWant] = useState<{ fair?: boolean; limit?: number | null }>({})
  if ((want.fair !== undefined && live && live.fair === want.fair) || (want.limit !== undefined && live && live.limit === want.limit)) {
    setWant((w) => ({ fair: live && live.fair === w.fair ? undefined : w.fair, limit: live && live.limit === w.limit ? undefined : w.limit }))
  }
  const sup = live && { ...live, fair: want.fair ?? live.fair, limit: want.limit !== undefined ? want.limit : live.limit }
  const lim = sup?.limit ?? 0.6
  const cmp = usePoll<Compare>(`/api/supply/compare?limit=${lim}&hours=48`, 20000, 'cmp')
  const set = (body: { fair?: boolean; limit?: number | null }) => { setWant((w) => ({ ...w, ...body })); post('/api/supply', body) }
  const worst = (x: Record<string, number | null> | undefined) => Math.min(...Object.values(x ?? {}).map((v) => v ?? 1))
  return (
    <div className="sup-wrap">
      <div className="panel">
        <h3>{t('s.title')} <small>{t('s.sub')}</small></h3>
        <div className="supply-row">
          <label>{t('s.supply')} <select value={sup?.limit ?? ''} onChange={(e) => set({ limit: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">{t('s.normal')}</option>{[0.9, 0.8, 0.7, 0.6, 0.5].map((v) => <option key={v} value={v}>{t('s.pct', { p: Math.round(v * 100) })}</option>)}
          </select></label>
          <label className="toggle"><input type="checkbox" checked={!!sup?.fair} onChange={(e) => set({ fair: e.target.checked })} /> {t('s.fair')}</label>
        </div>
        <h4>{t('s.measured')}</h4>
        <div className="bars">{net.buildings.map((b) => <SupplyBar key={b.id} label={bname(b.name)} v={sup?.index[b.id]} />)}</div>
        <p className="sub">{t('s.measured_sub')}</p>
      </div>
      <div className="panel">
        <h3>{t(sup?.limit == null ? 's.proj_if' : 's.proj', { p: Math.round(lim * 100) })}</h3>
        <p className="sub">{t('s.proj_sub')}</p>
        {!cmp ? <p className="sub">{t('loading')}</p> : (
          <div className="cmp">
            {(['unfair', 'fair'] as const).map((k) => (
              <div key={k} className={`cmp-col ${k} ${sup?.limit != null && !!sup?.fair === (k === 'fair') ? 'cur' : ''}`}>
                <h4>{k === 'fair' ? t('s.fairbar') : t('s.unfair')}</h4>
                <div className="bars">{net.buildings.map((b) => <SupplyBar key={b.id} label={bname(b.name)} v={cmp[k][b.id]} />)}</div>
              </div>
            ))}
            <p className="cmp-sum">{t('s.worst', { a: pct(worst(cmp.unfair)), b: pct(worst(cmp.fair)) })}</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ---- accuracy --------------------------------------------------------------------------------
function AccuracyTab() {
  const { t, ftype } = useT()
  const { pal } = useTheme()
  const c = chartBits(pal)
  const s = usePoll<Score>('/api/score', 0)
  if (!s) return <div className="panel"><h3>{t('a.title')}</h3><p className="sub">{t('a.run')}</p></div>
  const rows = Object.entries(s.per_type).map(([k, x]) => ({ k: ftype(k), ours: Math.round(x.recall * 100), naive: Math.round(x.naive_recall * 100) }))
  return (
    <div className="acc-wrap">
      <div className="acc-cards">
        <div className="kpi-card good"><small>{t('a.real')} · {t('a.ours')}</small><b>{Math.round(s.precision * 1000) / 10}%</b><span>{t('a.simple')}: {Math.round(s.naive_precision * 100)}%</span></div>
        <div className="kpi-card good"><small>{t('a.false')} · {t('a.ours')}</small><b>{s.false_alarms_per_day}</b><span>{t('a.simple')}: {s.naive_false_alarms_per_day}</span></div>
      </div>
      <div className="panel">
        <h3>{t('a.title')} <small>{t('a.sub', { n: s.scenarios, c: s.clean_scenarios })}</small></h3>
        <table className="acc"><thead><tr><th>{t('a.fault')}</th><th>{t('a.caught')}</th><th>{t('a.time')}</th><th className="naive">{t('a.simple')}</th></tr></thead>
          <tbody>{Object.entries(s.per_type).map(([k, x]) => (
            <tr key={k}><td>{ftype(k)}</td><td><b>{Math.round(x.recall * 100)}%</b></td>
              <td>{x.mean_ttd_min === 0 ? t('a.same') : x.mean_ttd_min == null ? '—' : `${x.mean_ttd_min} min`}</td>
              <td className="naive">{Math.round(x.naive_recall * 100)}%{x.naive_mean_ttd_min != null ? ` · ${x.naive_mean_ttd_min} min` : ''}</td></tr>))}</tbody></table>
      </div>
      <div className="panel">
        <h3>{t('a.caught')} (%)</h3>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ left: -14, right: 4, top: 6 }}>
              {c.grid}
              <XAxis dataKey="k" tick={c.tick} stroke={pal.grid} interval={0} />
              <YAxis domain={[0, 100]} tick={c.tick} stroke={pal.grid} />
              <Tooltip {...c.tip} formatter={(v, k) => [`${v}%`, k === 'ours' ? t('a.ours') : t('a.simple')]} />
              <Legend {...c.legend} iconType="square" iconSize={9} formatter={(k) => (k === 'ours' ? t('a.ours') : t('a.simple'))} />
              <Bar dataKey="ours" fill={pal.water} isAnimationActive={false} />
              <Bar dataKey="naive" fill={pal.dim} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

// ---- page ------------------------------------------------------------------------------------
function Toolbar({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { t, lang, setLang } = useT()
  const { theme, setTheme } = useTheme()
  const m = useLive(2000)
  const [busy, setBusy] = useState(false)
  return (
    <div className="dash-bar">
      <nav className="tabs" role="tablist">
        {TABS.map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(`tab.${k}`)}</button>)}
      </nav>
      <div className="tools">
        <button disabled={busy} onClick={() => { setBusy(true); printReport(m).finally(() => setBusy(false)) }} title="Print or save as PDF"><Icon name="print" size={14} />{t('tool.report')}</button>
        <button className={theme === 'light' ? 'on' : ''} aria-pressed={theme === 'light'} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          title="High-contrast light theme for projectors"><Icon name={theme === 'light' ? 'sun' : 'moon'} size={14} />{t('tool.projector')}</button>
        <select value={lang} onChange={(e) => setLang(e.target.value as 'en')} aria-label={t('tool.lang')}>
          <option value="en">English</option><option value="hi">हिंदी</option><option value="mr">मराठी</option>
        </select>
      </div>
    </div>
  )
}

export function Dashboard({ net, onAlert }: { net: Network; onAlert: (id: number) => void }) {
  const [tab, setTab] = useState<Tab>('overview')
  const [sel, setSel] = useState(net.buildings[0].id)
  return (
    <div className="dash">
      <Toolbar tab={tab} setTab={setTab} />
      <IncidentBanner onAlert={onAlert} />
      <Kpis />
      {tab === 'overview' && <Overview net={net} sel={sel} setSel={setSel} />}
      {tab === 'patterns' && <UsagePatterns net={net} />}
      {tab === 'forecast' && <ForecastTab net={net} />}
      {tab === 'supply' && <SupplyTab net={net} />}
      {tab === 'accuracy' && <AccuracyTab />}
    </div>
  )
}
