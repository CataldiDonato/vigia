import type { SnicFile, SnicKey } from '../lib/snic-format'
import { rate } from '../lib/snic-format'

interface Props {
  snic: SnicFile
  depId: string | undefined
  provId: string
  depName?: string
}

const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const fmt1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 })

const ROWS: { key: SnicKey; label: string }[] = [
  { key: 'total', label: 'Delitos (total)' },
  { key: 'violentos', label: 'Delitos violentos' },
  { key: 'robos', label: 'Robos' },
  { key: 'hurtos', label: 'Hurtos' },
  { key: 'homicidios', label: 'Homicidios dolosos' },
  { key: 'lesiones', label: 'Lesiones dolosas' },
  { key: 'amenazas', label: 'Amenazas' },
  { key: 'abusos', label: 'Abusos sexuales' },
  { key: 'drogas', label: 'Venta de drogas' },
  { key: 'armas', label: 'Armas ilegales' },
]

function rankText(p: number, what: string) {
  if (p >= 99) return `Está entre los departamentos con más ${what} del país.`
  if (p <= 1) return `Está entre los departamentos con menos ${what} del país.`
  return `En ${what} supera al ${p} % de los departamentos del país.`
}

function level(p: number | undefined): { text: string; cls: string } {
  if (p === undefined) return { text: '—', cls: 'bg-slate-100 text-slate-600' }
  if (p >= 80) return { text: 'Muy alto', cls: 'bg-red-100 text-red-800' }
  if (p >= 60) return { text: 'Alto', cls: 'bg-orange-100 text-orange-800' }
  if (p >= 40) return { text: 'Medio', cls: 'bg-amber-100 text-amber-800' }
  if (p >= 20) return { text: 'Bajo', cls: 'bg-lime-100 text-lime-800' }
  return { text: 'Muy bajo', cls: 'bg-green-100 text-green-800' }
}

export function SnicCard({ snic, depId, provId, depName }: Props) {
  const dep = depId ? snic.deps[depId] : undefined
  const [prev, last] = snic.years as [number, number]
  const prov = snic.provinces[provId]
  const nat = snic.national
  if (!dep) {
    return (
      <p className="text-sm text-slate-600">
        El SNIC no tiene datos publicados para {depName ?? 'este departamento'}.
        {prov && <> Como referencia, {prov.name} registró {fmt1.format(rate(prov.years[last]!.total, prov.pop))} delitos cada 100.000 habitantes en {last}.</>}
      </p>
    )
  }
  const total = dep.years[last]!.total
  const totalPrev = dep.years[prev]!.total
  const change = totalPrev ? ((total - totalPrev) / totalPrev) * 100 : 0
  const lv = level(dep.pct.total)
  const lvv = level(dep.pct.violentos)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-slate-900">{dep.name}, {dep.prov}</div>
          <div className="text-xs text-slate-500">{fmt.format(dep.pop)} habitantes (estimado) · año {last}</div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${lv.cls}`}>Delito en general: {lv.text.toLowerCase()}</span>
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${lvv.cls}`}>Delito violento: {lvv.text.toLowerCase()}</span>
        </div>
      </div>
      <p className="text-sm text-slate-700">
        <strong className="tabular-nums">{fmt.format(total)}</strong> delitos denunciados en {last} (
        <span className={change > 0 ? 'text-red-700' : 'text-green-700'}>{change > 0 ? '+' : ''}{fmt1.format(change)} %</span> vs {prev}).
        {rankText(dep.pct.total ?? 0, 'delitos en general')} {rankText(dep.pct.violentos ?? 0, 'delitos violentos (robos, homicidios, lesiones y abusos)')}
      </p>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full min-w-[320px] text-xs">
          <caption className="sr-only">Tasas cada 100.000 habitantes</caption>
          <thead>
            <tr className="text-left text-slate-500">
              <th scope="col" className="px-1 py-1 font-medium">Cada 100 mil hab.</th>
              <th scope="col" className="px-1 py-1 text-right font-medium">Depto.</th>
              <th scope="col" className="px-1 py-1 text-right font-medium">Prov.</th>
              <th scope="col" className="px-1 py-1 text-right font-medium">País</th>
              <th scope="col" className="px-1 py-1 text-right font-medium">Nivel</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => {
              const v = rate(dep.years[last]![r.key], dep.pop)
              const pv = prov ? rate(prov.years[last]![r.key], prov.pop) : NaN
              const nv = rate(nat.years[last]![r.key], nat.pop)
              const l = level(dep.pct[r.key])
              return (
                <tr key={r.key} className="border-t border-slate-100">
                  <th scope="row" className="px-1 py-1 text-left font-normal text-slate-700">{r.label}</th>
                  <td className={`px-1 py-1 text-right tabular-nums font-semibold ${v > nv * 1.2 ? 'text-red-700' : 'text-slate-900'}`}>{fmt1.format(v)}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-slate-600">{Number.isNaN(pv) ? '—' : fmt1.format(pv)}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-slate-600">{fmt1.format(nv)}</td>
                  <td className="px-1 py-1 text-right"><span className={`whitespace-nowrap rounded px-1.5 py-0.5 ${l.cls}`}>{l.text}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] leading-snug text-slate-500">
        Fuente: SNIC, Ministerio de Seguridad de la Nación. Son hechos denunciados: donde se denuncia menos, la cifra real es mayor.
      </p>
    </div>
  )
}
