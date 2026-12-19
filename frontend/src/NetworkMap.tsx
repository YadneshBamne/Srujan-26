// A 2D schematic of the live network for the dashboard: pump → trunk → zone pipes → service pipes →
// building tanks, with every flow meter's reading, every valve's state and the broken pipe in red.
// The 3D campus shows where things are; this shows how water moves between the numbers.
import { useT } from './i18n'
import { useLive, type Network } from './live'
import { PALETTES, useTheme } from './prefs'
import { buildingStatus, worstTone } from './status'

const W = 800, H = 300
const COLS = [370, 530, 690]
const YA = 96, YB = 204                         // zone A / zone B pipe height
const TEE = 170, VZ = 222                       // tee x, zone valve x

type PipeState = 'flow' | 'dry' | 'bad'

function Pipe({ d, state, lpm, pal }: { d: string; state: PipeState; lpm: number; pal: ReturnType<typeof useTheme>['pal'] }) {
  const color = state === 'bad' ? pal.bad : state === 'dry' ? pal.pipe : pal.water
  const dur = Math.min(4, Math.max(0.35, 40 / Math.max(lpm, 1)))
  return (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeOpacity={state === 'flow' ? 0.22 : state === 'bad' ? 0.9 : 1}
        className={state === 'bad' ? 'pipe-bad' : undefined} />
      {state !== 'dry' && lpm > 0.5 && (
        <path d={d} fill="none" stroke={state === 'bad' ? '#ffffff' : pal.water} strokeOpacity={0.95} strokeWidth={2} strokeLinecap="round"
          strokeDasharray="3 11" className="pipe-flow" style={{ animationDuration: `${dur}s` }} />
      )}
    </g>
  )
}

/** Bow-tie valve symbol. Closed: filled with a bar across, so it reads without colour too. */
function Valve({ x, y, id, closed, vertical, pal }: { x: number; y: number; id: string; closed: boolean; vertical?: boolean; pal: ReturnType<typeof useTheme>['pal'] }) {
  const c = closed ? pal.bad : pal.muted
  return (
    <g transform={`translate(${x} ${y}) rotate(${vertical ? 90 : 0})`}>
      <title>{`${id}: ${closed ? 'CLOSED' : 'OPEN'}`}</title>
      <path d="M-8 -6 L0 0 L-8 6 Z M8 -6 L0 0 L8 6 Z" fill={closed ? c : pal.node} stroke={c} strokeWidth={1.5} strokeLinejoin="round" />
      {closed && <line x1={0} y1={-9} x2={0} y2={9} stroke={c} strokeWidth={2} strokeLinecap="round" />}
    </g>
  )
}

