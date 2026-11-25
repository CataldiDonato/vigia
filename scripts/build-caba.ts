/**
 * Convierte los CSV del Mapa del Delito de CABA (data.buenosaires.gob.ar) en un binario compacto
 * que el navegador carga sólo cuando el área elegida está en la Ciudad.
 *
 * Formato de public/data/caba.bin (little endian, struct-of-arrays):
 *   Uint16[n] x   (longitud cuantizada sobre BBOX)
 *   Uint16[n] y   (latitud cuantizada sobre BBOX)
 *   Uint8[n]  tipo (índice en TYPES)
 *   Uint8[n]  hora (0-23, 255 = sin dato)
 *   Uint8[n]  dia  (0 = lunes ... 6 = domingo)
 *   Uint8[n]  flags (bit0 arma, bit1 moto, bit2 automotor, bit3 año más reciente)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { CABA_BBOX, CRIME_TYPES, DAYS } from '../src/lib/caba-format.ts'

const YEARS = [2024, 2025]
const RAW = new URL('../data/raw/', import.meta.url)
const OUT = new URL('../public/data/', import.meta.url)

function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++ } else q = false
      } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

const [W, S, E, N] = CABA_BBOX
const xs: number[] = []
const ys: number[] = []
const tipos: number[] = []
const horas: number[] = []
const dias: number[] = []
const flags: number[] = []
const skipped: Record<string, number> = {}
const perType: Record<string, number> = {}

for (const year of YEARS) {
  const text = readFileSync(new URL(`caba_delitos_${year}.csv`, RAW), 'utf8').replace(/^﻿/, '')
  const lines = text.split(/\r?\n/)
  const header = parseCsvLine(lines[0] ?? '')
  const col = (name: string) => {
    const i = header.indexOf(name)
    if (i < 0) throw new Error(`Falta columna ${name} en ${year}`)
    return i
  }
  const iTipo = col('tipo'), iSub = col('subtipo'), iFr = col('franja'), iDia = col('dia')
  const iArma = col('uso_arma'), iMoto = col('uso_moto'), iLat = col('latitud'), iLon = col('longitud')
  const iCant = col('cantidad')
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li]
    if (!line) continue
    const r = parseCsvLine(line)
    const lat = Number(r[iLat])
    const lon = Number(r[iLon])
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < W || lon > E || lat < S || lat > N) {
      skipped.sin_coordenadas = (skipped.sin_coordenadas ?? 0) + 1
      continue
    }
    const tipo = CRIME_TYPES.findIndex((t) => t.source === r[iTipo])
    if (tipo < 0) { skipped[`tipo:${r[iTipo]}`] = (skipped[`tipo:${r[iTipo]}`] ?? 0) + 1; continue }
    const dia = DAYS.indexOf((r[iDia] ?? '').toUpperCase().normalize('NFD').replace(/\p{Diacritic}/gu, '') as (typeof DAYS)[number])
    const hora = /^\d+$/.test(r[iFr] ?? '') ? Number(r[iFr]) : 255
    const cant = Math.max(1, Number(r[iCant]) || 1)
    const sub = (r[iSub] ?? '').toLowerCase()
    const f = (r[iArma] === 'SI' ? 1 : 0) | (r[iMoto] === 'SI' ? 2 : 0) | (sub.includes('automotor') ? 4 : 0) |
      (year === YEARS[YEARS.length - 1] ? 8 : 0)
    const x = Math.round(((lon - W) / (E - W)) * 65535)
    const y = Math.round(((lat - S) / (N - S)) * 65535)
    for (let k = 0; k < cant; k++) {
      xs.push(x); ys.push(y); tipos.push(tipo); horas.push(hora); dias.push(dia < 0 ? 255 : dia); flags.push(f)
      const key = CRIME_TYPES[tipo]!.id
      perType[key] = (perType[key] ?? 0) + 1
    }
  }
}

const n = xs.length
const buf = Buffer.alloc(n * 8)
let o = 0
for (const arr of [xs, ys]) for (const v of arr) { buf.writeUInt16LE(v, o); o += 2 }
for (const arr of [tipos, horas, dias, flags]) for (const v of arr) { buf.writeUInt8(v, o); o += 1 }

mkdirSync(OUT, { recursive: true })
writeFileSync(new URL('caba.bin', OUT), buf)
const meta = {
  n,
  years: YEARS,
  bbox: CABA_BBOX,
  perType,
  skipped,
  source: 'Mapa del Delito — Ministerio de Seguridad GCBA (data.buenosaires.gob.ar/dataset/delitos)',
  generated: new Date().toISOString().slice(0, 10),
}
writeFileSync(new URL('caba-meta.json', OUT), JSON.stringify(meta, null, 2))
console.log(`caba.bin: ${n} hechos, ${(buf.length / 1e6).toFixed(2)} MB`, perType, skipped)
