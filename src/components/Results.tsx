import { useState } from 'react'
import type { AnalysisResult, LngLat } from '../lib/types'
import { exportCamerasCsv, exportGeoJson, slugify } from '../lib/files'

interface Props {
  result: AnalysisResult
  placeName: string
  onFocus: (p: LngLat) => void
}

type Tab = 'camaras' | 'patrullas' | 'focos'

export function Results({ result, placeName, onFocus }: Props) {
  const [tab, setTab] = useState<Tab>('camaras')
  const real = result.source !== 'estimado'
  const slug = slugify(placeName)
  const tabs: [Tab, string][] = [['camaras', `Cámaras (${result.cameras.length})`], ['patrullas', `Patrullajes (${result.patrols.length})`], ['focos', 'Focos']]
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div role="tablist" aria-label="Resultados" className="flex border-b border-slate-200">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`}
            className={`min-h-11 flex-1 px-2 text-sm font-medium ${tab === id ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-600'}`}
            onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      <div className="p-4">
        {tab === 'camaras' && (
          <div role="tabpanel" id="panel-camaras" aria-labelledby="tab-camaras">
            <p className="mb-3 text-xs text-slate-500">En orden de prioridad: si el presupuesto alcanza para pocas, poné las primeras. Tocá una para verla en el mapa. En cruces grandes o sobre avenidas se sugiere un domo PTZ, que gira para cubrir todas las calles.</p>
            <ol className="divide-y divide-slate-100">
              {result.cameras.map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => onFocus(c.position)}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-blue-700 text-xs font-bold text-white">{c.id}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.street}</span>
                      <span className="block text-xs text-slate-500">
                        {c.kind === 'domo' ? 'Domo PTZ' : 'Cámara fija'} · +{c.gain.toFixed(1)} % de cobertura{real && c.incidents !== undefined ? ` · ${c.incidents.toLocaleString('es-AR')} hechos en su campo visual` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {result.cameras.length === 0 && <p className="text-sm text-slate-600">No hay esquinas candidatas en el área.</p>}
          </div>
        )}

        {tab === 'patrullas' && (
          <div role="tabpanel" id="panel-patrullas" aria-labelledby="tab-patrullas" className="space-y-4">
            {result.patrols.length === 0 && <p className="text-sm text-slate-600">Elegí al menos un móvil en Parámetros.</p>}
            {result.patrols.map((p) => (
              <article key={p.id} className="rounded-lg border border-slate-200 p-3">
                <header className="mb-2 flex items-center gap-2">
                  <span className="size-3 rounded-full" style={{ background: p.color }} aria-hidden="true" />
                  <h3 className="text-sm font-semibold">Móvil {p.id}</h3>
                  <span className="ml-auto text-xs tabular-nums text-slate-500">{p.lengthKm.toFixed(1)} km · ~{p.minutes} min por vuelta</span>
                </header>
                <p className="mb-2 text-xs text-slate-600">Sale de <strong>{p.base.label}</strong>. Cubre el {p.riskShare.toFixed(0)} % del riesgo de los focos.</p>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {p.stops.map((s, i) => (
                    <li key={i}>
                      <button type="button" className="min-h-8 text-left underline-offset-2 hover:underline" onClick={() => onFocus(s.position)}>{s.street}</button>
                    </li>
                  ))}
                </ol>
              </article>
            ))}
            <p className="text-xs text-slate-500">Recorrido circular orientativo a ~18 km/h con 3 min de parada en cada foco. No contempla el sentido de las calles: ajustalo con quien conoce la zona.</p>
          </div>
        )}

        {tab === 'focos' && (
          <div role="tabpanel" id="panel-focos" aria-labelledby="tab-focos">
            <p className="mb-3 text-xs text-slate-500">
              {real ? 'Puntos con más hechos registrados alrededor (radio 100 m).' : 'Puntos con más riesgo estimado según los lugares que los rodean.'}
            </p>
            <ol className="divide-y divide-slate-100">
              {result.hotspots.map((h) => (
                <li key={h.rank}>
                  <button type="button" className="flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => onFocus(h.position)}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-red-600 text-xs font-bold text-red-700">{h.rank}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{h.street}</span>
                      <span className="mt-1 block h-1.5 rounded-full bg-slate-100">
                        <span className="block h-full rounded-full bg-red-500" style={{ width: `${Math.max(4, h.risk * 100)}%` }} />
                      </span>
                    </span>
                    {h.incidents !== undefined && <span className="text-xs tabular-nums text-slate-600">{h.incidents.toLocaleString('es-AR')} hechos</span>}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
        <button type="button" className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white" onClick={() => exportCamerasCsv(result, slug)}>Descargar cámaras (CSV)</button>
        <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-medium" onClick={() => exportGeoJson(result, slug)}>Todo en GeoJSON</button>
        <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-medium" onClick={() => window.print()}>Imprimir</button>
      </div>
    </section>
  )
}
