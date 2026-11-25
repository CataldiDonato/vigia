import type { SnicFile } from './snic-format'

let p: Promise<SnicFile> | null = null
export function loadSnic(): Promise<SnicFile> {
  p ??= fetch(`${import.meta.env.BASE_URL}data/snic.json`).then((r) => {
    if (!r.ok) throw new Error('No se pudieron cargar las estadísticas del SNIC')
    return r.json() as Promise<SnicFile>
  })
  p.catch(() => { p = null })
  return p
}

/**
 * Georef y SNIC usan códigos INDEC, con diferencias puntuales:
 * - CABA: Georef numera las comunas de 7 en 7 ("02021" = Comuna 3) y el SNIC de 1 en 1 ("02003").
 * - Algunos partidos/departamentos con código actualizado en Georef.
 */
const ALIASES: Record<string, string> = { '94015': '94014', '94008': '94007', '06218': '06217', '06658': '06058' }

export function snicDepId(georefDepId: string | undefined): string | undefined {
  if (!georefDepId) return undefined
  if (georefDepId.startsWith('02')) {
    const n = Number(georefDepId.slice(2))
    if (n % 7 === 0 && n / 7 >= 1 && n / 7 <= 15) return `02${String(n / 7).padStart(3, '0')}`
  }
  return ALIASES[georefDepId] ?? georefDepId
}
