import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
type GeoJSONSource = maplibregl.GeoJSONSource
type MLMap = maplibregl.Map
// MapLibre 6 (ESM) carga su propio worker: Vite lo empaqueta como worker y nos da la URL
import mlWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
maplibregl.setWorkerUrl(mlWorkerUrl)
import 'maplibre-gl/dist/maplibre-gl.css'
import type { AnalysisResult, LngLat } from '../lib/types'
import { POI_CATEGORIES } from '../lib/poi'

export interface LayerToggles {
  streets: boolean
  hex: boolean
  incidents: boolean
  cameras: boolean
  patrols: boolean
  pois: boolean
}

interface Props {
  center: LngLat | null
  radius: number
  result: AnalysisResult | null
  layers: LayerToggles
  focus: { position: LngLat; zoom?: number; key: number } | null
  onPick: (lngLat: LngLat) => void
}

const STYLE = 'https://tiles.openfreemap.org/styles/liberty'
const EMPTY = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection
const RISK_RAMP = ['interpolate', ['linear'], ['get', 'r'], 0, '#cbd5e1', 0.5, '#fde68a', 0.8, '#f97316', 0.95, '#dc2626', 1, '#7f1d1d'] as const

function circlePolygon([lng, lat]: LngLat, radius: number): GeoJSON.Feature {
  const pts: LngLat[] = []
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2
    pts.push([lng + (Math.cos(a) * radius) / kx, lat + (Math.sin(a) * radius) / ky])
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } }
}

