/**
 * Patrullajes: se detectan focos (picos de riesgo suavizado separados entre sí), se reparten entre
 * los móviles con k-means ponderado y para cada móvil se arma un circuito cerrado por la red de calles
 * que sale de la comisaría más cercana (si OSM la tiene) y pasa por sus focos: vecino más cercano +
 * mejora 2-opt sobre distancias reales de calle (Dijkstra).
 *
 * Nota: no respeta sentido de circulación (OSM "oneway"); es un recorrido orientativo.
 */
import { nearestNode, nodeLabel, sampleLabel, toLngLat, type Network } from './network'
import type { LngLat } from '../types'

export const PATROL_COLORS = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#65a30d']
const PATROL_SPEED_KMH = 18
const DWELL_MIN = 3

export interface HotspotPick {
  sample: number
  risk: number
}

export function pickHotspots(net: Network, smoothRisk: Float64Array, max: number, minSep = 200): HotspotPick[] {
  const order = Array.from(smoothRisk.keys()).sort((a, b) => smoothRisk[b]! - smoothRisk[a]!)
  const top = smoothRisk[order[0] ?? 0] ?? 0
  const out: HotspotPick[] = []
  for (const s of order) {
    if (out.length >= max) break
    const r = smoothRisk[s]!
    if (r <= 0 || r < top * 0.05) break
    const x = net.sampleX[s]!, y = net.sampleY[s]!
    if (out.some((h) => (net.sampleX[h.sample]! - x) ** 2 + (net.sampleY[h.sample]! - y) ** 2 < minSep * minSep)) continue
    out.push({ sample: s, risk: r })
  }
  return out
}

class MinHeap {
  private k: number[] = []
  private v: number[] = []
  get size() { return this.k.length }
  push(key: number, val: number) {
    const k = this.k, v = this.v
    let i = k.length
    k.push(key); v.push(val)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (k[p]! <= key) break
      k[i] = k[p]!; v[i] = v[p]!; i = p
    }
    k[i] = key; v[i] = val
  }
  pop(): [number, number] {
    const k = this.k, v = this.v
    const rk = k[0]!, rv = v[0]!
    const lk = k.pop()!, lv = v.pop()!
    if (k.length) {
      let i = 0
      const n = k.length
      for (;;) {
        let c = 2 * i + 1
        if (c >= n) break
        if (c + 1 < n && k[c + 1]! < k[c]!) c++
        if (k[c]! >= lk) break
        k[i] = k[c]!; v[i] = v[c]!; i = c
      }
      k[i] = lk; v[i] = lv
    }
    return [rk, rv]
  }
}

export function dijkstra(net: Network, src: number): { dist: Float64Array; prev: Int32Array } {
  const n = net.nodeX.length
  const dist = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  dist[src] = 0
  const h = new MinHeap()
  h.push(0, src)
  while (h.size) {
    const [d, u] = h.pop()
    if (d > dist[u]!) continue
    const nb = net.adj[u]!, ed = net.adjEdge[u]!
    for (let j = 0; j < nb.length; j++) {
      const v = nb[j]!
      const nd = d + net.edgeLen[ed[j]!]!
      if (nd < dist[v]!) { dist[v] = nd; prev[v] = u; h.push(nd, v) }
    }
  }
  return { dist, prev }
}

function kmeans(points: { x: number; y: number; w: number }[], k: number, iters = 30): number[] {
  if (points.length <= k) return points.map((_, i) => i)
  // inicialización determinística por "punto más lejano" empezando por el de mayor peso
  const centers: { x: number; y: number }[] = []
  const first = points.reduce((b, p, i) => (p.w > points[b]!.w ? i : b), 0)
  centers.push({ x: points[first]!.x, y: points[first]!.y })
  while (centers.length < k) {
    let best = 0, bd = -1
    points.forEach((p, i) => {
      const d = Math.min(...centers.map((c) => (c.x - p.x) ** 2 + (c.y - p.y) ** 2)) * p.w
      if (d > bd) { bd = d; best = i }
    })
    centers.push({ x: points[best]!.x, y: points[best]!.y })
  }
  let assign = new Array<number>(points.length).fill(0)
  for (let it = 0; it < iters; it++) {
    assign = points.map((p) => {
      let b = 0, bd = Infinity
      centers.forEach((c, j) => { const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2; if (d < bd) { bd = d; b = j } })
      return b
    })
    centers.forEach((c, j) => {
      let sx = 0, sy = 0, sw = 0
      points.forEach((p, i) => { if (assign[i] === j) { sx += p.x * p.w; sy += p.y * p.w; sw += p.w } })
      if (sw > 0) { c.x = sx / sw; c.y = sy / sw }
    })
  }
  return assign
}

