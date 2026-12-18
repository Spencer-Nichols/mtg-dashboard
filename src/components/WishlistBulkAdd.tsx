'use client'

import { useState } from 'react'
import type { ResolvedRow } from '@/lib/wishlist-paste'
import SelectChevron from '@/components/SelectChevron'

type List = { id: string; name: string }
type Printing = { scryfallId: string; name: string; setCode: string; setName: string; price: number | null; collectorNumber?: string; rarity?: string; imageUrl?: string | null }
type ReviewRow = ResolvedRow & { checked: boolean }
export type BulkAddResult = { added: { name: string; price: number | null; imageUrl: string | null }[]; skipped: string[]; limitReached: boolean }

const PRINTINGS_PAGE = 20
const NEW_LIST = '__new'
const PLACEHOLDER = `1 Sol Ring (CMM) 410
4x Lightning Bolt
Rhystic Study
Smothering Tithe (RNA)`

function rowDetail(row: ReviewRow): string {
  if (row.status === 'duplicate') return 'Already on your wishlist'
  if (row.status === 'not_found') return 'Not found on Scryfall'
  const printing = `${row.setCode?.toUpperCase()} #${row.collectorNumber} · ${row.setName}`
  if (row.status === 'suggested') return `"${row.line}" not found. Closest match: ${printing}`
  return printing
}

