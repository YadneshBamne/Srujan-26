// Display preferences shared by the whole app: theme (dark, or a high-contrast light "projector" theme)
// and language. Stored in localStorage so a refresh before the demo keeps them.
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
export type Lang = 'en' | 'hi' | 'mr'

/** Chart colours. SVG presentation attributes can't read CSS variables, so the charts take these. */
export const PALETTES = {
  dark: {
    text: '#0E3A42', muted: '#6E8B91', grid: 'rgba(20,112,127,.10)', axis: '#6E8B91',
    water: '#14707F', waterFill: 'rgba(20,112,127,.14)', tankLine: '#9DB3B7', tankFill: 'rgba(157,179,183,.16)',
    band: 'rgba(20,112,127,.12)', ok: '#1F7A5A', warn: '#C4761C', bad: '#D2453C', dim: '#D3C0A0',
    pipe: '#C9B899', node: '#FFFDF8', nodeLine: '#E6D8BE',
    series: ['#14707F', '#3E9BA8', '#D2453C', '#C4761C', '#5B8FA6', '#7FB8C0'],
  },
  light: {
    text: '#0B0D10', muted: '#6B7280', grid: '#EDEFF2', axis: '#6B7280',
    water: '#0A6CDB', waterFill: 'rgba(10,108,219,.10)', tankLine: '#6B7280', tankFill: 'rgba(107,114,128,.08)',
    band: 'rgba(10,108,219,.10)', ok: '#0F8A55', warn: '#B26B00', bad: '#D03A3A', dim: '#C9CED6',
    pipe: '#C9CED6', node: '#FFFFFF', nodeLine: '#D5D9DF',
    series: ['#0A6CDB', '#7FB4F0', '#C98A00', '#0F8A55', '#7C5CD6', '#8A93A0'],
  },
}
export type Palette = (typeof PALETTES)['dark']

const read = <T extends string>(k: string, ok: readonly T[], d: T): T => {
  try { const v = localStorage.getItem(k) as T | null; return v && ok.includes(v) ? v : d } catch { return d }
}
const state = { theme: read<Theme>('aq.theme', ['dark', 'light'], 'dark'), lang: read<Lang>('aq.lang', ['en', 'hi', 'mr'], 'en') }
const subs = new Set<() => void>()
const apply = () => { document.documentElement.dataset.theme = state.theme; document.documentElement.lang = state.lang }
apply()

function set<K extends keyof typeof state>(k: K, v: (typeof state)[K]) {
  state[k] = v
  try { localStorage.setItem('aq.' + k, v) } catch { /* private mode: keep it for this session only */ }
  apply()
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => state.theme)
  return { theme, pal: PALETTES[theme], setTheme: (t: Theme) => set('theme', t) }
}
export function useLangState() {
  const lang = useSyncExternalStore(subscribe, () => state.lang)
  return { lang, setLang: (l: Lang) => set('lang', l) }
}