export function MapView({ center, radius, result, layers, focus, onPick }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<MLMap | null>(null)
  const ready = useRef(false)
  const pending = useRef<(() => void)[]>([])
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick

  const whenReady = (fn: () => void) => {
    if (ready.current) fn()
    else pending.current.push(fn)
  }

  useEffect(() => {
    if (!el.current) return
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE,
      center: [-64.2, -36.5],
      zoom: 3.6,
      pitch: 0,
      maxPitch: 75,
      attributionControl: { compact: true },
      // necesario para que el mapa salga al imprimir
      canvasContextAttributes: { preserveDrawingBuffer: true },
    })
    map.current = m
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right')

    m.on('load', () => {
      // el mapa base trae íconos de comercios/paradas que compiten con nuestras capas
      for (const l of m.getStyle().layers) {
        if (/poi|shield/.test(l.id)) m.setLayoutProperty(l.id, 'visibility', 'none')
      }
      const add = (id: string) => m.addSource(id, { type: 'geojson', data: EMPTY })
      ;['area', 'streets', 'hex', 'incidents', 'coverage', 'patrols', 'stops', 'hotspots', 'pois'].forEach(add)

      m.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#0f172a', 'line-width': 2, 'line-dasharray': [2, 2] } })
      m.addLayer({
        id: 'incidents-heat', type: 'heatmap', source: 'incidents', maxzoom: 18,
        paint: {
          'heatmap-weight': ['coalesce', ['get', 'w'], 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 12, 0.04, 15, 0.12, 17, 0.35],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 12, 5, 15, 12, 17, 24],
          'heatmap-opacity': 0.7,
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,255,255,0)', 0.2, '#fde68a', 0.45, '#fb923c', 0.7, '#ef4444', 1, '#7f1d1d'],
        },
      })
      m.addLayer({
        id: 'streets-risk', type: 'line', source: 'streets',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': RISK_RAMP as unknown as maplibregl.ExpressionSpecification,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, ['+', 1, ['*', 3, ['get', 'r']]], 17, ['+', 2, ['*', 9, ['get', 'r']]]],
          'line-opacity': 0.9,
        },
      })
      m.addLayer({
        id: 'hex-3d', type: 'fill-extrusion', source: 'hex',
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'v'], 0, '#fef3c7', 0.3, '#fdba74', 0.6, '#f97316', 0.85, '#dc2626', 1, '#7f1d1d'],
          'fill-extrusion-height': ['*', ['^', ['get', 'v'], 1.3], 380],
          'fill-extrusion-opacity': 0.78,
        },
      })
      m.addLayer({
        id: 'pois-dots', type: 'circle', source: 'pois', minzoom: 14,
        paint: {
          'circle-radius': 3.5,
          'circle-color': ['match', ['get', 'cat'], -1, '#1d4ed8', ...POI_CATEGORIES.flatMap((c, i) => [i, c.color]), '#64748b'] as unknown as maplibregl.ExpressionSpecification,
          'circle-stroke-color': '#fff', 'circle-stroke-width': 1,
        },
      })
      m.addLayer({
        id: 'coverage-lines', type: 'line', source: 'coverage', filter: ['==', ['geometry-type'], 'MultiLineString'],
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#2563eb', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3, 17, 10], 'line-opacity': 0.45 },
      })
      m.addLayer({
        id: 'patrol-lines', type: 'line', source: 'patrols',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2.5, 17, 6], 'line-dasharray': [1.5, 1] },
      })
      m.addLayer({
        id: 'patrol-stops', type: 'circle', source: 'stops',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'base'], 1], 8, 5],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
        },
      })
      m.addLayer({
        id: 'patrol-base-label', type: 'symbol', source: 'stops', filter: ['==', ['get', 'base'], 1],
        layout: { 'text-field': 'P', 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true },
        paint: { 'text-color': '#fff' },
      })
      m.addLayer({
        id: 'hotspots', type: 'circle', source: 'hotspots',
        paint: { 'circle-radius': 13, 'circle-color': 'rgba(220,38,38,0.12)', 'circle-stroke-color': '#dc2626', 'circle-stroke-width': 2 },
      })
      m.addLayer({
        id: 'cameras', type: 'circle', source: 'coverage', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 11, 'circle-color': '#1d4ed8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
      })
      m.addLayer({
        id: 'cameras-label', type: 'symbol', source: 'coverage', filter: ['==', ['geometry-type'], 'Point'],
        layout: { 'text-field': ['to-string', ['get', 'id']], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true },
        paint: { 'text-color': '#fff' },
      })

      m.on('click', (e) => {
        const hits = m.queryRenderedFeatures(e.point, { layers: ['cameras', 'hotspots', 'patrol-stops'] })
        if (hits.length) return
        const ll: LngLat = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]
        // no relanzar el análisis por un clic accidental: se confirma con un botón
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.textContent = 'Analizar esta zona'
        btn.className = 'min-h-10 rounded-md bg-blue-700 px-3 text-sm font-medium text-white'
        const popup = new maplibregl.Popup({ offset: 8, closeButton: true }).setLngLat(e.lngLat).setDOMContent(btn).addTo(m)
        btn.addEventListener('click', () => { popup.remove(); onPickRef.current(ll) })
        btn.focus()
      })
      for (const id of ['cameras', 'hotspots', 'patrol-stops']) {
        m.on('mouseenter', id, () => { m.getCanvas().style.cursor = 'pointer' })
        m.on('mouseleave', id, () => { m.getCanvas().style.cursor = '' })
      }
      m.on('click', 'cameras', (e) => {
        const f = e.features?.[0]
        if (!f) return
        new maplibregl.Popup({ offset: 12 }).setLngLat(e.lngLat).setHTML(`<strong>Cámara ${f.properties.id}</strong><br>${escapeHtml(String(f.properties.label ?? ''))}`).addTo(m)
      })
      m.on('click', 'hotspots', (e) => {
        const f = e.features?.[0]
        if (!f) return
        new maplibregl.Popup({ offset: 12 }).setLngLat(e.lngLat).setHTML(`<strong>Foco #${f.properties.rank}</strong><br>${escapeHtml(String(f.properties.street))}${f.properties.incidents != null ? `<br>${f.properties.incidents} hechos a menos de 100 m` : ''}`).addTo(m)
      })
      m.on('click', 'patrol-stops', (e) => {
        const f = e.features?.[0]
        if (!f) return
        new maplibregl.Popup({ offset: 12 }).setLngLat(e.lngLat).setHTML(`<strong>Móvil ${f.properties.patrol}</strong><br>${escapeHtml(String(f.properties.label))}`).addTo(m)
      })

      ready.current = true
      pending.current.splice(0).forEach((fn) => fn())
    })
    return () => { m.remove(); map.current = null; ready.current = false }
  }, [])

  // área
  useEffect(() => {
    whenReady(() => {
      const m = map.current!
      ;(m.getSource('area') as GeoJSONSource).setData(center ? { type: 'FeatureCollection', features: [circlePolygon(center, radius)] } : EMPTY)
    })
  }, [center, radius])

  // resultado
  useEffect(() => {
    whenReady(() => {
      const m = map.current!
      const set = (id: string, data: string | GeoJSON.FeatureCollection) =>
        (m.getSource(id) as GeoJSONSource).setData(typeof data === 'string' ? (JSON.parse(data) as GeoJSON.FeatureCollection) : data)
      if (!result) {
        ;['streets', 'hex', 'incidents', 'coverage', 'patrols', 'stops', 'hotspots', 'pois'].forEach((id) => set(id, EMPTY))
        return
      }
      set('streets', result.geo.streets)
      set('hex', result.geo.hex)
      set('incidents', result.geo.incidents)
      set('pois', result.geo.pois)
      const cov = JSON.parse(result.geo.coverage) as GeoJSON.FeatureCollection
      for (const f of cov.features) {
        if (f.geometry.type === 'Point') f.properties!.label = result.cameras.find((c) => c.id === f.properties!.id)?.street ?? ''
      }
      set('coverage', cov)
      set('patrols', {
        type: 'FeatureCollection',
        features: result.patrols.map((p) => ({ type: 'Feature', properties: { color: p.color, id: p.id }, geometry: { type: 'LineString', coordinates: p.path } })),
      })
      set('stops', {
        type: 'FeatureCollection',
        features: result.patrols.flatMap((p) => [
          { type: 'Feature' as const, properties: { color: p.color, base: 1, patrol: p.id, label: `Base: ${p.base.label}` }, geometry: { type: 'Point' as const, coordinates: p.base.position } },
          ...p.stops.map((s) => ({ type: 'Feature' as const, properties: { color: p.color, base: 0, patrol: p.id, label: s.street }, geometry: { type: 'Point' as const, coordinates: s.position } })),
        ]),
      })
      set('hotspots', {
        type: 'FeatureCollection',
        features: result.hotspots.map((h) => ({ type: 'Feature', properties: { rank: h.rank, street: h.street, incidents: h.incidents ?? null }, geometry: { type: 'Point', coordinates: h.position } })),
      })
    })
  }, [result])

  // capas visibles
  useEffect(() => {
    whenReady(() => {
      const m = map.current!
      const vis = (ids: string[], on: boolean) => ids.forEach((id) => m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'))
      vis(['streets-risk'], layers.streets)
      vis(['hex-3d'], layers.hex)
      vis(['incidents-heat'], layers.incidents)
      vis(['cameras', 'cameras-label', 'coverage-lines'], layers.cameras)
      vis(['patrol-lines', 'patrol-stops', 'patrol-base-label'], layers.patrols)
      vis(['pois-dots'], layers.pois)
      vis(['hotspots'], !layers.hex)
      // con columnas 3D se esconden los edificios para que no tapen
      if (m.getLayer('building-3d')) m.setLayoutProperty('building-3d', 'visibility', layers.hex ? 'none' : 'visible')
    })
  }, [layers])

  // mover cámara
  useEffect(() => {
    if (!focus) return
    whenReady(() => {
      map.current!.flyTo({ center: focus.position, zoom: focus.zoom ?? 16.5, pitch: 55, bearing: -15, duration: 1400, essential: false })
    })
  }, [focus])

  return (
    <div className="absolute inset-0">
      {/* maplibre pone position: relative al contenedor, por eso va dentro de un wrapper absoluto */}
      <div ref={el} className="h-full w-full" aria-label="Mapa" role="region" />
    </div>
  )
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
