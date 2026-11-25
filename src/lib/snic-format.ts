/** Formato del resumen SNIC por departamento (public/data/snic.json). */

export const SNIC_GROUPS = [
  { id: 'robos', label: 'Robos', codes: ['15', '16', '17', '18'] },
  { id: 'hurtos', label: 'Hurtos', codes: ['19', '20'] },
  { id: 'homicidios', label: 'Homicidios dolosos', codes: ['1'] },
  { id: 'lesiones', label: 'Lesiones dolosas', codes: ['5'] },
  { id: 'amenazas', label: 'Amenazas', codes: ['13'] },
  { id: 'abusos', label: 'Abusos sexuales', codes: ['10', '11_2', '11_3'] },
  { id: 'drogas', label: 'Comercialización de estupefacientes', codes: ['28_2'] },
  { id: 'armas', label: 'Tenencia/portación ilegal de armas', codes: ['22_2', '22_3'] },
] as const

export type SnicGroupId = (typeof SNIC_GROUPS)[number]['id']
/** 'violentos' = robos + homicidios dolosos + lesiones dolosas + abusos sexuales */
export type SnicKey = SnicGroupId | 'total' | 'violentos'
export const VIOLENT_GROUPS: SnicGroupId[] = ['robos', 'homicidios', 'lesiones', 'abusos']
export type SnicYear = Record<SnicKey, number>

export interface SnicDep {
  name: string
  prov: string
  provId: string
  /** población estimada a partir de la tasa publicada */
  pop: number
  years: Record<string, SnicYear>
  /** percentil (0-100) de la tasa del último año entre departamentos del país */
  pct: Partial<Record<SnicKey, number>>
}

export interface SnicArea {
  name?: string
  pop: number
  years: Record<string, SnicYear>
}

export interface SnicFile {
  years: number[]
  groups: { id: SnicGroupId; label: string }[]
  national: SnicArea
  provinces: Record<string, SnicArea & { name: string }>
  deps: Record<string, SnicDep>
  source: string
  generated: string
}

export const rate = (hechos: number, pop: number) => (pop > 0 ? (hechos / pop) * 1e5 : 0)
