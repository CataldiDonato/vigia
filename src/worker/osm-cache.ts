/**
 * Caché de descargas de OpenStreetMap en IndexedDB (30 días). Si IndexedDB no está disponible
 * (navegación privada, almacenamiento bloqueado) simplemente no cachea.
 */
import type { OsmElement } from '../lib/poi'

const DB = 'vigia'
const STORE = 'osm'
const TTL = 30 * 24 * 3600 * 1000

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function cacheGet(key: string): Promise<OsmElement[] | null> {
  try {
    const db = await open()
    const v = await new Promise<{ t: number; els: OsmElement[] } | undefined>((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key)
      r.onsuccess = () => resolve(r.result as { t: number; els: OsmElement[] } | undefined)
      r.onerror = () => reject(r.error)
    })
    db.close()
    if (!v || Date.now() - v.t > TTL) return null
    return v.els
  } catch {
    return null
  }
}

export async function cachePut(key: string, els: OsmElement[]): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ t: Date.now(), els }, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // sin caché: no pasa nada
  }
}
