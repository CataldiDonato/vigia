/**
 * Orquesta el análisis completo de un área. Es código puro (sin DOM): corre en el Web Worker del
 * navegador y también en Node para la calibración.
 */
import type { OsmElement } from '../poi'
import type { AnalysisParams, AnalysisResult, Hotspot, RiskSource, LngLat } from '../types'
import { buildNetwork, sampleLabel, nodeLabel, toLngLat, toXY, type Network } from './network'
import { featureMatrix, estimatedRisk, kdeRisk, smooth, topShare, type LocalIncident } from './risk'
import { placeCameras } from './cameras'
import { planPatrols, pickHotspots, PATROL_COLORS } from './patrols'
import { weightsFor } from '../model-weights'

export interface IncidentInput {
  lng: number
  lat: number
  w: number
  hour?: number
  /** true = hecho del último año (para la prueba con el pasado) */
  recent?: boolean
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export function analyze(
  elements: OsmElement[],
  params: AnalysisParams,
  incidents: IncidentInput[] | null,
  source: RiskSource,
  progress: (step: string, pct: number) => void = () => {},
): AnalysisResult {
  const timings: Record<string, number> = {}
  const warnings: string[] = []
  let t = now()
  const lap = (k: string) => { const n = now(); timings[k] = Math.round(n - t); t = n }

  progress('Armando la red de calles', 40)
  const net = buildNetwork(elements, params.center, params.radius)
  lap('red')
  const nS = net.sampleX.length
  if (nS === 0) throw new Error('No hay calles mapeadas en OpenStreetMap dentro del área. Probá con un radio mayor o con otro punto.')

  progress('Calculando el riesgo de cada cuadra', 55)
  let risk: Float64Array
  let counts: Float64Array | null = null
  let hourly: number[] | undefined
  let used = 0
  if (incidents && incidents.length) {
    const local: LocalIncident[] = []
    const hours = new Array<number>(24).fill(0)
    let withHour = 0
    for (const i of incidents) {
      const [x, y] = toXY(net.proj, i.lng, i.lat)
      if (x * x + y * y <= (params.radius + 150) ** 2) local.push({ x, y, w: i.w })
      if (i.hour !== undefined && i.hour >= 0 && i.hour < 24 && x * x + y * y <= params.radius ** 2) { hours[i.hour] += i.w; withHour += i.w }
    }
    if (withHour >= 50) hourly = hours
    const k = kdeRisk(net, local)
    risk = k.risk; counts = k.counts; used = k.used
    if (used < 30) warnings.push(`Hay pocos hechos en el área (${Math.round(used)}); los resultados son poco robustos.`)
  } else {
    const F = featureMatrix(net)
    risk = estimatedRisk(F, weightsFor(params.timeSlot), nS)
    if (net.pois.length < 10) warnings.push('OpenStreetMap tiene muy pocos comercios/lugares cargados en esta zona: la estimación se apoya casi sólo en el tipo de calle.')
  }
  lap('riesgo')

  progress('Eligiendo dónde poner las cámaras', 70)
  const plan = placeCameras(net, risk, params.cameras, params.cameraRange)
  lap('camaras')
  const total = risk.reduce((a, b) => a + b, 0) || 1
  let covRisk = 0
  for (let s = 0; s < nS; s++) if (plan.covered[s]) covRisk += risk[s]!

  let backtest: AnalysisResult['stats']['backtest']
  if (source === 'caba' && incidents) {
    progress('Probando las cámaras contra el año siguiente', 78)
    backtest = runBacktest(net, incidents, params, plan.views)
    lap('backtest')
  }

  progress('Armando recorridos de patrullaje', 82)
  const sm = smooth(net, risk, 100)
  const patrols = planPatrols(net, sm, params.patrols)
  lap('patrullas')

  const hsPick = pickHotspots(net, sm, 10, 250)
  const incidentsNear = (x: number, y: number, r: number) => {
    if (!counts) return undefined
    let c = 0
    net.sampleIndex.query(x, y, r, (s) => {
      if ((net.sampleX[s]! - x) ** 2 + (net.sampleY[s]! - y) ** 2 <= r * r) c += counts![s]!
    })
    return Math.round(c)
  }
  const maxSm = hsPick[0]?.risk ?? 1
  const hotspots: Hotspot[] = hsPick.map((h, i) => ({
    position: toLngLat(net.proj, net.sampleX[h.sample]!, net.sampleY[h.sample]!),
    street: sampleLabel(net, h.sample),
    risk: h.risk / maxSm,
    incidents: incidentsNear(net.sampleX[h.sample]!, net.sampleY[h.sample]!, 100),
    rank: i + 1,
  }))

  progress('Preparando el mapa', 92)
  const cameras = plan.nodes.map((n, i) => {
    let inc: number | undefined
    if (counts) { inc = 0; for (const s of plan.views.get(n)!) inc += counts[s]! ; inc = Math.round(inc) }
    return {
      id: i + 1,
      position: toLngLat(net.proj, net.nodeX[n]!, net.nodeY[n]!),
      street: nodeLabel(net, n),
      gain: plan.gains[i] ?? 0,
      incidents: inc,
      kind: (net.adj[n]!.length >= 4 || net.adjEdge[n]!.some((e) => net.edgeCls[e] === 0) ? 'domo' : 'fija') as 'domo' | 'fija',
    }
  })

  const geo = {
    streets: JSON.stringify(streetsGeo(net, risk)),
    coverage: JSON.stringify(coverageGeo(net, plan.nodes, plan.views)),
    hex: JSON.stringify(hexGeo(net, risk, 90)),
    incidents: JSON.stringify(incidentsGeo(incidents, net, params.radius)),
    pois: JSON.stringify({
      type: 'FeatureCollection',
      features: [
        ...net.pois.map((p) => ({ type: 'Feature', properties: { cat: p.cat, name: p.name }, geometry: { type: 'Point', coordinates: toLngLat(net.proj, p.x, p.y) } })),
        ...net.police.map((p) => ({ type: 'Feature', properties: { cat: -1, name: p.name }, geometry: { type: 'Point', coordinates: toLngLat(net.proj, p.x, p.y) } })),
      ],
    }),
  }
  lap('geojson')

  const intersections = net.adj.filter((a) => a.length >= 3).length
  return {
    params,
    source,
    stats: {
      streets: net.edgeA.length,
      intersections,
      pois: net.pois.length,
      incidents: Math.round(used),
      cameraCoverage: (covRisk / total) * 100,
      coverageCurve: plan.curve.map((c) => +(c * 100).toFixed(2)),
      top10Share: topShare(risk),
      policeStations: net.police.length,
      hourly,
      backtest,
    },
    cameras,
    patrols: patrols.map((p, i) => ({ ...p, id: i + 1, color: PATROL_COLORS[i % PATROL_COLORS.length]! })),
    hotspots,
    geo,
    warnings,
    timings,
  }
}

/**
 * Elige cámaras con los hechos del año anterior y mide qué fracción de los hechos del último año
 * quedan en su campo visual. Línea de base: misma cantidad de cámaras en esquinas al azar (promedio
 * de 30 sorteos con semilla fija, para que el número no cambie entre corridas).
 */
function runBacktest(net: Network, incidents: IncidentInput[], params: AnalysisParams, views: Map<number, number[]>) {
  const toLocal = (rec: boolean) => {
    const out: LocalIncident[] = []
    for (const i of incidents) {
      if (!!i.recent !== rec) continue
      const [x, y] = toXY(net.proj, i.lng, i.lat)
      if (x * x + y * y <= (params.radius + 150) ** 2) out.push({ x, y, w: i.w })
    }
    return out
  }
  const train = kdeRisk(net, toLocal(false))
  const test = kdeRisk(net, toLocal(true))
  const totalTest = test.counts.reduce((a, b) => a + b, 0)
  if (train.used < 30 || totalTest < 30) return undefined
  const plan = placeCameras(net, train.risk, params.cameras, params.cameraRange, params.cameras)
  const cover = (nodes: number[]) => {
    const seen = new Uint8Array(test.counts.length)
    let c = 0
    for (const n of nodes) for (const s of views.get(n) ?? []) if (!seen[s]) { seen[s] = 1; c += test.counts[s]! }
    return c / totalTest
  }
  const cands = [...views.keys()]
  let seed = 12345
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  let acc = 0
  const draws = 30
  for (let d = 0; d < draws; d++) {
    const pick = new Set<number>()
    while (pick.size < Math.min(params.cameras, cands.length)) pick.add(cands[Math.floor(rnd() * cands.length)]!)
    acc += cover([...pick])
  }
  return { trainYear: 2024, testYear: 2025, coverage: cover(plan.nodes) * 100, randomCoverage: (acc / draws) * 100, testIncidents: Math.round(totalTest) }
}

type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }
const fc = (features: Feature[]) => ({ type: 'FeatureCollection' as const, features })

