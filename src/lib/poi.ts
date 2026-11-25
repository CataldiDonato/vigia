/**
 * Categorías de lugares de OpenStreetMap que funcionan como "generadores" o "atractores" de delito
 * (Brantingham & Brantingham, 1995): concentran gente, dinero o bienes fáciles de llevar.
 */

export const POI_CATEGORIES = [
  { id: 'banco', label: 'Bancos y casas de cambio', color: '#16a34a' },
  { id: 'cajero', label: 'Cajeros automáticos', color: '#22c55e' },
  { id: 'nocturno', label: 'Bares y boliches', color: '#db2777' },
  { id: 'gastronomia', label: 'Gastronomía', color: '#f97316' },
  { id: 'comercio', label: 'Comercios', color: '#eab308' },
  { id: 'super', label: 'Supermercados y autoservicios', color: '#ca8a04' },
  { id: 'farmacia', label: 'Farmacias', color: '#06b6d4' },
  { id: 'combustible', label: 'Estaciones de servicio', color: '#64748b' },
  { id: 'educacion', label: 'Escuelas y universidades', color: '#6366f1' },
  { id: 'salud', label: 'Hospitales y clínicas', color: '#0ea5e9' },
  { id: 'transporte', label: 'Paradas y estaciones', color: '#8b5cf6' },
  { id: 'plaza', label: 'Plazas y parques', color: '#4d7c0f' },
] as const

export type PoiCategory = (typeof POI_CATEGORIES)[number]['id']
export const POI_INDEX: Record<PoiCategory, number> = Object.fromEntries(
  POI_CATEGORIES.map((c, i) => [c.id, i]),
) as Record<PoiCategory, number>

