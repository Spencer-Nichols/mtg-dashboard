'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CardImageGrid, CardViewToggle, useCardViewMode, useHoverPreview } from '@/components/CardImages'

interface BinderCard {
  id: string
  displayName: string
  setCode: string
  setName: string | null
  foilType: string
  count: number
  price: number | null
  imageUrl: string | null
  typeLine: string
}

interface PasteCard {
  id: string
  displayName: string
  foilType: string
}

interface MissingCard {
  key: string
  displayName: string
  setCode: string
  collectorNumber: string
  foilType: string
  price: number | null
}

interface PastePreview {
  matched: PasteCard[]
  missing: MissingCard[]
  unresolved: string[]
  removed: PasteCard[]
}

const TYPE_GROUPS = ['Planeswalkers', 'Creatures', 'Sorceries', 'Instants', 'Enchantments', 'Artifacts', 'Battles', 'Lands', 'Other'] as const

function typeGroup(typeLine: string): string {
  const front = typeLine.split(' // ')[0]
  if (front.includes('Creature')) return 'Creatures'
  if (front.includes('Planeswalker')) return 'Planeswalkers'
  if (front.includes('Battle')) return 'Battles'
  if (front.includes('Land')) return 'Lands'
  if (front.includes('Instant')) return 'Instants'
  if (front.includes('Sorcery')) return 'Sorceries'
  if (front.includes('Artifact')) return 'Artifacts'
  if (front.includes('Enchantment')) return 'Enchantments'
  return 'Other'
}

function money(n: number | null) {
  return n == null ? '—' : `$${n.toFixed(2)}`
}

function finishLabel(foilType: string) {
  if (foilType === 'foil') return 'foil'
  if (foilType === 'etched') return 'etched'
  return null
}

function cardValue(c: BinderCard) {
  return (c.price ?? 0) * c.count
}

function groupCards(cards: BinderCard[]) {
  const byGroup = new Map<string, BinderCard[]>()
  for (const c of cards) {
    const group = typeGroup(c.typeLine)
    byGroup.set(group, [...(byGroup.get(group) ?? []), c])
  }
  return TYPE_GROUPS
    .filter(title => byGroup.has(title))
    .map(title => {
      const groupCards = byGroup.get(title)!.sort((a, b) => (b.price ?? -1) - (a.price ?? -1))
      const count = groupCards.reduce((n, c) => n + c.count, 0)
      const value = groupCards.reduce((sum, c) => sum + cardValue(c), 0)
      return { title, cards: groupCards, count, value }
    })
}

function CardModal({ card, onClose, onRemoved }: { card: BinderCard; onClose: () => void; onRemoved: () => void }) {
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const finish = finishLabel(card.foilType)

  async function remove() {
    setRemoving(true)
    setError(null)
    const res = await fetch('/api/binder/pockets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: card.id, inBinder: false }),
    })
    setRemoving(false)
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error ?? 'Could not remove it')
      return
    }
    onRemoved()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-stone-900 border border-stone-700 rounded-2xl w-full max-w-sm flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-stone-800">
          <div className="min-w-0">
            <p className="font-semibold text-stone-100">{card.displayName}</p>
            <p className="text-xs text-stone-500">{card.setName ?? card.setCode.toUpperCase()}{finish && ` · ${finish}`}{card.count > 1 && ` · ${card.count} copies`}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-stone-500 hover:text-stone-200 text-xl leading-none">×</button>
        </div>
        <div className="p-5 flex flex-col gap-4">
          {card.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={card.imageUrl} alt={card.displayName} className="w-full max-w-64 mx-auto rounded-xl shadow-2xl" />
          )}
          <p className="text-center font-mono text-lg text-stone-100">{money(card.price)}</p>
          {error && <p className="text-sm text-red-400 text-center">{error}</p>}
          <button
            onClick={remove}
            disabled={removing}
            className="text-sm px-3 py-2 rounded-lg border border-stone-700 text-stone-300 hover:border-stone-500 hover:text-stone-100 transition-colors disabled:opacity-50"
          >
            {removing ? 'Removing…' : 'Take out of binder'}
          </button>
          <p className="text-xs text-stone-500 text-center">It stays in your Collection.</p>
        </div>
      </div>
    </div>
  )
}

function PasteModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<PastePreview | null>(null)
  const [addMissing, setAddMissing] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(confirm: boolean) {
    setBusy(true)
    setError(null)
    const res = await fetch('/api/binder/pockets/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, confirm, addMissing }),
    })
    const data = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      setError(data.error ?? 'Something went wrong')
      return
    }
    if (confirm) onSaved()
    else setPreview(data)
  }

  const totalInBinder = preview ? preview.matched.length + (addMissing ? preview.missing.length : 0) : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={busy ? undefined : onClose}>
      <div className="bg-stone-900 border border-stone-700 rounded-2xl w-full max-w-lg md:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-800">
          <p className="font-semibold text-stone-100">{preview ? 'Check your binder' : 'Paste what’s in your binder'}</p>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-stone-500 hover:text-stone-200 text-xl leading-none">×</button>
        </div>

        <div className="p-5 flex flex-col gap-4 overflow-y-auto">
          {!preview ? (
            <>
              <textarea
                autoFocus
                value={text}
                onChange={e => setText(e.target.value)}
                rows={12}
                aria-label="Card list"
                placeholder={'1 Sol Ring (CMM) 410 *F*\n1 The One Ring (LTR) 246\n1 Rhystic Study (PCY) 45 *E*\n…'}
                className="bg-stone-800 border border-stone-700 rounded-lg px-3 py-2.5 text-sm font-mono text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-600"
              />
              <p className="text-xs text-stone-500">One card per line: name, set code in brackets, collector number. Add *F* for foil or *E* for etched. The quantity in front is optional. Saving replaces what’s in your binder now.</p>
            </>
          ) : (
            <>
              <p className="text-sm text-stone-300">
                <span className="font-semibold text-stone-100">{totalInBinder}</span> cards will be in your binder.
              </p>

              {preview.missing.length > 0 && (
                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-2 text-sm text-stone-200">
                    <input type="checkbox" checked={addMissing} onChange={e => setAddMissing(e.target.checked)} className="accent-amber-600 w-4 h-4" />
                    Add {preview.missing.length} card{preview.missing.length === 1 ? '' : 's'} that aren’t in your Collection yet
                  </label>
                  <ul className="bg-stone-800/60 border border-stone-800 rounded-lg divide-y divide-stone-800 text-sm max-h-48 overflow-y-auto">
                    {preview.missing.map(c => (
                      <li key={c.key} className="flex items-center gap-2 px-3 py-1.5">
                        <span className="flex-1 min-w-0 truncate text-stone-200">{c.displayName}</span>
                        <span className="text-xs text-stone-500 font-mono">{c.setCode.toUpperCase()} {c.collectorNumber}{finishLabel(c.foilType) && ` · ${finishLabel(c.foilType)}`}</span>
                        <span className="text-xs text-stone-400 font-mono w-16 text-right">{money(c.price)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.removed.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-stone-200">{preview.removed.length} card{preview.removed.length === 1 ? '' : 's'} will come out of the binder (they stay in your Collection)</p>
                  <ul className="bg-stone-800/60 border border-stone-800 rounded-lg divide-y divide-stone-800 text-sm max-h-40 overflow-y-auto">
                    {preview.removed.map(c => (
                      <li key={c.id} className="px-3 py-1.5 text-stone-300 truncate">{c.displayName}</li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.unresolved.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-amber-400">Couldn’t find {preview.unresolved.length} line{preview.unresolved.length === 1 ? '' : 's'}. These are skipped.</p>
                  <ul className="bg-stone-800/60 border border-stone-800 rounded-lg divide-y divide-stone-800 text-sm font-mono max-h-40 overflow-y-auto">
                    {preview.unresolved.map((line, i) => (
                      <li key={`${line}-${i}`} className="px-3 py-1.5 text-stone-400 truncate">{line}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t border-stone-800">
          {preview && (
            <button onClick={() => setPreview(null)} disabled={busy} className="text-sm px-4 py-2 rounded-lg text-stone-400 hover:text-stone-200 transition-colors">
              Back
            </button>
          )}
          <button
            onClick={() => send(!!preview)}
            disabled={busy || !text.trim()}
            className="text-sm font-semibold px-4 py-2 rounded-lg bg-amber-600 text-stone-950 hover:bg-amber-500 transition-colors disabled:opacity-50"
          >
            {busy ? (preview ? 'Saving…' : 'Looking up cards…') : preview ? 'Save binder' : 'Preview'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function BinderPage() {
  const [cards, setCards] = useState<BinderCard[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<BinderCard | null>(null)
  const [pasting, setPasting] = useState(false)
  const [viewMode, setViewMode] = useCardViewMode('tnk:binder-pockets:view')
  const preview = useHoverPreview()

  async function load() {
    const res = await fetch('/api/binder/pockets')
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      setError(data.error ?? 'Could not load your binder')
      setCards([])
      return
    }
    setError(null)
    setCards(data.cards)
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [])

  function toggleGroup(title: string) {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  }

  const groups = groupCards(cards ?? [])
  const totalCount = groups.reduce((n, g) => n + g.count, 0)
  const totalValue = groups.reduce((sum, g) => sum + g.value, 0)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-stone-100">Binder</h1>
          {cards && cards.length > 0 && (
            <p className="text-sm text-stone-400">
              <span className="font-mono font-semibold text-stone-100">{money(totalValue)}</span> · {totalCount} card{totalCount === 1 ? '' : 's'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {cards && cards.length > 0 && <CardViewToggle mode={viewMode} onChange={setViewMode} />}
          <button
            onClick={() => setPasting(true)}
            className="text-sm font-semibold px-3 py-1.5 rounded-lg border border-amber-800/60 text-amber-500 hover:border-amber-500 hover:text-amber-400 transition-colors"
          >
            Paste list
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {cards === null && (
        <div className="flex flex-col gap-3" aria-label="Loading binder">
          {[0, 1, 2].map(i => <div key={i} className="h-24 bg-stone-900 border border-stone-800 rounded-xl animate-pulse" />)}
        </div>
      )}

      {cards && cards.length === 0 && !error && (
        <div className="bg-stone-900 border border-stone-800 rounded-xl px-6 py-10 text-center flex flex-col gap-2 items-center">
          <p className="text-stone-300 font-semibold">Your binder is empty</p>
          <p className="text-sm text-stone-500 max-w-md">
            Paste the list of what’s in your real binder, or open a card in your <Link href="/collection" className="text-amber-500 hover:text-amber-400">Collection</Link> and tick “In binder”.
          </p>
          <p className="text-xs text-stone-600 max-w-md">Looking for all your cards? They’re under Collection now.</p>
        </div>
      )}

      {groups.map(g => (
        <div key={g.title} className="flex flex-col gap-1.5">
          <h2>
            <button
              onClick={() => toggleGroup(g.title)}
              aria-expanded={!collapsed.has(g.title)}
              className="flex items-center gap-2 text-xs text-stone-300 uppercase tracking-widest hover:text-stone-100 transition-colors"
            >
              <span aria-hidden className={`text-stone-500 transition-transform ${collapsed.has(g.title) ? '-rotate-90' : ''}`}>▾</span>
              {g.title} <span className="text-stone-500">· {g.count} · <span className="font-mono normal-case tracking-normal">{money(g.value)}</span></span>
            </button>
          </h2>
          {!collapsed.has(g.title) && (
            <div className="bg-stone-900 border border-stone-800 rounded-xl">
              {viewMode === 'images' ? (
                <CardImageGrid items={g.cards.map(c => ({
                  key: c.id,
                  name: c.displayName,
                  imageUrl: c.imageUrl,
                  qty: c.count,
                  caption: <><span className="font-mono text-stone-300">{money(c.price)}</span>{finishLabel(c.foilType) && <span className="text-amber-500"> · {finishLabel(c.foilType)}</span>}</>,
                  onClick: () => setSelected(c),
                }))} />
              ) : (
                g.cards.map(c => (
                  <button
                    key={c.id}
                    {...preview.bind(c.imageUrl)}
                    onClick={() => setSelected(c)}
                    className="w-full flex items-center gap-3 px-4 py-2 border-b border-stone-800 last:border-b-0 text-sm text-left hover:bg-stone-800/50 transition-colors"
                  >
                    <span className="w-6 font-mono text-stone-500">{c.count}</span>
                    <span className="flex-1 min-w-0 truncate text-stone-100">{c.displayName}</span>
                    {finishLabel(c.foilType) && <span className="text-xs px-1 py-0.5 rounded bg-amber-950/60 text-amber-500 font-mono border border-amber-900/40">{finishLabel(c.foilType)}</span>}
                    <span className="hidden sm:inline text-xs text-stone-500 font-mono">{c.setCode.toUpperCase()}</span>
                    <span className="w-16 text-right font-mono text-stone-300">{money(c.price)}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      ))}

      {preview.element}
      {selected && (
        <CardModal
          card={selected}
          onClose={() => setSelected(null)}
          onRemoved={() => {
            setSelected(null)
            setCards(prev => prev?.filter(c => c.id !== selected.id) ?? null)
          }}
        />
      )}
      {pasting && (
        <PasteModal
          onClose={() => setPasting(false)}
          onSaved={() => {
            setPasting(false)
            setCards(null)
            load()
          }}
        />
      )}
    </div>
  )
}