export default function WishlistBulkAdd({ lists, defaultListId, onClose, onListCreated, onAdded }: {
  lists: List[]
  defaultListId: string
  onClose: () => void
  onListCreated: (list: List) => void
  onAdded: (result: BulkAddResult, listId: string | null) => void
}) {
  const [step, setStep] = useState<'paste' | 'review'>('paste')
  const [text, setText] = useState('')
  const [printing, setPrinting] = useState<'cheapest' | 'default'>('cheapest')
  const [listId, setListId] = useState(defaultListId)
  const [newListName, setNewListName] = useState('')
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [spotsLeft, setSpotsLeft] = useState(0)
  const [rateLimited, setRateLimited] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picker, setPicker] = useState<{ index: number; printings: Printing[] | null; sort: 'newest' | 'cheapest'; failed: boolean; shown: number } | null>(null)

  const lineCount = text.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('//')).length
  const checkedRows = rows.filter(r => r.checked)
  const checkedTotal = checkedRows.reduce((sum, r) => sum + (r.price ?? 0), 0)
  const listLabel = listId === NEW_LIST ? (newListName.trim() || 'a new list') : (lists.find(l => l.id === listId)?.name ?? 'No list')
  const counts = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {})

  async function review() {
    setLoading(true)
    setError(null)
    const res = await fetch('/api/wishlist/bulk/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, printing }),
    })
    const data = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok) {
      setError(data.error ?? 'Could not look up those cards')
      return
    }
    const spots = data.limit - data.count
    let remaining = spots
    const next: ReviewRow[] = (data.rows as ResolvedRow[]).map(r => {
      const checked = r.status === 'ready' && remaining > 0
      if (checked) remaining--
      return { ...r, checked }
    })
    setSpotsLeft(spots)
    setRateLimited(data.rateLimited === true)
    setRows(next)
    setStep('review')
  }

  function toggleRow(index: number) {
    const row = rows[index]
    if (!row.checked && checkedRows.length >= spotsLeft) {
      setError(`Only ${spotsLeft} spots left on your wishlist (100 max)`)
      return
    }
    setError(null)
    setRows(prev => prev.map((r, i) => (i === index ? { ...r, checked: !r.checked } : r)))
  }

  async function loadPrintings(index: number, sort: 'newest' | 'cheapest') {
    setPicker({ index, printings: null, sort, failed: false, shown: PRINTINGS_PAGE })
    const name = rows[index].name.replace(/ \([^)]*\)$/, '')
    const order = sort === 'cheapest' ? 'usd' : 'released'
    let printings: Printing[] | null = null
    try {
      const res = await fetch(`/api/card?q=${encodeURIComponent(name)}&prints=true&order=${order}`)
      const data = res.ok ? await res.json() : null
      if (Array.isArray(data)) printings = data
    } catch {
      printings = null
    }
    if (printings == null) console.error(`[bulk add] printings for "${name}" failed to load`)
    setPicker(prev => (prev?.index === index && prev.sort === sort ? { ...prev, printings: printings ?? [], failed: printings == null } : prev))
  }

  function pickPrinting(p: Printing) {
    if (!picker) return
    setRows(prev => prev.map((r, i) => (i === picker.index ? {
      ...r,
      name: p.name,
      scryfallId: p.scryfallId,
      setCode: p.setCode,
      setName: p.setName,
      collectorNumber: p.collectorNumber ?? null,
      price: p.price,
      imageUrl: p.imageUrl ?? null,
    } : r)))
    setPicker(null)
  }

  async function addChecked() {
    setLoading(true)
    setError(null)
    let targetListId: string | null = listId || null
    if (listId === NEW_LIST) {
      const res = await fetch('/api/wishlist/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newListName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setLoading(false)
        setError(data.error ?? 'Could not create the list')
        return
      }
      onListCreated(data)
      setListId(data.id)
      targetListId = data.id
    }
    const res = await fetch('/api/wishlist/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scryfallIds: checkedRows.map(r => r.scryfallId), listId: targetListId }),
    })
    const data = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok) {
      setError(data.error ?? 'Could not add the cards')
      return
    }
    onAdded(data, targetListId)
  }

  const sortedPrintings = picker?.printings && picker.sort === 'cheapest'
    ? [...picker.printings].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))
    : picker?.printings ?? null
  const visiblePrintings = sortedPrintings?.slice(0, picker?.shown ?? PRINTINGS_PAGE) ?? null
  const canReview = lineCount > 0 && !(listId === NEW_LIST && !newListName.trim())

  return (
    <div className="fixed inset-0 z-50 mb-0 flex bg-black/70 sm:items-center sm:justify-center sm:p-4" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full h-full sm:h-auto sm:max-h-[85vh] sm:max-w-2xl bg-stone-900 sm:border border-stone-700 sm:rounded-2xl shadow-2xl flex flex-col">
        <div className="flex items-center gap-2 px-2 sm:px-5 py-2 sm:py-3 border-b border-stone-800 shrink-0">
          {step === 'review' && (
            <button onClick={() => { setStep('paste'); setError(null) }} aria-label="Back to paste" className="w-11 h-11 flex items-center justify-center text-stone-400 hover:text-stone-200 text-xl">←</button>
          )}
          <h2 className="flex-1 text-stone-100 font-semibold truncate pl-2 sm:pl-0">{step === 'paste' ? 'Paste a card list' : `Review ${rows.length} cards`}</h2>
          <button onClick={onClose} aria-label="Close" className="w-11 h-11 flex items-center justify-center text-stone-500 hover:text-stone-300 text-2xl leading-none">×</button>
        </div>

        {step === 'paste' ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
            <label htmlFor="bulk-paste" className="text-sm text-stone-400">One card per line. Moxfield, Arena and plain names all work.</label>
            <textarea
              id="bulk-paste"
              autoFocus
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder={PLACEHOLDER}
              rows={9}
              className="w-full bg-stone-950 border border-stone-700 rounded-xl px-4 py-3 font-mono text-base sm:text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-600 resize-y"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5 text-xs text-stone-400">
                Add to
                <span className="relative">
                  <select
                    value={listId}
                    onChange={e => setListId(e.target.value)}
                    className="appearance-none w-full h-11 bg-stone-950 border border-stone-700 rounded-lg pl-3 pr-9 text-base sm:text-sm text-stone-200 focus:outline-none focus:border-amber-600 cursor-pointer"
                  >
                    <option value="">No list</option>
                    {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    <option value={NEW_LIST}>+ New list…</option>
                  </select>
                  <SelectChevron />
                </span>
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-stone-400">
                Lines with no set code
                <span className="relative">
                  <select
                    value={printing}
                    onChange={e => setPrinting(e.target.value as 'cheapest' | 'default')}
                    className="appearance-none w-full h-11 bg-stone-950 border border-stone-700 rounded-lg pl-3 pr-9 text-base sm:text-sm text-stone-200 focus:outline-none focus:border-amber-600 cursor-pointer"
                  >
                    <option value="cheapest">Cheapest printing</option>
                    <option value="default">Scryfall default printing</option>
                  </select>
                  <SelectChevron />
                </span>
              </label>
            </div>
            {listId === NEW_LIST && (
              <input
                value={newListName}
                onChange={e => setNewListName(e.target.value)}
                maxLength={60}
                placeholder="List name, e.g. Atraxa retool"
                aria-label="New list name"
                className="h-11 bg-stone-950 border border-stone-700 rounded-lg px-4 text-base sm:text-sm text-stone-100 placeholder-stone-500 focus:outline-none focus:border-amber-600"
              />
            )}
            <p className="text-xs text-stone-500">Quantities are ignored: the wishlist holds one of each card. Nothing is added until you review.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto">
            <div className="flex flex-wrap gap-1.5 px-4 sm:px-5 pt-3">
              {counts.ready > 0 && <span className="text-xs px-2.5 py-1 rounded-full bg-green-950/60 border border-green-900/60 text-green-300">{counts.ready} ready</span>}
              {counts.suggested > 0 && <span className="text-xs px-2.5 py-1 rounded-full bg-amber-950/60 border border-amber-800/60 text-amber-300">{counts.suggested} closest match</span>}
              {counts.not_found > 0 && <span className="text-xs px-2.5 py-1 rounded-full bg-red-950/60 border border-red-900/60 text-red-300">{counts.not_found} not found</span>}
              {counts.duplicate > 0 && <span className="text-xs px-2.5 py-1 rounded-full bg-stone-800 border border-stone-700 text-stone-300">{counts.duplicate} already on wishlist</span>}
            </div>
            {rateLimited && (
              <p className="mx-4 sm:mx-5 mt-2 text-xs text-amber-300">Scryfall asked us to slow down, so some cards may show their default printing or as not found. Wait a minute and review again.</p>
            )}
            <ul className="px-4 sm:px-5 py-2">
              {rows.map((row, i) => {
                const selectable = row.scryfallId != null && row.status !== 'duplicate'
                return (
                  <li key={`${row.line}-${i}`} className={`flex items-center gap-3 py-2 border-b border-stone-800 last:border-0 ${selectable ? '' : 'opacity-60'}`}>
                    <label className="w-11 h-11 -ml-2 flex items-center justify-center shrink-0">
                      <input
                        type="checkbox"
                        checked={row.checked}
                        disabled={!selectable}
                        onChange={() => toggleRow(i)}
                        aria-label={`Add ${row.name}`}
                        className="w-5 h-5 accent-amber-600"
                      />
                    </label>
                    {row.imageUrl
                      ? <img src={row.imageUrl} alt="" className="w-10 h-14 rounded object-cover shrink-0" />
                      : <div className="w-10 h-14 rounded bg-stone-800 shrink-0" />}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-stone-100 font-medium line-clamp-2">{row.name}</p>
                      <p className={`text-xs ${row.status === 'suggested' ? 'text-amber-300' : 'text-stone-500'} line-clamp-2`}>{rowDetail(row)}</p>
                    </div>
                    {selectable && (
                      <button onClick={() => loadPrintings(i, 'newest')} className="shrink-0 h-11 px-2 text-xs text-stone-400 hover:text-amber-300 transition-colors">Change</button>
                    )}
                    <span className="w-16 text-right font-mono text-sm text-green-400 shrink-0">{row.price != null ? `$${row.price.toFixed(2)}` : '—'}</span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="shrink-0 border-t border-stone-800 px-4 sm:px-5 pt-3 pb-6 sm:pb-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          {error && <p className="text-sm text-red-400 sm:flex-1">{error}</p>}
          {!error && (
            <p className="text-xs text-stone-400 sm:flex-1 text-center sm:text-left">
              {step === 'paste'
                ? `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`
                : `~$${checkedTotal.toFixed(2)} · to ${listLabel} · ${spotsLeft - checkedRows.length} spots left after`}
            </p>
          )}
          {step === 'paste' ? (
            <button
              onClick={review}
              disabled={!canReview || loading}
              className="h-12 sm:h-11 px-5 rounded-xl text-sm font-semibold bg-amber-600 text-stone-950 hover:bg-amber-500 disabled:opacity-50 transition-colors"
            >
              {loading ? 'Looking up cards…' : `Review ${lineCount} ${lineCount === 1 ? 'card' : 'cards'}`}
            </button>
          ) : (
            <button
              onClick={addChecked}
              disabled={checkedRows.length === 0 || loading}
              className="h-12 sm:h-11 px-5 rounded-xl text-sm font-semibold bg-amber-600 text-stone-950 hover:bg-amber-500 disabled:opacity-50 transition-colors"
            >
              {loading ? 'Adding…' : `Add ${checkedRows.length} ${checkedRows.length === 1 ? 'card' : 'cards'}`}
            </button>
          )}
        </div>
      </div>

      {picker && (
        <div className="fixed inset-0 z-[60] mb-0 flex bg-black/70 sm:items-center sm:justify-center sm:p-4" onClick={e => { if (e.target === e.currentTarget) setPicker(null) }}>
          <div className="w-full h-full sm:h-auto sm:max-h-[85vh] sm:max-w-3xl bg-stone-900 sm:border border-stone-700 sm:rounded-2xl shadow-2xl flex flex-col">
            <div className="flex items-center gap-2 px-2 sm:px-5 py-2 sm:py-3 border-b border-stone-800 shrink-0">
              <button onClick={() => setPicker(null)} aria-label="Back to review" className="sm:hidden w-11 h-11 flex items-center justify-center text-stone-400 text-xl">←</button>
              <h2 className="flex-1 text-stone-100 font-semibold truncate">{rows[picker.index].name} — choose printing</h2>
              <button onClick={() => setPicker(null)} aria-label="Close" className="hidden sm:flex w-11 h-11 items-center justify-center text-stone-500 hover:text-stone-300 text-2xl leading-none">×</button>
            </div>
            <div className="flex gap-2 px-4 sm:px-5 pt-3 shrink-0">
              {(['newest', 'cheapest'] as const).map(sort => (
                <button
                  key={sort}
                  onClick={() => { if (sort !== picker.sort) loadPrintings(picker.index, sort) }}
                  className={`h-11 sm:h-9 px-4 rounded-full text-sm border transition-colors ${picker.sort === sort ? 'bg-amber-900/60 border-amber-600 text-amber-300' : 'border-stone-700 text-stone-400 hover:text-stone-200'}`}
                >
                  {sort === 'newest' ? 'Newest' : 'Cheapest'}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {visiblePrintings == null ? (
                <p className="text-stone-500 text-sm">Loading printings…</p>
              ) : picker.failed ? (
                <div className="flex items-center gap-3">
                  <p className="text-red-400 text-sm">Couldn&apos;t load printings.</p>
                  <button onClick={() => loadPrintings(picker.index, picker.sort)} className="h-11 sm:h-9 px-4 rounded-full text-sm border border-amber-600 text-amber-300 hover:bg-amber-900/60 transition-colors">Retry</button>
                </div>
              ) : visiblePrintings.length === 0 ? (
                <p className="text-stone-500 text-sm">No printings found</p>
              ) : (
                <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {visiblePrintings.map(p => {
                    const current = p.scryfallId === rows[picker.index].scryfallId
                    return (
                      <button
                        key={p.scryfallId}
                        onClick={() => pickPrinting(p)}
                        className={`flex flex-col rounded-xl border-2 overflow-hidden text-left transition-colors ${current ? 'border-amber-500' : 'border-stone-700 hover:border-amber-600'}`}
                      >
                        {p.imageUrl ? <img src={p.imageUrl} alt="" className="w-full aspect-[63/88] object-cover" /> : <div className="w-full aspect-[63/88] bg-stone-800" />}
                        <div className="px-2 py-1.5 bg-stone-800 flex-1 flex flex-col gap-0.5">
                          <p className="text-xs text-stone-300 font-medium">{p.setName}</p>
                          <p className="text-xs text-stone-500 font-mono">{p.setCode.toUpperCase()} #{p.collectorNumber}{current ? ' · current' : ''}</p>
                          <span className="text-xs font-mono text-green-400">{p.price != null ? `$${p.price.toFixed(2)}` : 'no price'}</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
                {(sortedPrintings?.length ?? 0) > visiblePrintings.length && (
                  <button
                    onClick={() => setPicker(prev => (prev ? { ...prev, shown: prev.shown + PRINTINGS_PAGE } : prev))}
                    className="mt-4 w-full h-11 rounded-lg text-sm border border-stone-700 text-stone-300 hover:border-stone-500 transition-colors"
                  >
                    Show more ({(sortedPrintings?.length ?? 0) - visiblePrintings.length} left)
                  </button>
                )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
