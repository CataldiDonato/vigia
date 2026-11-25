/**
 * Pesos del modelo de estimación (zonas sin datos de delitos georreferenciados).
 * Orden: categorías de POI_CATEGORIES y después STREET_CLASSES.
 *
 * Si existe model-weights.json (generado por `npm run calibrate` contra los hechos reales de CABA)
 * se usan esos pesos; si no, estos valores iniciales tomados de la literatura de "lugares de riesgo".
 */
import type { TimeSlot } from './types'
import calibrated from './model-weights.json'

export const DEFAULT_WEIGHTS: number[] = [
  // banco, cajero, nocturno, gastronomia, comercio, super, farmacia, combustible, educacion, salud, transporte, plaza
  3, 2, 2.5, 1.2, 1, 2, 1.5, 1.5, 1, 1.5, 2, 0.5,
  // densidad, cerca_avenida, esquina, estacion_lejos
  0.5, 0.3, 0.3, 0.3,
  // avenida, colectora, barrial, peatonal
  0.6, 0.35, 0.15, 0.5,
]

export interface CalibrationFile {
  weights: Partial<Record<TimeSlot, number[]>>
  metrics?: Partial<Record<TimeSlot, { spearman: number; captureTop20: number; captureTop20Real: number; areas: number; samples: number }>>
  areas?: string[]
  generated?: string
}

const cal = calibrated as CalibrationFile

export function weightsFor(slot: TimeSlot): number[] {
  const w = cal.weights[slot] ?? cal.weights.all
  // si la calibración quedó vieja (otra cantidad de features) se usan los pesos iniciales
  return w && w.length === DEFAULT_WEIGHTS.length ? w : DEFAULT_WEIGHTS
}

export const calibration: CalibrationFile = cal
