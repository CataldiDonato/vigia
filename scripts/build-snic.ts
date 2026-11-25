/**
 * Resume el panel del SNIC (Ministerio de Seguridad de la Nación) por departamento en un JSON chico.
 * Fuente: https://cloud-snic.minseg.gob.ar/Bases/SNIC/snic-departamentos-anual.csv
 *
 * Para cada departamento y para los dos últimos años: hechos y tasa cada 100.000 habitantes de los
 * grupos de delitos más relevantes para seguridad urbana, más el percentil del departamento en el país.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { SNIC_GROUPS, VIOLENT_GROUPS, type SnicFile, type SnicGroupId, type SnicYear } from '../src/lib/snic-format.ts'

const RAW = new URL('../data/raw/snic_departamentos_anual.csv', import.meta.url)
const OUT = new URL('../public/data/', import.meta.url)

const text = readFileSync(RAW, 'utf8').replace(/^﻿/, '')
const lines = text.split(/\r?\n/)
const header = (lines[0] ?? '').split(';').map((h) => h.replaceAll('"', ''))
const idx = (n: string) => header.indexOf(n)
const I = {
  anio: idx('anio'), provId: idx('provincia_id'), prov: idx('provincia_nombre'), depId: idx('departamento_id'),
  dep: idx('departamento_nombre'), cod: idx('codigo_delito_snic_id'), hechos: idx('cantidad_hechos'), tasa: idx('tasa_hechos'),
}

const codeToGroup = new Map<string, SnicGroupId>()
for (const g of SNIC_GROUPS) for (const c of g.codes) codeToGroup.set(c, g.id)
const EXCLUDED_FROM_TOTAL = new Set(['30', '31']) // contravenciones y suicidios no son delitos

type Acc = { name: string; prov: string; provId: string; pops: number[]; years: Map<number, Record<string, number>> }
const deps = new Map<string, Acc>()
let maxYear = 0

for (let i = 1; i < lines.length; i++) {
  const line = lines[i]
  if (!line) continue
  const r = line.split(';').map((v) => v.replaceAll('"', ''))
  const year = Number(r[I.anio])
  if (year < 2023) continue
  maxYear = Math.max(maxYear, year)
  const depId = r[I.depId]!
  if (!/^\d{5}$/.test(depId) || depId.endsWith('999')) continue // "sin determinar"
  const hechos = Number(r[I.hechos]) || 0
  const tasa = Number((r[I.tasa] ?? "").replace(",", "."))
  let acc = deps.get(depId)
  if (!acc) {
    acc = { name: r[I.dep]!, prov: r[I.prov]!, provId: r[I.provId]!, pops: [], years: new Map() }
    deps.set(depId, acc)
  }
  // población implícita en la tasa (hechos / tasa * 100k); sirve para tasas de grupos agregados
  if (hechos >= 20 && Number.isFinite(tasa) && tasa > 0) acc.pops.push((hechos / tasa) * 1e5)
  let y = acc.years.get(year)
  if (!y) { y = {}; acc.years.set(year, y) }
  const code = r[I.cod]!
  const g = codeToGroup.get(code)
  if (g) y[g] = (y[g] ?? 0) + hechos
  if (!EXCLUDED_FROM_TOTAL.has(code)) y.total = (y.total ?? 0) + hechos
}

const YEARS = [maxYear - 1, maxYear]
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y)
  return s.length ? s[Math.floor(s.length / 2)]! : 0
}

const out: SnicFile = {
  years: YEARS,
  groups: SNIC_GROUPS.map(({ id, label }) => ({ id, label })),
  national: { pop: 0, years: {} },
  provinces: {},
  deps: {},
  source: 'SNIC — Dirección Nacional de Estadística Criminal, Ministerio de Seguridad de la Nación (datos.gob.ar)',
  generated: new Date().toISOString().slice(0, 10),
}

const keys = [...SNIC_GROUPS.map((g) => g.id), 'total', 'violentos'] as const
const emptyYear = (): SnicYear => Object.fromEntries(keys.map((k) => [k, 0])) as SnicYear

for (const [id, acc] of deps) {
  const pop = Math.round(median(acc.pops))
  if (!pop) continue
  const years: Record<string, SnicYear> = {}
  for (const yr of YEARS) {
    const y = acc.years.get(yr) ?? {}
    const row = emptyYear()
    for (const k of keys) row[k] = y[k] ?? 0
    row.violentos = VIOLENT_GROUPS.reduce((a, g) => a + (y[g] ?? 0), 0)
    years[yr] = row
  }
  out.deps[id] = { name: acc.name, prov: acc.prov, provId: acc.provId, pop, years, pct: {} }
  const prov = (out.provinces[acc.provId] ??= { name: acc.prov, pop: 0, years: {} })
  prov.pop += pop
  out.national.pop += pop
  for (const yr of YEARS) {
    const p = (prov.years[yr] ??= emptyYear())
    const n = (out.national.years[yr] ??= emptyYear())
    for (const k of keys) { p[k] += years[yr]![k]; n[k] += years[yr]![k] }
  }
}

// Percentil de la tasa del último año (departamentos de más de 5.000 habitantes, para no comparar contra parajes)
const last = maxYear
for (const k of keys) {
  const rates = Object.values(out.deps)
    .filter((d) => d.pop >= 5000)
    .map((d) => (d.years[last]![k] / d.pop) * 1e5)
    .sort((a, b) => a - b)
  for (const d of Object.values(out.deps)) {
    const rate = (d.years[last]![k] / d.pop) * 1e5
    let lo = 0, hi = rates.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (rates[m]! < rate) lo = m + 1; else hi = m }
    d.pct[k] = Math.round((lo / Math.max(1, rates.length)) * 100)
  }
}

mkdirSync(OUT, { recursive: true })
writeFileSync(new URL('snic.json', OUT), JSON.stringify(out))
const n = out.national.years[last]!
console.log(`snic.json: ${Object.keys(out.deps).length} departamentos, años ${YEARS.join('-')}`)
console.log('Nacional', last, n, 'pob', out.national.pop)
