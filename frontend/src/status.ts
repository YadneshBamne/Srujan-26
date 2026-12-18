// What is going on at each building right now, from the live message: valves, pump, tank level and the
// open alerts that touch it. The score says how well water is used; this says what is wrong this minute.
import type { T } from './i18n'
import type { Alert, Building, Msg, Network } from './live'

export type Tone = 'ok' | 'warn' | 'bad'
export type Tag = { key: string; tone: Tone; text: string }

const SENSOR = /^(B|C|L|PR_B)(\d)$/
export const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

/** Open alerts that affect a building: on it, its service pipe, its zone pipe, the trunk, or one of its meters. */
export function alertsFor(b: Building, net: Network, alerts: Alert[]) {
  const zonePipe = net.zones[b.zone]?.pipe
  return alerts.filter((a) => a.location === b.id || a.location === b.pipe || a.location === zonePipe || a.location === 'T1'
    || SENSOR.exec(a.location)?.[2] === b.id)
}

export function buildingStatus(b: Building, net: Network, m: Msg | null, t: T): Tag[] {
  if (!m) return []
  const tags: Tag[] = []
  const add = (key: string, tone: Tone, text: string) => { if (!tags.some((x) => x.key === key)) tags.push({ key, tone, text }) }
  if (m.pump === 'OFF') add('pump', 'bad', t('st.nopump'))
  const zv = net.zones[b.zone]?.valve
  for (const v of [zv, b.valve]) if (v && m.valves[v] === 'CLOSED') add('valve', 'bad', t('st.valve', { v }))
  for (const a of alertsFor(b, net, m.open_alerts)) {
    if (a.type === 'burst') add('burst', 'bad', t('st.burst'))
    else if (a.type === 'leak') add('leak', 'bad', t('st.leak'))
    else if (a.type === 'overflow') add('overflow', 'bad', t('st.overflow'))
    else if (a.type === 'tank_low') add('low', 'warn', t('st.low'))
    else if (a.type === 'night_flow') add('night', 'warn', t('st.night_flow'))
    else if (a.type === 'waste') add('waste', 'warn', t('st.waste'))
    else if (a.type === 'sensor_fault') add('sensor', 'warn', t('st.sensor'))
  }
  const lvl = m.readings['L' + b.id]
  if (lvl != null && lvl <= 5) {
    const low = tags.findIndex((x) => x.key === 'low')            // "empty" says more than "low"
    if (low >= 0) tags.splice(low, 1)
    add('empty', 'bad', t('st.empty'))
  } else if (lvl != null && lvl <= 15) add('low', 'warn', t('st.low'))
  return tags
}

export const worstTone = (tags: Tag[]): Tone => (tags.some((x) => x.tone === 'bad') ? 'bad' : tags.length ? 'warn' : 'ok')
