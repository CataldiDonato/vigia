import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LayerToggles } from './components/MapView'

// MapLibre pesa ~800 KB: se carga aparte para que el panel aparezca enseguida
const MapView = lazy(() => import('./components/MapView').then((m) => ({ default: m.MapView })))
import { SearchBox } from './components/SearchBox'
import { SnicCard } from './components/SnicCard'
import { CoverageChart } from './components/CoverageChart'
import { HourChart } from './components/HourChart'
import { Results } from './components/Results'
import { Methodology } from './components/Methodology'
import { placeAt } from './lib/georef'
import { loadSnic, snicDepId } from './lib/snic'
import { inCaba } from './lib/caba-reader'
import { CRIME_TYPES, type CrimeTypeId } from './lib/caba-format'
import { parseIncidentsCsv, type ImportResult } from './lib/files'
import type { SnicFile } from './lib/snic-format'
import { TIME_SLOTS, type AnalysisParams, type AnalysisResult, type DaySet, type LngLat, type Place, type TimeSlot, type WorkerResponse } from './lib/types'

const EXAMPLES: { label: string; center: LngLat; real?: boolean }[] = [
  { label: 'Once, CABA', center: [-58.4053, -34.6089], real: true },
  { label: 'Palermo, CABA', center: [-58.4245, -34.5875], real: true },
  { label: 'Rosario centro', center: [-60.6393, -32.9468] },
  { label: 'Mar del Plata', center: [-57.5459, -38.0023] },
  { label: 'Venado Tuerto', center: [-61.9687, -33.7455] },
]

const DEFAULT_TYPES: CrimeTypeId[] = ['robo', 'hurto', 'lesiones', 'amenazas', 'homicidios']

interface Settings {
  radius: number
  cameras: number
  cameraRange: number
  patrols: number
  timeSlot: TimeSlot
  days: DaySet
  crimeTypes: CrimeTypeId[]
}

const DEFAULTS: Settings = { radius: 1500, cameras: 15, cameraRange: 120, patrols: 3, timeSlot: 'all', days: 'all', crimeTypes: DEFAULT_TYPES }

function readUrl(): { center: LngLat | null; settings: Settings } {
  const q = new URLSearchParams(location.search)
  const num = (k: string, d: number, min: number, max: number) => {
    const v = Number(q.get(k))
    return q.has(k) && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d
  }
  const lat = Number(q.get('lat')), lng = Number(q.get('lng'))
  const slot = q.get('franja') as TimeSlot | null
  const days = q.get('dias') as DaySet | null
  const types = q.get('tipos')?.split(',').filter((t): t is CrimeTypeId => CRIME_TYPES.some((c) => c.id === t))
  return {
    center: q.has('lat') && Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : null,
    settings: {
      radius: num('radio', DEFAULTS.radius, 300, 3000),
      cameras: num('camaras', DEFAULTS.cameras, 1, 60),
      cameraRange: num('alcance', DEFAULTS.cameraRange, 40, 250),
      patrols: num('moviles', DEFAULTS.patrols, 0, 8),
      timeSlot: slot && TIME_SLOTS.some((t) => t.id === slot) ? slot : DEFAULTS.timeSlot,
      days: days === 'habiles' || days === 'finde' ? days : 'all',
      crimeTypes: types?.length ? types : DEFAULTS.crimeTypes,
    },
  }
}

function writeUrl(center: LngLat | null, s: Settings) {
  const q = new URLSearchParams()
  if (center) { q.set('lat', center[1].toFixed(5)); q.set('lng', center[0].toFixed(5)) }
  if (s.radius !== DEFAULTS.radius) q.set('radio', String(s.radius))
  if (s.cameras !== DEFAULTS.cameras) q.set('camaras', String(s.cameras))
  if (s.cameraRange !== DEFAULTS.cameraRange) q.set('alcance', String(s.cameraRange))
  if (s.patrols !== DEFAULTS.patrols) q.set('moviles', String(s.patrols))
  if (s.timeSlot !== 'all') q.set('franja', s.timeSlot)
  if (s.days !== 'all') q.set('dias', s.days)
  if (s.crimeTypes.join() !== DEFAULTS.crimeTypes.join()) q.set('tipos', s.crimeTypes.join(','))
  const url = `${location.pathname}${q.size ? `?${q}` : ''}`
  history.replaceState(null, '', url)
}

