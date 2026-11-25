import type { CrimeTypeId } from './caba-format'

export type LngLat = [number, number]

export type TimeSlot = 'all' | 'madrugada' | 'manana' | 'tarde' | 'noche'
export type DaySet = 'all' | 'habiles' | 'finde'

export const TIME_SLOTS: { id: TimeSlot; label: string; hours: [number, number] }[] = [
  { id: 'all', label: 'Todo el día', hours: [0, 24] },
  { id: 'madrugada', label: 'Madrugada (0-6 h)', hours: [0, 6] },
  { id: 'manana', label: 'Mañana (6-12 h)', hours: [6, 12] },
  { id: 'tarde', label: 'Tarde (12-18 h)', hours: [12, 18] },
  { id: 'noche', label: 'Noche (18-24 h)', hours: [18, 24] },
]

export interface Place {
  label: string
  center: LngLat
  provinciaId: string
  provincia: string
  departamentoId?: string
  departamento?: string
  municipio?: string
}

/** Hecho cargado por el usuario (CSV propio). */
export interface UserIncident {
  lng: number
  lat: number
  weight: number
  hour?: number
}

export interface AnalysisParams {
  center: LngLat
  /** radio del área en metros */
  radius: number
  cameras: number
  /** alcance útil de cada cámara en metros */
  cameraRange: number
  patrols: number
  timeSlot: TimeSlot
  days: DaySet
  crimeTypes: CrimeTypeId[]
  /** usar datos reales de CABA si el área cae en la Ciudad */
  useCaba: boolean
  userIncidents?: UserIncident[]
}

export type RiskSource = 'caba' | 'usuario' | 'estimado'

export interface CameraResult {
  id: number
  position: LngLat
  street: string
  /** % del riesgo total del área que cubre esta cámara (marginal, en el orden elegido) */
  gain: number
  /** tipo sugerido: domo PTZ en cruces grandes/avenidas, fija en el resto */
  kind: 'domo' | 'fija'
  /** hechos reales dentro de su cobertura (sólo con datos reales) */
  incidents?: number
}

export interface PatrolResult {
  id: number
  color: string
  path: LngLat[]
  stops: { position: LngLat; street: string; risk: number }[]
  lengthKm: number
  minutes: number
  base: { position: LngLat; label: string }
  riskShare: number
}

export interface Hotspot {
  position: LngLat
  street: string
  risk: number
  /** hechos reales dentro de 100 m (sólo con datos reales) */
  incidents?: number
  rank: number
}

export interface AnalysisResult {
  params: AnalysisParams
  source: RiskSource
  stats: {
    streets: number
    intersections: number
    pois: number
    incidents: number
    /** % del riesgo total cubierto por las cámaras elegidas */
    cameraCoverage: number
    /** curva de cobertura acumulada por cantidad de cámaras (para el gráfico) */
    coverageCurve: number[]
    /** % del riesgo en el 10 % de cuadras más riesgosas (concentración) */
    top10Share: number
    policeStations: number
    /** hechos por hora del día (0-23) dentro del área; sólo con datos reales que traen hora */
    hourly?: number[]
    /**
     * Prueba con el pasado (sólo CABA): cámaras elegidas con los hechos del año anterior y evaluadas
     * contra los hechos del último año, comparado con la misma cantidad de cámaras en esquinas al azar.
     */
    backtest?: { trainYear: number; testYear: number; coverage: number; randomCoverage: number; testIncidents: number }
  }
  cameras: CameraResult[]
  patrols: PatrolResult[]
  hotspots: Hotspot[]
  /** GeoJSON (strings ya serializados para pasar barato entre hilos) */
  geo: {
    streets: string
    coverage: string
    hex: string
    incidents: string
    pois: string
  }
  warnings: string[]
  timings: Record<string, number>
}

export type WorkerRequest =
  | { kind: 'analyze'; id: number; params: AnalysisParams }

export type WorkerResponse =
  | { kind: 'progress'; id: number; step: string; pct: number }
  | { kind: 'result'; id: number; result: AnalysisResult }
  | { kind: 'error'; id: number; message: string }