export const STREET_CLASSES = [
  { id: 'avenida', label: 'Avenidas', highways: ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link'] },
  { id: 'colectora', label: 'Calles principales', highways: ['tertiary', 'tertiary_link'] },
  { id: 'barrial', label: 'Calles barriales', highways: ['residential', 'unclassified', 'living_street'] },
  { id: 'peatonal', label: 'Peatonales', highways: ['pedestrian'] },
] as const
export type StreetClass = (typeof STREET_CLASSES)[number]['id']

export const HIGHWAY_TO_CLASS: Record<string, number> = Object.fromEntries(
  STREET_CLASSES.flatMap((c, i) => c.highways.map((h) => [h, i])),
)

export type Tags = Record<string, string | undefined>

export function categorizePoi(tags: Tags): PoiCategory | 'policia' | null {
  const a = tags.amenity
  if (a === 'police') return 'policia'
  if (a === 'bank' || a === 'bureau_de_change') return 'banco'
  if (a === 'atm') return 'cajero'
  if (a === 'bar' || a === 'pub' || a === 'nightclub' || a === 'casino') return 'nocturno'
  if (a === 'restaurant' || a === 'fast_food' || a === 'cafe' || a === 'ice_cream') return 'gastronomia'
  if (a === 'pharmacy') return 'farmacia'
  if (a === 'fuel') return 'combustible'
  if (a === 'school' || a === 'university' || a === 'college' || a === 'kindergarten') return 'educacion'
  if (a === 'hospital' || a === 'clinic') return 'salud'
  if (a === 'bus_station' || tags.highway === 'bus_stop') return 'transporte'
  if (tags.railway === 'station' || tags.railway === 'halt' || tags.railway === 'subway_entrance') return 'transporte'
  if (tags.public_transport === 'station') return 'transporte'
  if (a === 'marketplace') return 'comercio'
  const s = tags.shop
  if (s) {
    if (s === 'supermarket' || s === 'convenience' || s === 'kiosk' || s === 'greengrocer' || s === 'butcher') return 'super'
    if (s === 'vacant') return null
    return 'comercio'
  }
  if (tags.leisure === 'park') return 'plaza'
  return null
}

const ROAD_RE = 'trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|unclassified|living_street|pedestrian'

/** Consulta Overpass: calles (con nodos para armar el grafo) + lugares relevantes. bbox = [sur, oeste, norte, este] */
export function overpassQuery(bbox: [number, number, number, number]): string {
  const b = bbox.map((v) => v.toFixed(6)).join(',')
  return `[out:json][timeout:120];
way["highway"~"^(${ROAD_RE})$"]["area"!="yes"](${b})->.roads;
.roads out body qt;
node(w.roads);
out skel qt;
(
  nwr["amenity"~"^(bank|bureau_de_change|atm|bar|pub|nightclub|casino|restaurant|fast_food|cafe|ice_cream|pharmacy|fuel|school|university|college|kindergarten|hospital|clinic|police|bus_station|marketplace)$"](${b});
  nwr["shop"](${b});
  node["highway"="bus_stop"](${b});
  nwr["railway"~"^(station|halt|subway_entrance)$"](${b});
  nwr["public_transport"="station"](${b});
  way["leisure"="park"](${b});
);
out center tags qt;`
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

export interface OsmElement {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  nodes?: number[]
  tags?: Tags
}

/**
 * Pide los datos a varios servidores Overpass "escalonados" (hedged requests): arranca con uno y, si
 * no respondió en STAGGER ms, suma el siguiente. Gana el primero que devuelve datos válidos y se
 * cancelan los demás. Los servidores públicos son muy irregulares (de 2 s a más de 2 min), así que
 * esto baja mucho la espera típica sin cargar a todos de entrada.
 */
const STAGGER = 6_000
const PER_REQUEST_TIMEOUT = 110_000

export async function fetchOverpass(
  query: string,
  opts: { onAttempt?: (endpoint: string, attempt: number) => void; fetchImpl?: typeof fetch } = {},
): Promise<OsmElement[]> {
  const f = opts.fetchImpl ?? fetch
  const errors: string[] = []
  for (let round = 0; round < 2; round++) {
    try {
      return await hedged(query, f, round, errors, opts.onAttempt)
    } catch {
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
  throw new Error(`No se pudo consultar OpenStreetMap: los servidores públicos están saturados. Probá de nuevo en unos minutos. (${errors.slice(-3).join(' · ')})`)
}

function hedged(
  query: string,
  f: typeof fetch,
  round: number,
  errors: string[],
  onAttempt?: (endpoint: string, attempt: number) => void,
): Promise<OsmElement[]> {
  return new Promise<OsmElement[]>((resolve, reject) => {
    const eps = OVERPASS_ENDPOINTS
    const controllers: AbortController[] = []
    const timers: (ReturnType<typeof setTimeout> | undefined)[] = []
    const started = new Array<boolean>(eps.length).fill(false)
    let failed = 0
    let done = false

    const finish = () => {
      done = true
      timers.forEach((t) => t && clearTimeout(t))
      controllers.forEach((c) => c.abort())
    }
    const startNow = (k: number) => {
      if (k >= eps.length || started[k] || done) return
      started[k] = true
      if (timers[k]) clearTimeout(timers[k])
      void run(k)
    }
    const run = async (k: number) => {
      const ep = eps[k]!
      onAttempt?.(ep, round)
      const ctrl = new AbortController()
      controllers.push(ctrl)
      const timer = setTimeout(() => ctrl.abort(), PER_REQUEST_TIMEOUT)
      try {
        const res = await f(ep, { method: 'POST', body: new URLSearchParams({ data: query }), signal: ctrl.signal })
        if (!res.ok) throw new Error(`respondió ${res.status}`)
        const json = (await res.json()) as { elements?: OsmElement[]; remark?: string }
        if (!json.elements) throw new Error('respuesta sin datos')
        if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark)
        if (done) return
        finish()
        resolve(json.elements)
      } catch (e) {
        if (done) return
        errors.push(`${new URL(ep).host}: ${e instanceof Error ? e.message : String(e)}`)
        failed++
        if (failed === eps.length) { finish(); reject(new Error('todos fallaron')); return }
        // falló rápido: adelantar el próximo servidor que todavía no arrancó
        const next = started.findIndex((s) => !s)
        if (next >= 0) startNow(next)
      } finally {
        clearTimeout(timer)
      }
    }
    eps.forEach((_, k) => { timers[k] = setTimeout(() => startNow(k), k * STAGGER) })
  })
}
