/**
 * Red de calles en coordenadas locales (metros) a partir de la respuesta de Overpass.
 * Todo el análisis trabaja en un plano local equirectangular centrado en el área: con radios de
 * pocos km el error es despreciable y las distancias quedan en metros "de verdad".
 */
import { HIGHWAY_TO_CLASS, categorizePoi, POI_INDEX, type OsmElement } from '../poi'
import type { LngLat } from '../types'

export interface Projection {
  lng0: number
  lat0: number
  kx: number
  ky: number
}

export function makeProjection([lng0, lat0]: LngLat): Projection {
  return { lng0, lat0, kx: 111320 * Math.cos((lat0 * Math.PI) / 180), ky: 110540 }
}
export const toXY = (p: Projection, lng: number, lat: number): [number, number] => [
  (lng - p.lng0) * p.kx,
  (lat - p.lat0) * p.ky,
]
export const toLngLat = (p: Projection, x: number, y: number): LngLat => [
  +(p.lng0 + x / p.kx).toFixed(6),
  +(p.lat0 + y / p.ky).toFixed(6),
]

/** Índice espacial de grilla uniforme. */
export class GridIndex {
  private cells = new Map<number, number[]>()
  constructor(private size: number) {}
  private key(cx: number, cy: number) {
    return (cx + 32768) * 65536 + (cy + 32768)
  }
  insert(i: number, x: number, y: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size))
    const c = this.cells.get(k)
    if (c) c.push(i)
    else this.cells.set(k, [i])
  }
  /** Llama cb(i) para cada ítem en celdas que tocan el círculo (el llamador filtra por distancia). */
  query(x: number, y: number, r: number, cb: (i: number) => void) {
    const x0 = Math.floor((x - r) / this.size), x1 = Math.floor((x + r) / this.size)
    const y0 = Math.floor((y - r) / this.size), y1 = Math.floor((y + r) / this.size)
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const c = this.cells.get(this.key(cx, cy))
        if (c) for (const i of c) cb(i)
      }
  }
}

export interface Poi {
  x: number
  y: number
  cat: number
  name: string
}

export interface Network {
  proj: Projection
  radius: number
  // nodos
  nodeX: Float64Array
  nodeY: Float64Array
  adj: number[][]
  adjEdge: number[][]
  // aristas (tramo entre dos nodos consecutivos de una calle)
  edgeA: Int32Array
  edgeB: Int32Array
  edgeLen: Float64Array
  edgeCls: Uint8Array
  edgeName: string[]
  edgeSamples: number[][]
  // muestras cada ~SAMPLE_STEP m sobre las calles: la unidad de riesgo/cobertura ("pedacito de cuadra")
  sampleX: Float64Array
  sampleY: Float64Array
  sampleEdge: Int32Array
  sampleIndex: GridIndex
  pois: Poi[]
  police: Poi[]
}

export const SAMPLE_STEP = 15

