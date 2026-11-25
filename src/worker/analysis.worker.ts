/// <reference lib="webworker" />
import { analyze } from '../lib/engine/analyze'
import { fetchOverpass, overpassQuery, type OsmElement } from '../lib/poi'
import { bboxAround, filterCaba, inCaba, parseCaba, type CabaData } from '../lib/caba-reader'
import type { WorkerRequest, WorkerResponse } from '../lib/types'
import { cacheGet, cachePut } from './osm-cache'

declare const self: DedicatedWorkerGlobalScope

const osmCache = new Map<string, OsmElement[]>()
let cabaPromise: Promise<CabaData> | null = null

function loadCaba(): Promise<CabaData> {
  cabaPromise ??= fetch(`${import.meta.env.BASE_URL}data/caba.bin`)
    .then((r) => {
      if (!r.ok) throw new Error('No se pudieron cargar los datos del Mapa del Delito')
      return r.arrayBuffer()
    })
    .then(parseCaba)
  cabaPromise.catch(() => { cabaPromise = null })
  return cabaPromise
}

const post = (m: WorkerResponse) => self.postMessage(m)

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data
  if (req.kind !== 'analyze') return
  const { id, params } = req
  const progress = (step: string, pct: number) => post({ kind: 'progress', id, step, pct })
  try {
    // OSM: redondeamos el centro para reutilizar la descarga si sólo cambian otros parámetros
    const key = `${params.center[0].toFixed(4)},${params.center[1].toFixed(4)},${params.radius}`
    let els = osmCache.get(key) ?? (await cacheGet(key)) ?? undefined
    if (!els) {
      progress('Descargando calles y lugares de OpenStreetMap (puede tardar hasta un minuto)', 5)
      const [w, s, e, n] = bboxAround(params.center, params.radius + 250)
      let attempts = 0
      const t0 = Date.now()
      const tick = setInterval(() => {
        const secs = Math.round((Date.now() - t0) / 1000)
        progress(`Descargando de OpenStreetMap · ${secs} s${attempts > 1 ? ` · ${attempts} servidores consultados` : ''}`, Math.min(28, 5 + secs / 4))
      }, 1000)
      try {
        els = await fetchOverpass(overpassQuery([s, w, n, e]), { onAttempt: () => { attempts++ } })
      } finally {
        clearInterval(tick)
      }
      void cachePut(key, els)
    }
    osmCache.set(key, els)

    let incidents: { lng: number; lat: number; w: number; hour?: number; recent?: boolean }[] | null = null
    let source: 'caba' | 'usuario' | 'estimado' = 'estimado'
    if (params.userIncidents?.length) {
      incidents = params.userIncidents.map((u) => ({ lng: u.lng, lat: u.lat, w: u.weight, hour: u.hour }))
      source = 'usuario'
    } else if (params.useCaba && inCaba(...params.center)) {
      progress('Cargando el Mapa del Delito de CABA', 30)
      const caba = await loadCaba()
      incidents = filterCaba(caba, {
        bbox: bboxAround(params.center, params.radius + 200),
        types: params.crimeTypes,
        timeSlot: params.timeSlot,
        days: params.days,
      })
      source = 'caba'
    }

    const result = analyze(els, params, incidents, source, progress)
    post({ kind: 'result', id, result })
  } catch (e) {
    post({ kind: 'error', id, message: e instanceof Error ? e.message : String(e) })
  }
}
