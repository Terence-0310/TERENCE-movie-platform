// ============================================
// Card badges — audio/subtitle versions and episode progress
// ============================================
// Episodes are stored per server, and the catalog names servers after the
// version they carry ("Vietsub", "Thuyết Minh", "Lồng Tiếng"). Cards show
// them as short chips, like the "PĐ / TM" chips of other Vietnamese sites.
// Pure helpers — shared by the server (annotation) and the client (render).

export type VersionCode = 'PĐ' | 'TM' | 'LT'

export const VERSION_LABELS: Record<VersionCode, string> = {
  'PĐ': 'Phụ đề (Vietsub)',
  'TM': 'Thuyết minh',
  'LT': 'Lồng tiếng',
}

const ORDER: VersionCode[] = ['PĐ', 'TM', 'LT']

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
}

/** Version of one server name, or null for generic names ("Server #1"). */
export function versionOfServer(name: string | null | undefined): VersionCode | null {
  if (!name) return null
  const n = normalize(name)
  if (n.includes('thuyet minh')) return 'TM'
  if (n.includes('long tieng')) return 'LT'
  if (n.includes('vietsub') || n.includes('phu de')) return 'PĐ'
  return null
}

/** Distinct versions of a movie's servers, in a fixed order. */
export function versionsFromServers(names: Array<string | null | undefined>): VersionCode[] {
  const set = new Set<VersionCode>()
  for (const n of names) {
    const v = versionOfServer(n)
    if (v) set.add(v)
  }
  return ORDER.filter((v) => set.has(v))
}

/** "Hoàn Tất (8/8)" → "8/8", "Tập 12" → "Tập 12", "Full" → "Full". */
export function shortEpisodeLabel(label: string | null | undefined): string | null {
  if (!label) return null
  const t = label.trim()
  const frac = t.match(/(\d+)\s*\/\s*(\d+)/)
  if (frac) return `${frac[1]}/${frac[2]}`
  if (/^full$/i.test(t)) return 'Full'
  const ep = t.match(/t[aậ]p\s*(\d+)/i)
  if (ep) return `Tập ${ep[1]}`
  return t.length <= 12 ? t : null
}
