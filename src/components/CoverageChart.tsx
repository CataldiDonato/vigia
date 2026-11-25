/** Curva de cobertura acumulada: cuánto riesgo cubren las primeras N cámaras. */
interface Props {
  curve: number[]
  selected: number
}

export function CoverageChart({ curve, selected }: Props) {
  if (curve.length < 2) return null
  const W = 320, H = 140, P = { l: 34, r: 8, t: 10, b: 24 }
  const maxY = Math.max(10, Math.ceil(Math.max(...curve) / 10) * 10)
  const x = (i: number) => P.l + (i / (curve.length - 1)) * (W - P.l - P.r)
  const y = (v: number) => H - P.b - (v / maxY) * (H - P.t - P.b)
  const path = curve.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const sel = Math.min(selected, curve.length) - 1
  const ticks = [0, maxY / 2, maxY]
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full print:max-w-sm" role="img" aria-label={`Con ${selected} cámaras se cubre el ${curve[sel]?.toFixed(0)} % del riesgo; con ${curve.length} cámaras, el ${curve[curve.length - 1]!.toFixed(0)} %.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" />
            <text x={P.l - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#64748b">{t}%</text>
          </g>
        ))}
        <path d={`${path}L${x(curve.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="#2563eb" opacity="0.08" />
        <path d={path} fill="none" stroke="#2563eb" strokeWidth="2" />
        {sel >= 0 && (
          <g>
            <line x1={x(sel)} x2={x(sel)} y1={y(0)} y2={y(curve[sel]!)} stroke="#1d4ed8" strokeDasharray="3 3" />
            <circle cx={x(sel)} cy={y(curve[sel]!)} r="4" fill="#1d4ed8" />
          </g>
        )}
        <text x={P.l} y={H - 6} fontSize="10" fill="#64748b">1</text>
        <text x={W - P.r} y={H - 6} fontSize="10" fill="#64748b" textAnchor="end">{curve.length} cámaras</text>
      </svg>
      <figcaption className="text-xs text-slate-500">
        Cada cámara extra aporta menos: conviene arrancar por las primeras de la lista.
      </figcaption>
    </figure>
  )
}
