/**
 * API Georef (Gobierno de Argentina): búsqueda de localidades/direcciones y ubicación → departamento.
 * https://apis.datos.gob.ar/georef — sin clave, con CORS.
 */
import type { LngLat, Place } from './types'

const BASE = 'https://apis.datos.gob.ar/georef/api'

interface GeorefRef { id: string; nombre: string }

export interface Suggestion {
  label: string
  detail: string
  center: LngLat
  kind: 'localidad' | 'direccion' | 'municipio'
}

async function get<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const url = `${BASE}/${path}?${new URLSearchParams(params)}`
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`Georef respondió ${r.status}`)
  return (await r.json()) as T
}

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const text = q.trim()
  if (text.length < 3) return []
  const out: Suggestion[] = []
  const looksLikeAddress = /\d/.test(text)
  const tasks: Promise<void>[] = []
  if (looksLikeAddress) {
    // "Av. Corrientes 1500, CABA" → separar la provincia/localidad si viene después de una coma
    const [dir, ...rest] = text.split(',')
    const params: Record<string, string> = { direccion: dir!.trim(), max: '5', campos: 'completo' }
    const extra = rest.join(',').trim()
    if (extra) params.localidad_censal = extra
    tasks.push(
      get<{ direcciones: { nomenclatura: string; ubicacion: { lat: number | null; lon: number | null }; provincia: GeorefRef }[] }>('direcciones', params, signal)
        .then((r) => {
          for (const d of r.direcciones) {
            if (d.ubicacion.lat == null || d.ubicacion.lon == null) continue
            out.push({ label: d.nomenclatura, detail: 'Dirección', center: [d.ubicacion.lon, d.ubicacion.lat], kind: 'direccion' })
          }
        })
        .catch(() => {}),
    )
  }
  tasks.push(
    get<{ localidades: { nombre: string; centroide: { lat: number; lon: number }; provincia: GeorefRef; departamento: GeorefRef; municipio: GeorefRef | null }[] }>(
      'localidades', { nombre: text, max: '8', campos: 'nombre,centroide,provincia.nombre,departamento.nombre,municipio.nombre', aplanar: 'false' }, signal,
    )
      .then((r) => {
        for (const l of r.localidades) {
          out.push({
            label: l.nombre,
            detail: [l.departamento?.nombre, l.provincia?.nombre].filter(Boolean).join(', '),
            center: [l.centroide.lon, l.centroide.lat],
            kind: 'localidad',
          })
        }
      })
      .catch(() => {}),
  )
  await Promise.all(tasks)
  // dedupe por nombre+detalle
  const seen = new Set<string>()
  return out.filter((s) => { const k = `${s.label}|${s.detail}`; if (seen.has(k)) return false; seen.add(k); return true }).slice(0, 10)
}

export async function placeAt(center: LngLat, label?: string): Promise<Place> {
  const r = await get<{ ubicacion: { provincia: GeorefRef | null; departamento: GeorefRef | null; municipio: GeorefRef | null } }>('ubicacion', {
    lat: String(center[1]), lon: String(center[0]),
  })
  const u = r.ubicacion
  if (!u.provincia) throw new Error('Ese punto no está dentro de la Argentina.')
  return {
    label: label ?? u.municipio?.nombre ?? u.departamento?.nombre ?? u.provincia.nombre,
    center,
    provinciaId: u.provincia.id,
    provincia: u.provincia.nombre,
    departamentoId: u.departamento?.id,
    departamento: u.departamento?.nombre,
    municipio: u.municipio?.nombre,
  }
}
