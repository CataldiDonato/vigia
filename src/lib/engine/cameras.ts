/**
 * Ubicación de cámaras: problema de cobertura máxima (Maximal Covering Location Problem).
 *
 * Candidatos: esquinas (nodos con 3+ calles). Una cámara en una esquina "ve" hacia cada calle que sale
 * de ella, en línea recta, hasta su alcance: el campo visual urbano lo cortan las fachadas, así que
 * en la práctica una cámara de esquina mira a lo largo de las calles. Seguimos la calle mientras no
 * doble más de MAX_TURN grados ni se aparte más de MAX_DEVIATION metros de la línea de visión.
 *
 * Selección: algoritmo greedy perezoso (garantía (1 - 1/e) ≈ 63 % del óptimo para funciones
 * submodulares como la cobertura), que además da el orden de prioridad de instalación.
 */
import type { Network } from './network'

const MAX_TURN = (20 * Math.PI) / 180
const MAX_DEVIATION = 12
const NEAR_RADIUS = 25

export function candidateNodes(net: Network): number[] {
  const out: number[] = []
  for (let i = 0; i < net.adj.length; i++) {
    if (net.adj[i]!.length >= 3 && Math.hypot(net.nodeX[i]!, net.nodeY[i]!) <= net.radius) out.push(i)
  }
  if (out.length < 30) {
    // pueblos con pocas esquinas mapeadas: sumar nodos de paso
    for (let i = 0; i < net.adj.length; i++)
      if (net.adj[i]!.length === 2 && Math.hypot(net.nodeX[i]!, net.nodeY[i]!) <= net.radius) out.push(i)
  }
  return out
}

/** Muestras visibles desde un nodo con alcance `range` (en metros). */
export function visibleSamples(net: Network, node: number, range: number): number[] {
  const seen = new Set<number>()
  const cx = net.nodeX[node]!, cy = net.nodeY[node]!
  const r2 = range * range
  net.sampleIndex.query(cx, cy, NEAR_RADIUS, (s) => {
    if ((net.sampleX[s]! - cx) ** 2 + (net.sampleY[s]! - cy) ** 2 <= NEAR_RADIUS * NEAR_RADIUS) seen.add(s)
  })
  for (let k = 0; k < net.adj[node]!.length; k++) {
    let from = node
    let to = net.adj[node]![k]!
    let edge = net.adjEdge[node]![k]!
    const dx0 = net.nodeX[to]! - cx, dy0 = net.nodeY[to]! - cy
    const L0 = Math.hypot(dx0, dy0)
    if (L0 === 0) continue
    const ux = dx0 / L0, uy = dy0 / L0
    const visitedEdges = new Set<number>()
    for (let guard = 0; guard < 200; guard++) {
      if (visitedEdges.has(edge)) break
      visitedEdges.add(edge)
      let anyInRange = false
      for (const s of net.edgeSamples[edge]!) {
        const px = net.sampleX[s]! - cx, py = net.sampleY[s]! - cy
        const along = px * ux + py * uy
        const dev = Math.abs(px * uy - py * ux)
        if (along >= 0 && px * px + py * py <= r2 && dev <= MAX_DEVIATION) { seen.add(s); anyInRange = true }
      }
      const tx = net.nodeX[to]! - cx, ty = net.nodeY[to]! - cy
      if (tx * tx + ty * ty > r2 || (!anyInRange && net.edgeSamples[edge]!.length > 0 && guard > 0)) break
      // siguiente tramo que siga derecho
      const hx = net.nodeX[to]! - net.nodeX[from]!, hy = net.nodeY[to]! - net.nodeY[from]!
      const hl = Math.hypot(hx, hy) || 1
      let bestK = -1, bestTurn = MAX_TURN
      const nb = net.adj[to]!
      for (let j = 0; j < nb.length; j++) {
        const nxt = nb[j]!
        if (nxt === from) continue
        const vx = net.nodeX[nxt]! - net.nodeX[to]!, vy = net.nodeY[nxt]! - net.nodeY[to]!
        const vl = Math.hypot(vx, vy) || 1
        const turn = Math.acos(Math.max(-1, Math.min(1, (hx * vx + hy * vy) / (hl * vl))))
        if (turn < bestTurn) { bestTurn = turn; bestK = j }
      }
      if (bestK < 0) break
      from = to
      edge = net.adjEdge[to]![bestK]!
      to = nb[bestK]!
    }
  }
  return [...seen]
}

export interface CameraPlan {
  nodes: number[]
  gains: number[]
  /** cobertura acumulada (fracción 0-1) tras k cámaras, k = 1..curve.length */
  curve: number[]
  covered: Uint8Array
  views: Map<number, number[]>
}

export function placeCameras(net: Network, risk: Float64Array, count: number, range: number, curveLen = 40): CameraPlan {
  const total = risk.reduce((a, b) => a + b, 0) || 1
  const cands = candidateNodes(net)
  const views = new Map<number, number[]>()
  for (const c of cands) views.set(c, visibleSamples(net, c, range))
  const covered = new Uint8Array(risk.length)
  const gainOf = (c: number) => {
    let g = 0
    for (const s of views.get(c)!) if (!covered[s]) g += risk[s]!
    return g
  }
  // greedy perezoso: las ganancias sólo pueden bajar, así que se recalcula sólo el tope del heap
  const heap: [number, number][] = cands.map((c) => [gainOf(c), c])
  heap.sort((a, b) => b[0] - a[0])
  const chosen: number[] = []
  const gains: number[] = []
  const curve: number[] = []
  let acc = 0
  const maxK = Math.min(Math.max(count, curveLen), cands.length)
  while (chosen.length < maxK && heap.length) {
    const top = heap[0]!
    const fresh = gainOf(top[1])
    const second = heap[1]?.[0] ?? -Infinity
    if (fresh >= second - 1e-12) {
      heap.shift()
      if (fresh <= 0) break
      chosen.push(top[1])
      gains.push((fresh / total) * 100)
      acc += fresh
      curve.push(acc / total)
      for (const s of views.get(top[1])!) covered[s] = 1
    } else {
      top[0] = fresh
      // reinsertar ordenado (búsqueda binaria)
      heap.shift()
      let lo = 0, hi = heap.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (heap[m]![0] > fresh) lo = m + 1; else hi = m }
      heap.splice(lo, 0, top)
    }
  }
  // "covered" debe reflejar sólo las `count` cámaras elegidas
  const finalCovered = new Uint8Array(risk.length)
  const finalNodes = chosen.slice(0, count)
  for (const c of finalNodes) for (const s of views.get(c)!) finalCovered[s] = 1
  return { nodes: finalNodes, gains: gains.slice(0, count), curve, covered: finalCovered, views }
}
