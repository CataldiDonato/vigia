/** Prueba rápida del motor en Node: npx tsx scripts/try.ts */
import { readFileSync } from 'node:fs'
import { analyze } from '../src/lib/engine/analyze.ts'
import { parseCaba, filterCaba, bboxAround } from '../src/lib/caba-reader.ts'
import type { AnalysisParams } from '../src/lib/types.ts'
import { osmArea } from './osm-cache.ts'

const buf = readFileSync(new URL('../public/data/caba.bin', import.meta.url))
const caba = parseCaba(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))

const base: Omit<AnalysisParams, 'center'> = {
  radius: 1200, cameras: 15, cameraRange: 120, patrols: 3, timeSlot: 'all', days: 'all',
  crimeTypes: ['robo', 'hurto', 'lesiones', 'amenazas', 'homicidios'], useCaba: true,
}

for (const [name, center, real] of [
  ['once', [-58.4053, -34.6089], true],
  ['venado-tuerto', [-61.9687, -33.7455], false],
] as const) {
  const t0 = Date.now()
  const els = await osmArea(name, [...center], base.radius)
  const t1 = Date.now()
  const params = { ...base, center: [...center] as [number, number] }
  const inc = real ? filterCaba(caba, { bbox: bboxAround(params.center, params.radius + 200), types: params.crimeTypes, timeSlot: 'all', days: 'all' }) : null
  const r = analyze(els, params, inc, real ? 'caba' : 'estimado')
  console.log(`\n== ${name}: osm ${els.length} elementos (${t1 - t0} ms), análisis ${Date.now() - t1} ms`, r.timings)
  console.log({ ...r.stats, coverageCurve: undefined })
  console.log('cámaras:', r.cameras.slice(0, 6).map((c) => `${c.id}. ${c.street} +${c.gain.toFixed(1)}%${c.incidents !== undefined ? ` (${c.incidents} hechos)` : ''}`))
  console.log('focos:', r.hotspots.slice(0, 5).map((h) => `${h.rank}. ${h.street} ${h.incidents ?? ''}`))
  console.log('patrullas:', r.patrols.map((p) => `${p.id}: ${p.lengthKm.toFixed(1)} km, ${p.minutes} min, ${p.stops.length} focos, base ${p.base.label}`))
  console.log('warnings', r.warnings, 'geo sizes', Object.fromEntries(Object.entries(r.geo).map(([k, v]) => [k, `${(v.length / 1024).toFixed(0)}KB`])))
}