/** Cada arista con su riesgo medio normalizado (percentil) para pintar "calles calientes". */
function streetsGeo(net: Network, risk: Float64Array) {
  const edgeRisk: number[] = []
  for (let e = 0; e < net.edgeA.length; e++) {
    const ss = net.edgeSamples[e]!
    if (!ss.length) { edgeRisk.push(-1); continue }
    let v = 0
    for (const s of ss) v += risk[s]!
    edgeRisk.push(v / ss.length)
  }
  const sorted = edgeRisk.filter((v) => v >= 0).sort((a, b) => a - b)
  const pct = (v: number) => {
    let lo = 0, hi = sorted.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m]! < v) lo = m + 1; else hi = m }
    return lo / Math.max(1, sorted.length)
  }
  const feats: Feature[] = []
  for (let e = 0; e < net.edgeA.length; e++) {
    if (edgeRisk[e]! < 0) continue
    const a = net.edgeA[e]!, b = net.edgeB[e]!
    feats.push({
      type: 'Feature',
      properties: { r: +pct(edgeRisk[e]!).toFixed(3), n: net.edgeName[e] },
      geometry: { type: 'LineString', coordinates: [toLngLat(net.proj, net.nodeX[a]!, net.nodeY[a]!), toLngLat(net.proj, net.nodeX[b]!, net.nodeY[b]!)] },
    })
  }
  return fc(feats)
}