export default function App() {
  const initial = useMemo(readUrl, [])
  const [place, setPlace] = useState<Place | null>(null)
  const [center, setCenter] = useState<LngLat | null>(initial.center)
  const [settings, setSettings] = useState<Settings>(initial.settings)
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [progress, setProgress] = useState<{ step: string; pct: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [snic, setSnic] = useState<SnicFile | null>(null)
  const [userData, setUserData] = useState<(ImportResult & { name: string }) | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [layers, setLayers] = useState<LayerToggles>({ streets: true, hex: false, incidents: false, cameras: true, patrols: true, pois: false })
  const [focus, setFocus] = useState<{ position: LngLat; zoom?: number; key: number } | null>(null)
  const worker = useRef<Worker | null>(null)
  const reqId = useRef(0)

  useEffect(() => {
    const w = new Worker(new URL('./worker/analysis.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data
      if (m.id !== reqId.current) return
      if (m.kind === 'progress') setProgress({ step: m.step, pct: m.pct })
      else if (m.kind === 'result') { setResult(m.result); setProgress(null); setError(null) }
      else { setError(m.message); setProgress(null) }
    }
    worker.current = w
    loadSnic().then(setSnic).catch((e: unknown) => setError(String(e)))
    return () => w.terminate()
  }, [])

  const goTo = useCallback(async (c: LngLat, label?: string, zoom = 14.6) => {
    setCenter(c)
    setFocus({ position: c, zoom, key: Date.now() })
    setError(null)
    try {
      setPlace(await placeAt(c, label))
    } catch (e) {
      setPlace(null)
      setResult(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // primer carga desde URL compartida
  useEffect(() => {
    if (initial.center) void goTo(initial.center)
  }, [initial, goTo])

  const cabaAvailable = !!center && inCaba(...center) && place?.provinciaId === '02'
  const params: AnalysisParams | null = useMemo(() => {
    if (!center || !place) return null
    return {
      center,
      radius: settings.radius,
      cameras: settings.cameras,
      cameraRange: settings.cameraRange,
      patrols: settings.patrols,
      timeSlot: settings.timeSlot,
      days: settings.days,
      crimeTypes: settings.crimeTypes,
      useCaba: cabaAvailable,
      userIncidents: userData?.incidents.filter((i) => {
        if (settings.timeSlot === 'all' || i.hour === undefined) return true
        const [h0, h1] = TIME_SLOTS.find((t) => t.id === settings.timeSlot)!.hours
        return i.hour >= h0 && i.hour < h1
      }),
    }
  }, [center, place, settings, cabaAvailable, userData])

  // correr el análisis (con un pequeño debounce para sliders)
  useEffect(() => {
    if (!params || !worker.current) return
    writeUrl(params.center, settings)
    const t = setTimeout(() => {
      const id = ++reqId.current
      setProgress({ step: 'Preparando', pct: 2 })
      worker.current!.postMessage({ kind: 'analyze', id, params })
    }, 350)
    return () => clearTimeout(t)
  }, [params, settings])

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }))
  const depId = snicDepId(place?.departamentoId)

  const onFile = async (f: File | undefined) => {
    setImportError(null)
    if (!f) return
    try {
      const r = parseIncidentsCsv(await f.text())
      setUserData({ ...r, name: f.name })
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e))
    }
  }

  const sourceBadge = result?.source === 'caba'
    ? { cls: 'bg-green-100 text-green-900 border-green-200', title: 'Datos reales', text: `Mapa del Delito de CABA 2024-2025: ${result.stats.incidents.toLocaleString('es-AR')} hechos en el área.` }
    : result?.source === 'usuario'
      ? { cls: 'bg-green-100 text-green-900 border-green-200', title: 'Datos propios', text: `${result.stats.incidents.toLocaleString('es-AR')} hechos de "${userData?.name}" dentro del área.` }
      : result
        ? { cls: 'bg-amber-50 text-amber-900 border-amber-200', title: 'Estimación', text: 'No hay delitos georreferenciados públicos para esta zona. El riesgo por cuadra se estima con los lugares de OpenStreetMap (modelo calibrado con datos reales de CABA) y el nivel general sale del SNIC.' }
        : null

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900 lg:h-dvh lg:flex-row print:block print:h-auto">
      {/* Mapa: arriba en mobile, a la derecha en desktop */}
      <div className="relative h-[55dvh] shrink-0 lg:order-2 lg:h-auto lg:flex-1 print:h-[120mm] print:break-inside-avoid">
        <Suspense fallback={<div className="absolute inset-0 animate-pulse bg-slate-200 motion-reduce:animate-none" aria-label="Cargando mapa" />}>
          <MapView center={center} radius={settings.radius} result={result} layers={layers} focus={focus} onPick={(c) => void goTo(c, undefined, 15)} />
        </Suspense>
        {progress && (
          <div className="pointer-events-none absolute inset-x-3 top-3 mx-auto max-w-md rounded-lg bg-white/95 p-3 shadow-lg" role="status" aria-live="polite">
            <div className="mb-1 flex justify-between text-sm"><span>{progress.step}…</span><span className="tabular-nums text-slate-500">{progress.pct} %</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-blue-600 transition-[width] duration-300" style={{ width: `${progress.pct}%` }} />
            </div>
          </div>
        )}
        {!center && (
          <div className="pointer-events-none absolute inset-x-3 bottom-8 mx-auto max-w-sm rounded-lg bg-white/95 p-3 text-center text-sm shadow-lg">
            Buscá un lugar o tocá el mapa para elegir el centro del área.
          </div>
        )}
        <LayerSwitch layers={layers} setLayers={setLayers} hasIncidents={result?.source !== 'estimado' && !!result} />
      </div>

      <aside className="w-full shrink-0 lg:order-1 lg:h-full lg:w-[420px] lg:overflow-y-auto lg:border-r lg:border-slate-200 print:w-full print:overflow-visible">
        <header className="border-b border-slate-200 bg-white px-4 py-3">
          <h1 className="text-lg font-bold tracking-tight">Vigía <span className="font-normal text-slate-500">· cámaras y patrullajes</span></h1>
          <p className="text-xs text-slate-500">Dónde poner cámaras y por dónde patrullar, con datos públicos de delito de la Argentina.</p>
        </header>

        <div className="space-y-4 p-4">
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <SearchBox onSelect={(s) => void goTo(s.center, s.label, s.kind === 'direccion' ? 15.5 : 14.6)} />
            {!place && (
              <div>
                <p className="mb-2 text-xs text-slate-500">O probá con un ejemplo:</p>
                <div className="flex flex-wrap gap-2">
                  {EXAMPLES.map((e) => (
                    <button key={e.label} type="button" onClick={() => void goTo(e.center, e.label)}
                      className="min-h-9 rounded-full border border-slate-300 bg-white px-3 text-sm text-slate-700 hover:border-blue-600 hover:text-blue-700">
                      {e.label}{e.real && <span className="ml-1 text-xs text-green-700">· datos reales</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {place && (
              <p className="text-sm text-slate-600">
                <span className="font-medium text-slate-900">{place.label}</span>
                {place.departamento && place.departamento !== place.label ? ` · ${place.departamento}` : ''} · {place.provincia}
              </p>
            )}
            <Range label="Radio del área" value={settings.radius} min={300} max={3000} step={100} unit="m" onChange={(v) => set('radius', v)}
              hint="Más grande = más lento. 1-2 km cubre el centro de una ciudad mediana." />
          </section>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
          )}

          {sourceBadge && (
            <div className={`rounded-lg border p-3 text-sm ${sourceBadge.cls}`}>
              <strong>{sourceBadge.title}.</strong> {sourceBadge.text}
            </div>
          )}

          {place && (
            <Section title="Nivel de delito del departamento">
              {snic ? <SnicCard snic={snic} depId={depId} provId={place.provinciaId} depName={place.departamento} /> : <div className="h-40 animate-pulse rounded bg-slate-100 motion-reduce:animate-none" />}
            </Section>
          )}

          {place && (
            <Section title="Parámetros" printHide>
              <div className="space-y-4">
                <Range label="Cámaras a instalar" value={settings.cameras} min={1} max={60} step={1} onChange={(v) => set('cameras', v)} />
                <Range label="Alcance útil de cada cámara" value={settings.cameraRange} min={40} max={250} step={10} unit="m"
                  hint="Hasta dónde se reconoce una persona o una patente. Domo PTZ: 100-150 m; fija: 40-80 m." onChange={(v) => set('cameraRange', v)} />
                <Range label="Móviles de patrullaje" value={settings.patrols} min={0} max={8} step={1} onChange={(v) => set('patrols', v)} />
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">Franja horaria</legend>
                  <div className="flex flex-wrap gap-2">
                    {TIME_SLOTS.map((t) => (
                      <Chip key={t.id} on={settings.timeSlot === t.id} onClick={() => set('timeSlot', t.id)}>{t.label}</Chip>
                    ))}
                  </div>
                </fieldset>
                {cabaAvailable && !userData && (
                  <>
                    <fieldset>
                      <legend className="mb-1 text-sm font-medium text-slate-700">Días</legend>
                      <div className="flex flex-wrap gap-2">
                        {([['all', 'Todos'], ['habiles', 'Lunes a viernes'], ['finde', 'Fin de semana']] as const).map(([id, l]) => (
                          <Chip key={id} on={settings.days === id} onClick={() => set('days', id)}>{l}</Chip>
                        ))}
                      </div>
                    </fieldset>
                    <fieldset>
                      <legend className="mb-1 text-sm font-medium text-slate-700">Delitos a considerar</legend>
                      <div className="flex flex-wrap gap-2">
                        {CRIME_TYPES.map((t) => {
                          const on = settings.crimeTypes.includes(t.id)
                          return (
                            <Chip key={t.id} on={on} onClick={() => {
                              const next = on ? settings.crimeTypes.filter((x) => x !== t.id) : [...settings.crimeTypes, t.id]
                              if (next.length) set('crimeTypes', next)
                            }}>{t.label}</Chip>
                          )
                        })}
                      </div>
                    </fieldset>
                  </>
                )}
                <div className="rounded-lg border border-dashed border-slate-300 p-3">
                  <label className="block text-sm font-medium text-slate-700" htmlFor="csv">¿Tenés tus propios datos de delitos?</label>
                  <p className="mb-2 text-xs text-slate-500">Subí un CSV con columnas <code>latitud</code> y <code>longitud</code> (opcional: <code>hora</code>, <code>cantidad</code>). Se procesa en tu navegador, no se sube a ningún servidor. <a className="text-blue-700 underline" href={`${import.meta.env.BASE_URL}ejemplo-hechos.csv`} download>Bajar un CSV de ejemplo</a>.</p>
                  <input id="csv" type="file" accept=".csv,text/csv" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-sm file:text-white"
                    onChange={(e) => void onFile(e.target.files?.[0])} />
                  {importError && <p role="alert" className="mt-2 text-sm text-red-700">{importError}</p>}
                  {userData && (
                    <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                      <span>{userData.incidents.length.toLocaleString('es-AR')} hechos cargados{userData.skipped ? ` (${userData.skipped} filas sin coordenadas válidas)` : ''}.</span>
                      <button type="button" className="min-h-11 rounded-md px-2 text-blue-700 underline" onClick={() => setUserData(null)}>Quitar</button>
                    </div>
                  )}
                </div>
              </div>
            </Section>
          )}

          {result && (
            <>
              {result.warnings.map((w) => (
                <div key={w} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{w}</div>
              ))}
              <Section title="Cobertura de las cámaras">
                <p className="mb-2 text-sm text-slate-700">
                  Con <strong>{result.cameras.length} cámaras</strong> se cubre el <strong className="tabular-nums">{result.stats.cameraCoverage.toFixed(1)} %</strong> del
                  {result.source === 'estimado' ? ' riesgo estimado' : ' delito registrado'} del área. El 10 % de las cuadras más complicadas concentra el {result.stats.top10Share.toFixed(0)} %.
                </p>
                <CoverageChart curve={result.stats.coverageCurve} selected={result.cameras.length} />
                {result.stats.backtest && (
                  <div className="mt-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
                    <strong>Prueba con el pasado.</strong> Elegimos {result.cameras.length} cámaras usando sólo los hechos de {result.stats.backtest.trainYear} y
                    las evaluamos contra lo que pasó en {result.stats.backtest.testYear}. Habrían cubierto el <strong className="tabular-nums">{result.stats.backtest.coverage.toFixed(1)} %</strong> de
                    los {result.stats.backtest.testIncidents.toLocaleString('es-AR')} hechos del área, contra el {result.stats.backtest.randomCoverage.toFixed(1)} % de la misma cantidad de cámaras puestas en esquinas al azar
                    ({(result.stats.backtest.coverage / Math.max(0.1, result.stats.backtest.randomCoverage)).toFixed(1)} veces más).
                  </div>
                )}
              </Section>
              {result.stats.hourly && (
                <Section title="¿A qué hora pasan los hechos?">
                  <HourChart hourly={result.stats.hourly} />
                </Section>
              )}
              <Results result={result} placeName={place?.label ?? 'area'} onFocus={(p) => setFocus({ position: p, zoom: 17.2, key: Date.now() })} />
            </>
          )}

          <Methodology />
        </div>
      </aside>
    </div>
  )
}

function Section({ title, children, printHide }: { title: string; children: React.ReactNode; printHide?: boolean }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-4 print:break-inside-avoid ${printHide ? 'print:hidden' : ''}`}>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {children}
    </section>
  )
}

function Range(props: { label: string; value: number; min: number; max: number; step: number; unit?: string; hint?: string; onChange: (v: number) => void }) {
  const id = `r-${props.label.replace(/\W+/g, '-')}`
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium text-slate-700">{props.label}</label>
        <output htmlFor={id} className="text-sm font-semibold tabular-nums">{props.value.toLocaleString('es-AR')}{props.unit ? ` ${props.unit}` : ''}</output>
      </div>
      <input id={id} type="range" min={props.min} max={props.max} step={props.step} value={props.value}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
        className="h-11 w-full accent-blue-600" onChange={(e) => props.onChange(Number(e.target.value))} />
      {props.hint && <p id={`${id}-hint`} className="text-xs text-slate-500">{props.hint}</p>}
    </div>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`min-h-9 rounded-full border px-3 text-sm transition-colors ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'}`}>
      {children}
    </button>
  )
}

function LayerSwitch({ layers, setLayers, hasIncidents }: { layers: LayerToggles; setLayers: (f: (l: LayerToggles) => LayerToggles) => void; hasIncidents: boolean }) {
  const items: [keyof LayerToggles, string][] = [
    ['streets', 'Calles por riesgo'],
    ['hex', 'Columnas 3D'],
    ...(hasIncidents ? [['incidents', 'Mapa de calor'] as [keyof LayerToggles, string]] : []),
    ['cameras', 'Cámaras'],
    ['patrols', 'Patrullajes'],
    ['pois', 'Lugares (OSM)'],
  ]
  return (
    <details className="absolute bottom-8 left-3 rounded-lg bg-white/95 text-sm shadow-lg print:hidden" open={typeof matchMedia !== 'undefined' && matchMedia('(min-width: 1024px)').matches}>
      <summary className="cursor-pointer px-3 py-2 font-medium">Capas</summary>
      <div className="space-y-1 px-3 pb-3">
        {items.map(([k, l]) => (
          <label key={k} className="flex min-h-8 items-center gap-2">
            <input type="checkbox" className="size-4 accent-blue-600" checked={layers[k]} onChange={(e) => setLayers((s) => ({ ...s, [k]: e.target.checked }))} />
            {l}
          </label>
        ))}
      </div>
    </details>
  )
}
