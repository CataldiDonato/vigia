/** Descarga de OSM con caché en disco (data/raw/osm) para scripts de prueba y calibración. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fetchOverpass, overpassQuery, type OsmElement } from '../src/lib/poi.ts'
import { bboxAround } from '../src/lib/caba-reader.ts'

const DIR = new URL('../data/raw/osm/', import.meta.url)

export async function osmArea(name: string, center: [number, number], radius: number): Promise<OsmElement[]> {
  mkdirSync(DIR, { recursive: true })
  const file = new URL(`${name}-${radius}.json`, DIR)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as OsmElement[]
  const [w, s, e, n] = bboxAround(center, radius + 250)
  const els = await fetchOverpass(overpassQuery([s, w, n, e]), {
    onAttempt: (ep, r) => console.log(`  overpass ${name}: ${ep} (ronda ${r + 1})`),
    fetchImpl: (url, init) => fetch(url, { ...init, headers: { 'User-Agent': 'vigia-calibracion/0.1' } }),
  })
  writeFileSync(file, JSON.stringify(els))
  return els
}
