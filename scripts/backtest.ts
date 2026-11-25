/**
 * Prueba con el pasado en 15 barrios de CABA: cámaras elegidas con hechos 2024, evaluadas con 2025.
 * Compara contra esquinas al azar y contra el modelo de estimación (sin datos de delito), para saber
 * cuánto vale la estimación en ciudades sin datos. Salida: src/lib/backtest.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { analyze } from '../src/lib/engine/analyze.ts'
import { buildNetwork, toXY } from '../src/lib/engine/network.ts'
import { kdeRisk, featureMatrix, estimatedRisk } from '../src/lib/engine/risk.ts'
import { placeCameras } from '../src/lib/engine/cameras.ts'
import { weightsFor } from '../src/lib/model-weights.ts'
import { parseCaba, filterCaba, bboxAround } from '../src/lib/caba-reader.ts'
import type { AnalysisParams } from '../src/lib/types.ts'
import { osmArea } from './osm-cache.ts'

const AREAS: [string, [number, number]][] = [
  ['palermo', [-58.4245, -34.5875]], ['flores', [-58.4633, -34.6286]], ['belgrano', [-58.456, -34.5627]],
  ['constitucion', [-58.3815, -34.6275]], ['mataderos', [-58.5023, -34.656]], ['villa-urquiza', [-58.487, -34.5737]],
  ['barracas', [-58.383, -34.646]], ['microcentro', [-58.374, -34.604]], ['saavedra', [-58.488, -34.553]],
  ['boedo', [-58.4185, -34.6305]], ['caballito', [-58.44, -34.6185]], ['villa-lugano', [-58.474, -34.676]],
  ['nunez', [-58.4605, -34.5465]], ['villa-crespo', [-58.4395, -34.5985]], ['liniers', [-58.5225, -34.639]],
]
const buf = readFileSync(new URL('../public/data/caba.bin', import.meta.url))
const caba = parseCaba(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const TYPES = ['robo', 'hurto', 'lesiones', 'amenazas', 'homicidios'] as ('robo' | 'hurto' | 'lesiones' | 'amenazas' | 'homicidios')[]

const rows: { area: string; datos: number; estimacion: number; azar: number }[] = []
for (const [name, c] of AREAS) {
  const params: AnalysisParams = { center: c, radius: 1000, cameras: 15, cameraRange: 120, patrols: 0, timeSlot: 'all', days: 'all', crimeTypes: TYPES, useCaba: true }
  const els = await osmArea(name, c, 1000)
  const inc = filterCaba(caba, { bbox: bboxAround(c, 1200), types: TYPES, timeSlot: 'all', days: 'all' })
  const r = analyze(els, params, inc, 'caba')
  const bt = r.stats.backtest!
  // modelo de estimación: elegir cámaras sin mirar delitos y evaluar con 2025
  const net = buildNetwork(els, c, 1000)
  const est = estimatedRisk(featureMatrix(net), weightsFor('all'), net.sampleX.length)
  const plan = placeCameras(net, est, 15, 120, 15)
  const test = kdeRisk(net, inc.filter((i) => i.recent).map((i) => { const [x, y] = toXY(net.proj, i.lng, i.lat); return { x, y, w: 1 } }))
  const tot = test.counts.reduce((a, b) => a + b, 0)
  let cov = 0
  for (let s = 0; s < test.counts.length; s++) if (plan.covered[s]) cov += test.counts[s]!
  rows.push({ area: name, datos: bt.coverage, estimacion: (cov / tot) * 100, azar: bt.randomCoverage })
  console.log(name.padEnd(14), `datos ${bt.coverage.toFixed(1)}%  estimación ${((cov / tot) * 100).toFixed(1)}%  azar ${bt.randomCoverage.toFixed(1)}%`)
}
const avg = (k: 'datos' | 'estimacion' | 'azar') => rows.reduce((a, r) => a + r[k], 0) / rows.length
const TEST = new Set(['caballito', 'villa-lugano', 'nunez', 'villa-crespo', 'liniers'])
const testRows = rows.filter((r) => TEST.has(r.area))
const avgT = (k: 'datos' | 'estimacion' | 'azar') => testRows.reduce((a, r) => a + r[k], 0) / testRows.length
const out = { validacion: { areas: testRows.length, datos: +avgT('datos').toFixed(1), estimacion: +avgT('estimacion').toFixed(1), azar: +avgT('azar').toFixed(1) }, cameras: 15, radius: 1000, range: 120, areas: rows.length, datos: +avg('datos').toFixed(1), estimacion: +avg('estimacion').toFixed(1), azar: +avg('azar').toFixed(1), rows }
console.log('\nPROMEDIO', out.datos, out.estimacion, out.azar)
writeFileSync(new URL('../src/lib/backtest.json', import.meta.url), JSON.stringify(out, null, 1))
