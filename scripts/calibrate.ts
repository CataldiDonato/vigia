/**
 * Calibra el modelo de estimación (lugares + tipo de calle) contra los hechos reales de CABA.
 *
 * - Entrena en varios barrios y evalúa en barrios que NO se usaron para entrenar (validación honesta).
 * - Mínimos cuadrados no negativos sobre el riesgo real (KDE) normalizado por barrio: lo que importa
 *   es DÓNDE se concentra el delito dentro de un área, no el nivel absoluto (eso lo da el SNIC).
 * - Un modelo por franja horaria.
 *
 * Salida: src/lib/model-weights.json  (npm run calibrate)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { buildNetwork, toXY } from '../src/lib/engine/network.ts'
import { featureMatrix, kdeRisk, N_FEATURES } from '../src/lib/engine/risk.ts'
import { parseCaba, filterCaba, bboxAround } from '../src/lib/caba-reader.ts'
import { POI_CATEGORIES, STREET_CLASSES } from '../src/lib/poi.ts'
import { CONTEXT_FEATURES } from '../src/lib/engine/risk.ts'
import { TIME_SLOTS, type TimeSlot } from '../src/lib/types.ts'
import { osmArea } from './osm-cache.ts'

const RADIUS = 1000
const AREAS: { name: string; c: [number, number]; test?: boolean }[] = [
  { name: 'palermo', c: [-58.4245, -34.5875] },
  { name: 'flores', c: [-58.4633, -34.6286] },
  { name: 'belgrano', c: [-58.456, -34.5627] },
  { name: 'constitucion', c: [-58.3815, -34.6275] },
  { name: 'mataderos', c: [-58.5023, -34.656] },
  { name: 'villa-urquiza', c: [-58.487, -34.5737] },
  { name: 'barracas', c: [-58.383, -34.646] },
  { name: 'microcentro', c: [-58.374, -34.604] },
  { name: 'saavedra', c: [-58.488, -34.553] },
  { name: 'boedo', c: [-58.4185, -34.6305] },
  // validación (no se entrenan)
  { name: 'caballito', c: [-58.44, -34.6185], test: true },
  { name: 'villa-lugano', c: [-58.474, -34.676], test: true },
  { name: 'nunez', c: [-58.4605, -34.5465], test: true },
  { name: 'villa-crespo', c: [-58.4395, -34.5985], test: true },
  { name: 'liniers', c: [-58.5225, -34.639], test: true },
]
const TYPES = ['robo', 'hurto', 'lesiones', 'amenazas', 'homicidios'] as const

const buf = readFileSync(new URL('../public/data/caba.bin', import.meta.url))
const caba = parseCaba(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))

interface AreaData { name: string; test: boolean; F: Float32Array; y: Record<TimeSlot, Float64Array>; n: number }
const data: AreaData[] = []
for (const a of AREAS) {
  const els = await osmArea(a.name, a.c, RADIUS)
  const net = buildNetwork(els, a.c, RADIUS)
  const F = featureMatrix(net)
  const y = {} as Record<TimeSlot, Float64Array>
  for (const slot of TIME_SLOTS) {
    const inc = filterCaba(caba, { bbox: bboxAround(a.c, RADIUS + 200), types: [...TYPES], timeSlot: slot.id, days: 'all' })
    const local = inc.map((i) => { const [x, yy] = toXY(net.proj, i.lng, i.lat); return { x, y: yy, w: 1 } })
    const { risk } = kdeRisk(net, local)
    const mean = risk.reduce((p, v) => p + v, 0) / risk.length || 1
    y[slot.id] = risk.map((v) => v / mean)
  }
  data.push({ name: a.name, test: !!a.test, F, y, n: net.sampleX.length })
  console.log(`${a.name.padEnd(14)} ${net.sampleX.length} muestras, ${net.pois.length} lugares${a.test ? '  [validación]' : ''}`)
}

/** NNLS por descenso de coordenadas sobre las ecuaciones normales (con un poco de ridge). */
function nnls(train: AreaData[], slot: TimeSlot): number[] {
  const A = Array.from({ length: N_FEATURES }, () => new Float64Array(N_FEATURES))
  const b = new Float64Array(N_FEATURES)
  for (const d of train) {
    const y = d.y[slot].map(Math.log1p) // escala log: que unas pocas cuadras extremas no dominen el ajuste
    for (let s = 0; s < d.n; s++) {
      const row = d.F.subarray(s * N_FEATURES, (s + 1) * N_FEATURES)
      for (let i = 0; i < N_FEATURES; i++) {
        const xi = row[i]!
        if (!xi) continue
        b[i] += xi * y[s]!
        for (let j = 0; j < N_FEATURES; j++) A[i]![j] += xi * row[j]!
      }
    }
  }
  const total = train.reduce((p, d) => p + d.n, 0)
  for (let i = 0; i < N_FEATURES; i++) A[i]![i] += total * 1e-3
  const w = new Float64Array(N_FEATURES).fill(0.1)
  for (let it = 0; it < 5000; it++) {
    let delta = 0
    for (let i = 0; i < N_FEATURES; i++) {
      let g = b[i]!
      for (let j = 0; j < N_FEATURES; j++) if (j !== i) g -= A[i]![j]! * w[j]!
      const nw = Math.max(0, g / A[i]![i]!)
      delta = Math.max(delta, Math.abs(nw - w[i]!))
      w[i] = nw
    }
    if (delta < 1e-9) break
  }
  return [...w]
}