function tour(dm: number[][]): number[] {
  const n = dm.length
  if (n <= 2) return [...Array(n).keys()]
  const used = new Array<boolean>(n).fill(false)
  const t = [0]
  used[0] = true
  while (t.length < n) {
    const last = t[t.length - 1]!
    let b = -1, bd = Infinity
    for (let j = 0; j < n; j++) if (!used[j] && dm[last]![j]! < bd) { bd = dm[last]![j]!; b = j }
    if (b < 0) break
    used[b] = true
    t.push(b)
  }
  // 2-opt sobre circuito cerrado
  let improved = true
  for (let guard = 0; improved && guard < 50; guard++) {
    improved = false
    for (let i = 1; i < t.length - 1; i++)
      for (let j = i + 1; j < t.length; j++) {
        const a = t[i - 1]!, b = t[i]!, c = t[j]!, d = t[(j + 1) % t.length]!
        const delta = dm[a]![c]! + dm[b]![d]! - dm[a]![b]! - dm[c]![d]!
        if (delta < -1e-6) {
          t.splice(i, j - i + 1, ...t.slice(i, j + 1).reverse())
          improved = true
        }
      }
  }
  return t
}

export interface PatrolPlan {
  path: LngLat[]
  stops: { position: LngLat; street: string; risk: number }[]
  lengthKm: number
  minutes: number
  base: { position: LngLat; label: string }
  riskShare: number
}

export function planPatrols(net: Network, smoothRisk: Float64Array, units: number): PatrolPlan[] {
  if (units <= 0 || net.nodeX.length === 0) return []
  const hs = pickHotspots(net, smoothRisk, Math.max(8, units * 6))
  if (!hs.length) return []
  const pts = hs.map((h) => ({ x: net.sampleX[h.sample]!, y: net.sampleY[h.sample]!, w: h.risk }))
  const k = Math.min(units, hs.length)
  const assign = kmeans(pts, k)
  const totalRisk = hs.reduce((a, h) => a + h.risk, 0) || 1
  const plans: PatrolPlan[] = []

  for (let c = 0; c < k; c++) {
    const members = hs.filter((_, i) => assign[i] === c)
    if (!members.length) continue
    const cx = members.reduce((a, m) => a + net.sampleX[m.sample]! * m.risk, 0) / members.reduce((a, m) => a + m.risk, 0)
    const cy = members.reduce((a, m) => a + net.sampleY[m.sample]! * m.risk, 0) / members.reduce((a, m) => a + m.risk, 0)
    // base: comisaría más cercana al centro del grupo (dentro de 3 km), si no el foco principal
    let baseNode = -1
    let baseLabel = ''
    let bd = 3000 * 3000
    for (const p of net.police) {
      const d = (p.x - cx) ** 2 + (p.y - cy) ** 2
      if (d < bd) { bd = d; baseNode = nearestNode(net, p.x, p.y); baseLabel = p.name }
    }
    const memberNodes = members.map((m) => {
      const e = net.sampleEdge[m.sample]!
      const a = net.edgeA[e]!, b = net.edgeB[e]!
      const da = (net.nodeX[a]! - net.sampleX[m.sample]!) ** 2 + (net.nodeY[a]! - net.sampleY[m.sample]!) ** 2
      const db = (net.nodeX[b]! - net.sampleX[m.sample]!) ** 2 + (net.nodeY[b]! - net.sampleY[m.sample]!) ** 2
      return da < db ? a : b
    })
    if (baseNode < 0) { baseNode = memberNodes[0]!; baseLabel = `Punto de partida sugerido: ${nodeLabel(net, baseNode)}` }
    const stops = [baseNode, ...memberNodes]
    const runs = stops.map((s) => dijkstra(net, s))
    // descartar focos no conectados con la base
    const ok = stops.map((s, i) => i === 0 || Number.isFinite(runs[0]!.dist[s]!))
    const idx = stops.map((_, i) => i).filter((i) => ok[i])
    const dm = idx.map((i) => idx.map((j) => runs[i]!.dist[stops[j]!]!))
    const order = tour(dm).map((t) => idx[t]!)
    const nodePath: number[] = []
    let length = 0
    for (let q = 0; q < order.length; q++) {
      const fromI = order[q]!, toI = order[(q + 1) % order.length]!
      const { prev, dist } = runs[fromI]!
      const target = stops[toI]!
      length += dist[target]!
      const seg: number[] = []
      for (let v = target; v !== -1 && v !== stops[fromI]; v = prev[v]!) seg.push(v)
      seg.push(stops[fromI]!)
      seg.reverse()
      if (nodePath.length) seg.shift()
      nodePath.push(...seg)
    }
    const share = members.reduce((a, m) => a + m.risk, 0) / totalRisk
    plans.push({
      path: nodePath.map((v) => toLngLat(net.proj, net.nodeX[v]!, net.nodeY[v]!)),
      stops: members.filter((_, i) => ok[i + 1]).map((m) => ({
        position: toLngLat(net.proj, net.sampleX[m.sample]!, net.sampleY[m.sample]!),
        street: sampleLabel(net, m.sample),
        risk: m.risk,
      })),
      lengthKm: length / 1000,
      minutes: Math.round((length / 1000 / PATROL_SPEED_KMH) * 60 + DWELL_MIN * members.length),
      base: { position: toLngLat(net.proj, net.nodeX[baseNode]!, net.nodeY[baseNode]!), label: baseLabel },
      riskShare: share * 100,
    })
  }
  return plans.sort((a, b) => b.riskShare - a.riskShare)
}
