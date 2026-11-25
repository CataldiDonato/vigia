/** Importación de hechos propios (CSV) y exportación de resultados. */
import type { AnalysisResult, UserIncident } from './types'

const LAT = ['lat', 'latitud', 'latitude', 'y']
const LNG = ['lon', 'lng', 'long', 'longitud', 'longitude', 'x']
const HOUR = ['hora', 'franja', 'hour']
const QTY = ['cantidad', 'cant', 'peso', 'weight', 'count']

function splitLine(line: string, sep: string): string[] {
  const out: string[] = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

export interface ImportResult {
  incidents: UserIncident[]
  skipped: number
  columns: { lat: string; lng: string; hour?: string; qty?: string }
}

/** Acepta CSV con separador "," o ";" y decimales con punto o coma. */
export function parseIncidentsCsv(text: string): ImportResult {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) throw new Error('El archivo está vacío o no tiene filas de datos.')
  const head = lines[0]!
  const sep = (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? ';' : ','
  const cols = splitLine(head, sep).map((c) => c.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, ''))
  const find = (names: string[]) => cols.findIndex((c) => names.includes(c))
  const iLat = find(LAT), iLng = find(LNG), iHour = find(HOUR), iQty = find(QTY)
  if (iLat < 0 || iLng < 0) {
    throw new Error(`No encontré las columnas de coordenadas. El archivo tiene: ${cols.join(', ')}. Necesito una columna "latitud" y otra "longitud".`)
  }
  const num = (s: string | undefined) => Number((s ?? '').replace(',', '.'))
  const incidents: UserIncident[] = []
  let skipped = 0
  for (let i = 1; i < lines.length; i++) {
    const r = splitLine(lines[i]!, sep)
    const lat = num(r[iLat]), lng = num(r[iLng])
    // dentro de Argentina continental (aprox.)
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat > -21 || lat < -56 || lng > -53 || lng < -74) { skipped++; continue }
    const hourRaw = iHour >= 0 ? parseInt(r[iHour] ?? '', 10) : NaN
    const qty = iQty >= 0 ? num(r[iQty]) : 1
    incidents.push({ lat, lng, weight: Number.isFinite(qty) && qty > 0 ? qty : 1, hour: Number.isFinite(hourRaw) ? hourRaw : undefined })
  }
  if (!incidents.length) throw new Error('Ninguna fila tiene coordenadas válidas dentro de la Argentina.')
  return { incidents, skipped, columns: { lat: cols[iLat]!, lng: cols[iLng]!, hour: iHour >= 0 ? cols[iHour] : undefined, qty: iQty >= 0 ? cols[iQty] : undefined } }
}

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '')
  return /[",;\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function exportCamerasCsv(r: AnalysisResult, slug: string) {
  const rows = [['prioridad', 'esquina', 'tipo_sugerido', 'latitud', 'longitud', 'aporte_cobertura_pct', 'hechos_en_cobertura']]
  for (const c of r.cameras) rows.push([String(c.id), c.street, c.kind === 'domo' ? 'Domo PTZ' : 'Fija', String(c.position[1]), String(c.position[0]), c.gain.toFixed(2), c.incidents === undefined ? '' : String(c.incidents)])
  download(`camaras-${slug}.csv`, '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n'), 'text/csv;charset=utf-8')
}

export function exportGeoJson(r: AnalysisResult, slug: string) {
  const features = [
    ...r.cameras.map((c) => ({ type: 'Feature', properties: { tipo: 'camara', prioridad: c.id, esquina: c.street, tipo_camara: c.kind, aporte_pct: +c.gain.toFixed(2), hechos: c.incidents ?? null }, geometry: { type: 'Point', coordinates: c.position } })),
    ...r.patrols.map((p) => ({ type: 'Feature', properties: { tipo: 'patrullaje', movil: p.id, km: +p.lengthKm.toFixed(2), minutos: p.minutes, base: p.base.label, color: p.color }, geometry: { type: 'LineString', coordinates: p.path } })),
    ...r.hotspots.map((h) => ({ type: 'Feature', properties: { tipo: 'foco', ranking: h.rank, lugar: h.street, hechos_100m: h.incidents ?? null }, geometry: { type: 'Point', coordinates: h.position } })),
  ]
  download(`vigia-${slug}.geojson`, JSON.stringify({ type: 'FeatureCollection', features }, null, 1), 'application/geo+json')
}

export const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'area'