function predict(d: AreaData, w: number[]): Float64Array {
  const p = new Float64Array(d.n)
  for (let s = 0; s < d.n; s++) { let v = 0; for (let f = 0; f < N_FEATURES; f++) v += d.F[s * N_FEATURES + f]! * w[f]!; p[s] = v }
  return p
}

function ranks(a: Float64Array): Float64Array {
  const idx = Array.from(a.keys()).sort((i, j) => a[i]! - a[j]!)
  const r = new Float64Array(a.length)
  for (let k = 0; k < idx.length;) {
    let e = k
    while (e + 1 < idx.length && a[idx[e + 1]!] === a[idx[k]!]) e++
    for (let q = k; q <= e; q++) r[idx[q]!] = (k + e) / 2
    k = e + 1
  }
  return r
}
function spearman(a: Float64Array, b: Float64Array) {
  const ra = ranks(a), rb = ranks(b)
  const n = a.length
  const ma = ra.reduce((p, v) => p + v, 0) / n, mb = rb.reduce((p, v) => p + v, 0) / n
  let num = 0, da = 0, db = 0
  for (let i = 0; i < n; i++) { num += (ra[i]! - ma) * (rb[i]! - mb); da += (ra[i]! - ma) ** 2; db += (rb[i]! - mb) ** 2 }
  return num / Math.sqrt(da * db)
}
/** % del delito real que cae en el 20 % de cuadras que el ranking `by` marca como más riesgosas. */
function capture(by: Float64Array, real: Float64Array, frac = 0.2) {
  const idx = Array.from(by.keys()).sort((i, j) => by[j]! - by[i]!)
  const k = Math.round(idx.length * frac)
  let acc = 0, tot = 0
  for (let i = 0; i < idx.length; i++) { tot += real[idx[i]!]!; if (i < k) acc += real[idx[i]!]! }
  return (acc / tot) * 100
}

const out: { weights: Record<string, number[]>; metrics: Record<string, unknown>; areas: string[]; testAreas: string[]; generated: string } = {
  weights: {}, metrics: {}, areas: AREAS.filter((a) => !a.test).map((a) => a.name), testAreas: AREAS.filter((a) => a.test).map((a) => a.name),
  generated: new Date().toISOString().slice(0, 10),
}
const names = [...POI_CATEGORIES.map((c) => c.id), ...CONTEXT_FEATURES.map((c) => c.id), ...STREET_CLASSES.map((c) => c.id)]
const train = data.filter((d) => !d.test)
const test = data.filter((d) => d.test)

for (const slot of TIME_SLOTS) {
  const w = nnls(train, slot.id)
  const sp: number[] = [], cap: number[] = [], capReal: number[] = []
  for (const d of test) {
    const p = predict(d, w)
    sp.push(spearman(p, d.y[slot.id]))
    cap.push(capture(p, d.y[slot.id]))
    capReal.push(capture(d.y[slot.id], d.y[slot.id]))
  }
  const avg = (a: number[]) => a.reduce((p, v) => p + v, 0) / a.length
  const scale = Math.max(...w) || 1
  out.weights[slot.id] = w.map((v) => +(v / scale * 3).toFixed(4))
  out.metrics[slot.id] = {
    spearman: +avg(sp).toFixed(3),
    captureTop20: +avg(cap).toFixed(1),
    captureTop20Real: +avg(capReal).toFixed(1),
    areas: test.length,
    samples: test.reduce((p, d) => p + d.n, 0),
  }
  console.log(`\n[${slot.label}] validación: spearman ${avg(sp).toFixed(3)} | top 20 % modelo captura ${avg(cap).toFixed(1)} % del delito (techo con datos reales ${avg(capReal).toFixed(1)} %, azar 20 %)`)
  console.log('  ' + names.map((n, i) => `${n}=${out.weights[slot.id]![i]}`).join(' '))
}

writeFileSync(new URL('../src/lib/model-weights.json', import.meta.url), JSON.stringify(out, null, 2))
console.log('\nGuardado src/lib/model-weights.json')
