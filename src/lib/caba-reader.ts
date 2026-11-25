/** Lee public/data/caba.bin (ver scripts/build-caba.ts) y filtra hechos. */
import { CABA_BBOX, CRIME_TYPES, FLAG_LAST_YEAR, type CrimeTypeId } from './caba-format'
import { TIME_SLOTS, type DaySet, type TimeSlot } from './types'

export interface CabaData {
  n: number
  x: Uint16Array
  y: Uint16Array
  tipo: Uint8Array
  hora: Uint8Array
  dia: Uint8Array
  flags: Uint8Array
}

export function parseCaba(buf: ArrayBuffer): CabaData {
  const n = buf.byteLength / 8
  return {
    n,
    x: new Uint16Array(buf, 0, n),
    y: new Uint16Array(buf, n * 2, n),
    tipo: new Uint8Array(buf, n * 4, n),
    hora: new Uint8Array(buf, n * 5, n),
    dia: new Uint8Array(buf, n * 6, n),
    flags: new Uint8Array(buf, n * 7, n),
  }
}

export function inCaba(lng: number, lat: number): boolean {
  const [W, S, E, N] = CABA_BBOX
  return lng >= W && lng <= E && lat >= S && lat <= N
}

export interface CabaFilter {
  bbox: [number, number, number, number] // oeste, sur, este, norte
  types: CrimeTypeId[]
  timeSlot: TimeSlot
  days: DaySet
}

export function filterCaba(d: CabaData, f: CabaFilter): { lng: number; lat: number; w: number; hour?: number; recent?: boolean }[] {
  const [W, S, E, N] = CABA_BBOX
  const kx = (E - W) / 65535, ky = (N - S) / 65535
  const x0 = Math.floor((f.bbox[0] - W) / kx), x1 = Math.ceil((f.bbox[2] - W) / kx)
  const y0 = Math.floor((f.bbox[1] - S) / ky), y1 = Math.ceil((f.bbox[3] - S) / ky)
  const typeMask = new Set(f.types.map((t) => CRIME_TYPES.findIndex((c) => c.id === t)))
  const [h0, h1] = TIME_SLOTS.find((t) => t.id === f.timeSlot)!.hours
  const out: { lng: number; lat: number; w: number; hour?: number; recent?: boolean }[] = []
  for (let i = 0; i < d.n; i++) {
    const x = d.x[i]!, y = d.y[i]!
    if (x < x0 || x > x1 || y < y0 || y > y1) continue
    if (!typeMask.has(d.tipo[i]!)) continue
    if (f.timeSlot !== 'all') {
      const h = d.hora[i]!
      if (h === 255 || h < h0 || h >= h1) continue
    }
    if (f.days !== 'all') {
      const dd = d.dia[i]!
      const finde = dd >= 5
      if ((f.days === 'finde') !== finde || dd === 255) continue
    }
    const h = d.hora[i]!
    out.push({ lng: W + x * kx, lat: S + y * ky, w: 1, hour: h === 255 ? undefined : h, recent: (d.flags[i]! & FLAG_LAST_YEAR) !== 0 })
  }
  return out
}

export function bboxAround([lng, lat]: [number, number], radius: number): [number, number, number, number] {
  const dLat = radius / 110540
  const dLng = radius / (111320 * Math.cos((lat * Math.PI) / 180))
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat]
}
