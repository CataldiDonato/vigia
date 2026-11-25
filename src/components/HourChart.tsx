/** Hechos por hora del día en el área: sirve para definir los turnos de patrullaje. */
interface Props {
  hourly: number[]
}

export function HourChart({ hourly }: Props) {
  const total = hourly.reduce((a, b) => a + b, 0)
  if (!total) return null
  const max = Math.max(...hourly)
  // ventana de 6 horas con más hechos (circular)
  let bestStart = 0, bestSum = -1
  for (let s = 0; s < 24; s++) {
    let sum = 0
    for (let k = 0; k < 6; k++) sum += hourly[(s + k) % 24]!
    if (sum > bestSum) { bestSum = sum; bestStart = s }
  }
  const inPeak = (h: number) => ((h - bestStart + 24) % 24) < 6
  const W = 320, H = 120, P = { l: 6, r: 6, t: 8, b: 20 }
  const bw = (W - P.l - P.r) / 24
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full print:max-w-sm" role="img"
        aria-label={`Hechos por hora. La franja de 6 horas con más hechos es de ${bestStart} a ${(bestStart + 6) % 24} h, con el ${((bestSum / total) * 100).toFixed(0)} % del total.`}>
        {hourly.map((v, h) => {
          const bh = (v / max) * (H - P.t - P.b)
          return (
            <rect key={h} x={P.l + h * bw + 1} y={H - P.b - bh} width={bw - 2} height={Math.max(0.5, bh)} rx="1.5"
              fill={inPeak(h) ? '#dc2626' : '#94a3b8'}>
              <title>{`${h}-${h + 1} h: ${Math.round(v).toLocaleString('es-AR')} hechos`}</title>
            </rect>
          )
        })}
        {[0, 6, 12, 18, 23].map((h) => (
          <text key={h} x={P.l + h * bw + bw / 2} y={H - 6} fontSize="10" fill="#64748b" textAnchor="middle">{h}h</text>
        ))}
      </svg>
      <figcaption className="text-sm text-slate-700">
        Entre las <strong>{bestStart} y las {(bestStart + 6) % 24} h</strong> pasa el <strong>{((bestSum / total) * 100).toFixed(0)} %</strong> de los hechos del área.
        Es la franja en la que más rinde tener móviles en la calle.
      </figcaption>
    </figure>
  )
}