export function buildNetwork(elements: OsmElement[], center: LngLat, radius: number): Network {
  const proj = makeProjection(center)
  const nodeCoord = new Map<number, [number, number]>()
  for (const el of elements) {
    if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined && !el.tags) {
      nodeCoord.set(el.id, toXY(proj, el.lon, el.lat))
    }
  }

  const nodeIndex = new Map<number, number>()
  const nx: number[] = []
  const ny: number[] = []
  const adjSet: Map<number, number>[] = []
  const ea: number[] = [], eb: number[] = [], el: number[] = [], ec: number[] = [], en: string[] = []
  const pois: Poi[] = []
  const police: Poi[] = []
  const lim = radius * 1.15
  const idxOf = (osmId: number): number => {
    let i = nodeIndex.get(osmId)
    if (i === undefined) {
      const c = nodeCoord.get(osmId)!
      i = nx.length
      nodeIndex.set(osmId, i)
      nx.push(c[0]); ny.push(c[1]); adjSet.push(new Map())
    }
    return i
  }

  for (const e of elements) {
    if (e.type === 'way' && e.nodes && e.tags?.highway && HIGHWAY_TO_CLASS[e.tags.highway] !== undefined) {
      const cls = HIGHWAY_TO_CLASS[e.tags.highway]!
      const name = e.tags.name ?? e.tags.ref ?? ''
      for (let k = 0; k + 1 < e.nodes.length; k++) {
        const pa = nodeCoord.get(e.nodes[k]!), pb = nodeCoord.get(e.nodes[k + 1]!)
        if (!pa || !pb) continue
        if (Math.hypot(pa[0], pa[1]) > lim && Math.hypot(pb[0], pb[1]) > lim) continue
        const a = idxOf(e.nodes[k]!), b = idxOf(e.nodes[k + 1]!)
        if (a === b || adjSet[a]!.has(b)) continue
        const id = ea.length
        ea.push(a); eb.push(b); el.push(Math.hypot(pa[0] - pb[0], pa[1] - pb[1])); ec.push(cls); en.push(name)
        adjSet[a]!.set(b, id); adjSet[b]!.set(a, id)
      }
    } else if (e.tags) {
      const cat = categorizePoi(e.tags)
      if (!cat) continue
      const ll = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null)
      if (!ll) continue
      const [x, y] = toXY(proj, ll.lon, ll.lat)
      if (Math.hypot(x, y) > lim + 200) continue
      const name = e.tags.name ?? ''
      if (cat === 'policia') police.push({ x, y, cat: -1, name: name || 'Comisaría' })
      else pois.push({ x, y, cat: POI_INDEX[cat], name })
    }
  }

  const adj = adjSet.map((m) => [...m.keys()])
  const adjEdge = adjSet.map((m) => [...m.values()])

  // muestras
  const sx: number[] = [], sy: number[] = [], se: number[] = []
  const edgeSamples: number[][] = ea.map(() => [])
  for (let i = 0; i < ea.length; i++) {
    const a = ea[i]!, b = eb[i]!
    const n = Math.max(1, Math.round(el[i]! / SAMPLE_STEP))
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n
      const x = nx[a]! + (nx[b]! - nx[a]!) * t
      const y = ny[a]! + (ny[b]! - ny[a]!) * t
      if (Math.hypot(x, y) > radius) continue
      edgeSamples[i]!.push(sx.length)
      sx.push(x); sy.push(y); se.push(i)
    }
  }
  const sampleIndex = new GridIndex(60)
  for (let i = 0; i < sx.length; i++) sampleIndex.insert(i, sx[i]!, sy[i]!)

  return {
    proj, radius,
    nodeX: Float64Array.from(nx), nodeY: Float64Array.from(ny), adj, adjEdge,
    edgeA: Int32Array.from(ea), edgeB: Int32Array.from(eb), edgeLen: Float64Array.from(el),
    edgeCls: Uint8Array.from(ec), edgeName: en, edgeSamples,
    sampleX: Float64Array.from(sx), sampleY: Float64Array.from(sy), sampleEdge: Int32Array.from(se), sampleIndex,
    pois, police,
  }
}

export function nearestNode(net: Network, x: number, y: number, mustHaveEdges = true): number {
  let best = -1, bd = Infinity
  for (let i = 0; i < net.nodeX.length; i++) {
    if (mustHaveEdges && net.adj[i]!.length === 0) continue
    const d = (net.nodeX[i]! - x) ** 2 + (net.nodeY[i]! - y) ** 2
    if (d < bd) { bd = d; best = i }
  }
  return best
}

/** Nombre "Calle X y Calle Y" para un nodo (esquina) o el de la calle si no es esquina. */
export function nodeLabel(net: Network, n: number): string {
  const names = [...new Set(net.adjEdge[n]!.map((e) => net.edgeName[e]!).filter(Boolean))]
  if (names.length >= 2) return `${names[0]} y ${names[1]}`
  return names[0] ?? 'Calle sin nombre'
}

export function sampleLabel(net: Network, s: number): string {
  const e = net.sampleEdge[s]!
  const name = net.edgeName[e]
  if (!name) return nodeLabel(net, net.edgeA[e]!)
  // buscar la esquina más cercana sobre la misma arista para dar referencia
  const a = net.edgeA[e]!, b = net.edgeB[e]!
  const da = Math.hypot(net.nodeX[a]! - net.sampleX[s]!, net.nodeY[a]! - net.sampleY[s]!)
  const db = Math.hypot(net.nodeX[b]! - net.sampleX[s]!, net.nodeY[b]! - net.sampleY[s]!)
  const corner = da < db ? a : b
  const cross = net.adjEdge[corner]!.map((x) => net.edgeName[x]!).find((n) => n && n !== name)
  return cross ? `${name} cerca de ${cross}` : name
}
