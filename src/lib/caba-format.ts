/** Formato compartido entre el script que genera caba.bin y el worker que lo lee. */

/** [oeste, sur, este, norte] */
export const CABA_BBOX = [-58.545, -34.71, -58.33, -34.52] as const

export const CRIME_TYPES = [
  { id: 'robo', source: 'Robo', label: 'Robos', color: '#ef4444' },
  { id: 'hurto', source: 'Hurto', label: 'Hurtos', color: '#f59e0b' },
  { id: 'lesiones', source: 'Lesiones', label: 'Lesiones dolosas', color: '#a855f7' },
  { id: 'amenazas', source: 'Amenazas', label: 'Amenazas', color: '#3b82f6' },
  { id: 'homicidios', source: 'Homicidios', label: 'Homicidios', color: '#111827' },
  { id: 'vialidad', source: 'Vialidad', label: 'Siniestros viales', color: '#14b8a6' },
] as const

export type CrimeTypeId = (typeof CRIME_TYPES)[number]['id']

export const DAYS = ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO', 'DOMINGO'] as const

export const FLAG_ARMA = 1
export const FLAG_MOTO = 2
export const FLAG_AUTOMOTOR = 4
export const FLAG_LAST_YEAR = 8
