import { useEffect, useId, useRef, useState } from 'react'
import { searchPlaces, type Suggestion } from '../lib/georef'

interface Props {
  onSelect: (s: Suggestion) => void
}

/** Combobox accesible (patrón ARIA 1.2) con sugerencias de la API Georef. */
export function SearchBox({ onSelect }: Props) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Suggestion[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const listId = useId()
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    const text = q.trim()
    if (text.length < 3) { setItems([]); setSearched(false); return }
    const t = setTimeout(async () => {
      abort.current?.abort()
      const ctrl = new AbortController()
      abort.current = ctrl
      setLoading(true)
      try {
        const r = await searchPlaces(text, ctrl.signal)
        if (!ctrl.signal.aborted) { setItems(r); setActive(r.length ? 0 : -1); setOpen(true); setSearched(true) }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  const choose = (s: Suggestion) => {
    setQ(s.label)
    setOpen(false)
    onSelect(s)
  }

  return (
    <div className="relative">
      <label htmlFor={`${listId}-input`} className="mb-1 block text-sm font-medium text-slate-700">
        Pueblo, ciudad o dirección
      </label>
      <input
        id={`${listId}-input`}
        type="search"
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        enterKeyHint="search"
        placeholder="Ej: Venado Tuerto, Rosario o Av. Corrientes 1500"
        className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 shadow-sm outline-none placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/30"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => items.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(items.length - 1, a + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
          else if (e.key === 'Enter' && open && items[active]) { e.preventDefault(); choose(items[active]) }
          else if (e.key === 'Escape') setOpen(false)
        }}
      />
      {loading && <span className="absolute right-3 top-9 text-xs text-slate-500" aria-live="polite">Buscando…</span>}
      {open && searched && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {items.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No encontré ese lugar. Probá con otro nombre o tocá el mapa.</li>}
          {items.map((s, i) => (
            <li
              key={`${s.label}-${s.detail}-${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-blue-50' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); choose(s) }}
              onMouseEnter={() => setActive(i)}
            >
              <div className="text-sm font-medium text-slate-900">{s.label}</div>
              <div className="text-xs text-slate-500">{s.detail}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