export function NetworkMap({ net, sel, onSelect, dark = false }: { net: Network; sel: string; onSelect: (id: string) => void; dark?: boolean }) {
  const m = useLive(500)
  const theme = useTheme()
  const pal = dark ? PALETTES.dark : theme.pal
  const { t, bname } = useT()
  const r = m?.physical_readings ?? m?.readings ?? {}
  const v = (id: string) => r[id] ?? 0
  const badPipe = (p: string) => m?.faults.some((f) => f.target === p && (f.type === 'burst' || f.type === 'leak')) ?? false
  const pump = m?.pump !== 'OFF' && m?.quality?.valve !== 'CLOSED'
  const closed = (id: string) => m?.valves[id] === 'CLOSED'
  const st = (pipe: string, flowing: boolean): PipeState => (badPipe(pipe) ? 'bad' : flowing ? 'flow' : 'dry')
  const label = (x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end' = 'middle') =>
    <text x={x} y={y} textAnchor={anchor} className="nm-flow">{text}</text>
  const zoneRows = Object.entries(net.zones).map(([z, zone], zi) => ({ z, zone, y: zi === 0 ? YA : YB, top: zi === 0 }))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="netmap" role="img" aria-label={t('map.title')}>
      {/* trunk */}
      <Pipe d={`M64 150 H${TEE}`} state={st('T1', pump)} lpm={v('M0')} pal={pal} />
      {label(118, 138, `M0 ${v('M0').toFixed(0)}`)}
      {zoneRows.map(({ z, zone, y, top }) => {
        const zOpen = pump && !closed(zone.valve)
        const bs = net.buildings.filter((b) => b.zone === z)
        return (
          <g key={z}>
            <Pipe d={`M${TEE} 150 V${y} H${COLS[bs.length - 1] ?? 690}`} state={st(zone.pipe, zOpen)} lpm={v(zone.meter)} pal={pal} />
            <Valve x={VZ} y={y} id={zone.valve} closed={closed(zone.valve)} pal={pal} />
            <text x={VZ} y={top ? y - 14 : y + 22} textAnchor="middle" className="nm-tag">{zone.valve}</text>
            {label(290, top ? y - 12 : y + 20, `${t('map.zone', { z })} · ${zone.meter} ${v(zone.meter).toFixed(0)}`)}
            {bs.map((b, i) => {
              const x = COLS[i]
              const sOpen = zOpen && !closed(b.valve)
              const by = top ? 12 : H - 62
              const pipeEnd = top ? by + 50 : by
              const lvl = Math.max(0, Math.min(100, v('L' + b.id)))
              const tone = worstTone(buildingStatus(b, net, m, t))
              const edge = sel === b.id ? pal.water : tone === 'bad' ? pal.bad : tone === 'warn' ? pal.warn : pal.nodeLine
              return (
                <g key={b.id} className="nm-b" onClick={() => onSelect(b.id)} role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect(b.id) }}>
                  <Pipe d={`M${x} ${y} V${pipeEnd}`} state={st(b.pipe, sOpen && v('B' + b.id) > .5)} lpm={v('B' + b.id)} pal={pal} />
                  <Valve x={x} y={(y + pipeEnd) / 2} id={b.valve} closed={closed(b.valve)} vertical pal={pal} />
                  {label(x + 14, (y + pipeEnd) / 2 + 4, m?.inlets?.[b.id] === 'tank_supply' ? 'Tank' : `${v('B' + b.id).toFixed(0)}`, 'start')}
                  <rect x={x - 66} y={by} width={132} height={50} rx={7} fill={pal.node} stroke={edge} strokeWidth={sel === b.id ? 1.75 : 1} />
                  {/* tank: a vertical gauge at the right edge of the box */}
                  <rect x={x + 47} y={by + 8} width={10} height={34} rx={2.5} fill={pal.grid} />
                  <rect x={x + 47} y={by + 8 + 34 * (1 - lvl / 100)} width={10} height={34 * lvl / 100} rx={2.5}
                    fill={lvl <= 10 ? pal.bad : lvl >= 97 ? pal.warn : pal.water} />
                  {tone !== 'ok' && <circle cx={x - 53} cy={by + 16} r={3.5} fill={tone === 'bad' ? pal.bad : pal.warn} />}
                  <text x={x - (tone !== 'ok' ? 45 : 56)} y={by + 20} className="nm-name">{bname(b.name)}</text>
                  <text x={x - 56} y={by + 39} className="nm-sub">Use {v('C' + b.id).toFixed(1)} L/min · {lvl.toFixed(0)}%</text>
                  <title>{bname(b.name)}: inlet {v('B' + b.id).toFixed(1)} L/min; {m?.inlets?.[b.id] === 'tank_supply' ? 'using stored water; automatic refill below 80%' : m?.inlets?.[b.id] ?? 'live supply'}</title>
                </g>
              )
            })}
          </g>
        )
      })}
      {/* pump */}
      <g>
        <circle cx={40} cy={150} r={24} fill={pal.node} stroke={pump ? pal.nodeLine : pal.bad} strokeWidth={1.5} />
        <text x={40} y={147} textAnchor="middle" className="nm-name">P1</text>
        <text x={40} y={162} textAnchor="middle" className="nm-sub" fill={pump ? pal.ok : pal.bad}>{pump ? t('map.on') : t('map.off')}</text>
      </g>
      {/* legend */}
      <g transform={`translate(12 ${H - 10})`} className="nm-legend">
        <line x1={0} y1={-4} x2={18} y2={-4} stroke={pal.water} strokeWidth={3} strokeLinecap="round" /><text x={24} y={0}>{t('map.flow')}</text>
        <line x1={0} y1={-22} x2={18} y2={-22} stroke={pal.bad} strokeWidth={3} strokeLinecap="round" /><text x={24} y={-18}>{t('map.problem')}</text>
        <line x1={0} y1={-40} x2={18} y2={-40} stroke={pal.pipe} strokeWidth={3} strokeLinecap="round" /><text x={24} y={-36}>{t('map.dry')}</text>
      </g>
    </svg>
  )
}