/** Tramos de calle que ve cada cámara (como segmentos cortos alrededor de cada muestra cubierta). */
function coverageGeo(net: Network, nodes: number[], views: Map<number, number[]>) {
  const feats: Feature[] = []
  nodes.forEach((n, i) => {
    const cx = net.nodeX[n]!, cy = net.nodeY[n]!
    const lines: LngLat[][] = []
    const cone: LngLat[] = []
    for (const s of views.get(n)!) {
      const e = net.sampleEdge[s]!
      const a = net.edgeA[e]!, b = net.edgeB[e]!
      const dx = net.nodeX[b]! - net.nodeX[a]!, dy = net.nodeY[b]! - net.nodeY[a]!
      const L = Math.hypot(dx, dy) || 1
      const h = 8
      const x = net.sampleX[s]!, y = net.sampleY[s]!
      lines.push([toLngLat(net.proj, x - (dx / L) * h, y - (dy / L) * h), toLngLat(net.proj, x + (dx / L) * h, y + (dy / L) * h)])
      cone.push(toLngLat(net.proj, x, y))
    }
    feats.push({ type: 'Feature', properties: { id: i + 1 }, geometry: { type: 'MultiLineString', coordinates: lines } })
    feats.push({ type: 'Feature', properties: { id: i + 1, camera: 1 }, geometry: { type: 'Point', coordinates: toLngLat(net.proj, cx, cy) } })
  })
  return fc(feats)
}

/** Hexágonos (apotema ~size/2) con el riesgo acumulado, para columnas 3D. */
function hexGeo(net: Network, risk: Float64Array, size: number) {
  const R = size / Math.sqrt(3) // radio del hexágono (punta arriba)
  const w = Math.sqrt(3) * R, hgt = 1.5 * R
  const bins = new Map<string, { q: number; r: number; v: number }>()
  for (let s = 0; s < risk.length; s++) {
    if (!risk[s]) continue
    const x = net.sampleX[s]!, y = net.sampleY[s]!
    // pixel -> axial (punta arriba) y redondeo cúbico
    const qf = ((Math.sqrt(3) / 3) * x - (1 / 3) * y) / R
    const rf = ((2 / 3) * y) / R
    let q = Math.round(qf), r = Math.round(rf)
    const sf = -qf - rf
    let sR = Math.round(sf)
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(sR - sf)
    if (dq > dr && dq > ds) q = -r - sR
    else if (dr > ds) r = -q - sR
    else sR = -q - r
    const key = `${q},${r}`
    const b = bins.get(key)
    if (b) b.v += risk[s]!
    else bins.set(key, { q, r, v: risk[s]! })
  }
  const vals = [...bins.values()].map((b) => b.v).sort((a, b) => a - b)
  const p98 = vals[Math.floor(vals.length * 0.98)] ?? 1
  const feats: Feature[] = []
  for (const b of bins.values()) {
    const cx = w * (b.q + b.r / 2), cy = hgt * b.r
    const ring: LngLat[] = []
    for (let k = 0; k < 6; k++) {
      const ang = (Math.PI / 180) * (60 * k - 30)
      ring.push(toLngLat(net.proj, cx + R * 0.92 * Math.cos(ang), cy + R * 0.92 * Math.sin(ang)))
    }
    ring.push(ring[0]!)
    feats.push({ type: 'Feature', properties: { v: +Math.min(1, b.v / p98).toFixed(3), raw: +b.v.toFixed(2) }, geometry: { type: 'Polygon', coordinates: [ring] } })
  }
  return fc(feats)
}

function incidentsGeo(incidents: IncidentInput[] | null, net: Network, radius: number) {
  if (!incidents) return fc([])
  const feats: Feature[] = []
  const lim = (radius + 150) ** 2
  for (const i of incidents) {
    const [x, y] = toXY(net.proj, i.lng, i.lat)
    if (x * x + y * y > lim) continue
    feats.push({ type: 'Feature', properties: i.w === 1 ? {} : { w: i.w }, geometry: { type: 'Point', coordinates: [+i.lng.toFixed(5), +i.lat.toFixed(5)] } })
  }
  return fc(feats)
}
