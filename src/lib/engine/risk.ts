/**
 * Riesgo por muestra de calle.
 *
 * - Con datos reales (CABA o CSV propio): densidad de hechos por kernel gaussiano sobre la red.
 * - Sin datos: modelo de "atractores" — suma ponderada de la cercanía a lugares que concentran delito
 *   según la literatura + tipo de calle. Los pesos se calibran contra los hechos reales de CABA
 *   (scripts/calibrate.ts) y se escalan con la tasa SNIC del departamento.
 */
import { POI_CATEGORIES, STREET_CLASSES } from '../poi'
import type { Network } from './network'

/** Features de contexto (además de cada categoría de lugar y la clase de calle). */
export const CONTEXT_FEATURES = [
  { id: 'densidad', label: 'Densidad de lugares en 150 m' },
  { id: 'cerca_avenida', label: 'Cercanía a una avenida' },
  { id: 'esquina', label: 'Esquina concurrida (4+ calles)' },
  { id: 'estacion_lejos', label: 'Estación/parada en 250 m' },
] as const
export const N_POI = POI_CATEGORIES.length
export const N_CONTEXT = CONTEXT_FEATURES.length
export const N_FEATURES = N_POI + N_CONTEXT + STREET_CLASSES.length
export const POI_BANDWIDTH = 50
export const KDE_BANDWIDTH = 40

const TRANSIT = POI_CATEGORIES.findIndex((c) => c.id === 'transporte')

function addKernel(net: Network, F: Float32Array, x: number, y: number, h: number, col: number, w = 1) {
  const h2 = 2 * h * h
  const cut = h * 3
  net.sampleIndex.query(x, y, cut, (s) => {
    const d2 = (net.sampleX[s]! - x) ** 2 + (net.sampleY[s]! - y) ** 2
    if (d2 > cut * cut) return
    F[s * N_FEATURES + col] += w * Math.exp(-d2 / h2)
  })
}

/**
 * Matriz [muestra × feature]:
 *  - cercanía (kernel 50 m) a cada categoría de lugar, en raíz cuadrada (rendimientos decrecientes:
 *    el décimo comercio de la cuadra suma menos que el primero),
 *  - contexto: densidad de lugares a 150 m, cercanía a avenidas, esquinas de 4+ calles, transporte a 250 m,
 *  - clase de calle (one-hot).
 */
export function featureMatrix(net: Network): Float32Array {
  const n = net.sampleX.length
  const F = new Float32Array(n * N_FEATURES)
  const C = N_POI
  for (const p of net.pois) {
    addKernel(net, F, p.x, p.y, POI_BANDWIDTH, p.cat)
    addKernel(net, F, p.x, p.y, 150, C + 0)
    if (p.cat === TRANSIT) addKernel(net, F, p.x, p.y, 250, C + 3)
  }
  // avenidas: kernel desde cada muestra de avenida (clase 0)
  for (let s = 0; s < n; s++) {
    if (net.edgeCls[net.sampleEdge[s]!] === 0) addKernel(net, F, net.sampleX[s]!, net.sampleY[s]!, 60, C + 1, 0.25)
  }
  for (let v = 0; v < net.adj.length; v++) {
    if (net.adj[v]!.length >= 4) addKernel(net, F, net.nodeX[v]!, net.nodeY[v]!, 30, C + 2)
  }
  for (let s = 0; s < n; s++) {
    const row = s * N_FEATURES
    for (let f = 0; f < N_POI + N_CONTEXT; f++) F[row + f] = Math.sqrt(F[row + f]!)
    F[row + N_POI + N_CONTEXT + net.edgeCls[net.sampleEdge[s]!]!] = 1
  }
  return F
}

export function estimatedRisk(F: Float32Array, weights: number[], n: number): Float64Array {
  const r = new Float64Array(n)
  for (let s = 0; s < n; s++) {
    let v = 0
    for (let f = 0; f < N_FEATURES; f++) v += F[s * N_FEATURES + f]! * (weights[f] ?? 0)
    r[s] = Math.max(0, v)
  }
  return r
}

export interface LocalIncident {
  x: number
  y: number
  w: number
}

/**
 * KDE sobre las muestras de calle. Cada hecho reparte peso 1 entre las muestras cercanas
 * (normalizado), así el riesgo total ≈ cantidad de hechos y las unidades son "hechos".
 * Devuelve además el conteo crudo de hechos asignados a la muestra más cercana (≤ 60 m).
 */
export function kdeRisk(net: Network, incidents: LocalIncident[]): { risk: Float64Array; counts: Float64Array; used: number } {
  const n = net.sampleX.length
  const risk = new Float64Array(n)
  const counts = new Float64Array(n)
  const h2 = 2 * KDE_BANDWIDTH * KDE_BANDWIDTH
  const cut = KDE_BANDWIDTH * 3
  const idx: number[] = []
  const wts: number[] = []
  let used = 0
  for (const inc of incidents) {
    idx.length = 0
    wts.length = 0
    let sum = 0
    let best = -1, bd = 60 * 60
    net.sampleIndex.query(inc.x, inc.y, cut, (s) => {
      const d2 = (net.sampleX[s]! - inc.x) ** 2 + (net.sampleY[s]! - inc.y) ** 2
      if (d2 > cut * cut) return
      const w = Math.exp(-d2 / h2)
      idx.push(s); wts.push(w); sum += w
      if (d2 < bd) { bd = d2; best = s }
    })
    if (sum === 0) continue
    used += inc.w
    for (let k = 0; k < idx.length; k++) risk[idx[k]!] += (inc.w * wts[k]!) / sum
    if (best >= 0) counts[best] += inc.w
  }
  return { risk, counts, used }
}

/** Suaviza el riesgo en un radio (para detectar focos, no puntos sueltos). */
export function smooth(net: Network, risk: Float64Array, radius: number): Float64Array {
  const out = new Float64Array(risk.length)
  const r2 = radius * radius
  for (let s = 0; s < risk.length; s++) {
    let v = 0
    const x = net.sampleX[s]!, y = net.sampleY[s]!
    net.sampleIndex.query(x, y, radius, (t) => {
      if ((net.sampleX[t]! - x) ** 2 + (net.sampleY[t]! - y) ** 2 <= r2) v += risk[t]!
    })
    out[s] = v
  }
  return out
}

/** Porcentaje del riesgo total que concentra el 10 % de muestras más riesgosas. */
export function topShare(risk: Float64Array, frac = 0.1): number {
  const sorted = Float64Array.from(risk).sort().reverse()
  const total = sorted.reduce((a, b) => a + b, 0)
  if (!total) return 0
  let acc = 0
  const k = Math.max(1, Math.round(sorted.length * frac))
  for (let i = 0; i < k; i++) acc += sorted[i]!
  return (acc / total) * 100
}
