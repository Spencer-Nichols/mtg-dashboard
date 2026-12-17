'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import LeagueModal, { ModalError, PrimaryButton } from '@/components/league/LeagueModal'
import { Sparkline, percentChange } from '@/components/league/PullSheet'
import OracleText from '@/components/OracleText'

interface BinderCard {
  id: string
  displayName: string
  baseName: string
  setCode: string
  setName: string | null
  foilType: string
  count: number
  price: number | null
  purchasePrice: number | null
  flaggedForRemoval: boolean
  imageUrl: string | null
  backImageUrl: string | null
  typeLine: string
}

interface PasteCard {
  id: string
  displayName: string
  foilType: string
  alreadyIn?: boolean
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

// Foil gets a rainbow sheen; etched gets a matte silver-gold one, like the real metallic etched frames
const FINISH_STYLES: Record<string, { sheen: string; ring: string }> = {
  foil: {
    sheen: 'linear-gradient(115deg, transparent 30%, rgba(167,139,250,0.22) 42%, rgba(96,165,250,0.2) 50%, rgba(52,211,153,0.18) 58%, transparent 70%)',
    ring: 'ring-1 ring-violet-400/40',
  },
  etched: {
    sheen: 'linear-gradient(115deg, transparent 25%, rgba(226,232,240,0.2) 40%, rgba(253,230,138,0.24) 50%, rgba(226,232,240,0.2) 60%, transparent 75%)',
    ring: 'ring-1 ring-amber-200/50',
  },
}

function money(n: number | null) {
  return n == null ? '—' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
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

function ClearBinderModal({ count, onClose, onCleared }: { count: number; onClose: () => void; onCleared: () => void }) {
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function clear() {
    setClearing(true)
    setError(null)
    const res = await fetch('/api/binder/pockets', { method: 'DELETE' })
    setClearing(false)
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error ?? 'Could not clear the binder')
      return
    }
    onCleared()
  }

  return (
    <LeagueModal title="Clear binder?" busy={clearing} onClose={onClose}>
      <p className="text-sm text-stone-300">
        All {count} card{count === 1 ? '' : 's'} come out of the binder. They stay in your Collection.
      </p>
      <ModalError error={error} />
      <div className="flex flex-col-reverse sm:flex-row gap-2">
        <button
          onClick={onClose}
          disabled={clearing}
          className="w-full px-4 py-3 rounded-xl text-sm font-medium border border-stone-700 text-stone-200 hover:border-stone-500 disabled:opacity-50 transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={clear}
          disabled={clearing}
          className="w-full px-4 py-3 rounded-xl text-sm font-medium bg-red-950/60 border border-red-800/60 text-red-200 hover:bg-red-900/60 disabled:opacity-50 transition-colors"
        >
          {clearing ? 'Clearing…' : 'Clear binder'}
        </button>
      </div>
    </LeagueModal>
  )
}

function paidLabel(purchasePrice: number) {
  return purchasePrice === 0 ? 'Booster pull' : money(purchasePrice)
}

// The sheet's sparkline starts at what was paid, then follows the recent price history
function sincePurchaseSeries(card: BinderCard, history: number[]) {
  if (card.purchasePrice == null) return history
  const recent = history.length > 0 ? history : card.price != null ? [card.price] : []
  return [card.purchasePrice, ...recent]
}

function CardSheet({ card, history, onClose, onRemoved, onFlagChanged }: {
  card: BinderCard
  history: number[]
  onClose: () => void
  onRemoved: () => void
  onFlagChanged: (flagged: boolean) => void
}) {
  const [saving, setSaving] = useState<'remove' | 'flag' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flipped, setFlipped] = useState(false)
  const finish = finishLabel(card.foilType)
  const finishStyle = FINISH_STYLES[card.foilType]
  const series = sincePurchaseSeries(card, history)
  const imageUrl = flipped && card.backImageUrl ? card.backImageUrl : card.imageUrl

  async function update(changes: { inBinder: boolean } | { flaggedForRemoval: boolean }, failure: string) {
    setError(null)
    const res = await fetch('/api/binder/pockets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: card.id, ...changes }),
    })
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error ?? failure)
      return false
    }
    return true
  }

  async function remove() {
    setSaving('remove')
    const ok = await update({ inBinder: false }, 'Could not take it out')
    setSaving(null)
    if (ok) onRemoved()
  }

  async function toggleFlag() {
    const next = !card.flaggedForRemoval
    setSaving('flag')
    const ok = await update({ flaggedForRemoval: next }, 'Could not save the flag')
    setSaving(null)
    if (ok) onFlagChanged(next)
  }

  return (
    <LeagueModal title={card.displayName} size="lg" busy={saving != null} onClose={onClose}>
      <div className="flex flex-col sm:flex-row gap-4">
        <div className={`relative w-48 sm:w-72 mx-auto sm:mx-0 sm:self-start aspect-[5/7] bg-stone-800 rounded-xl overflow-hidden shrink-0 ${finishStyle?.ring ?? ''}`}>
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt={card.displayName} className="w-full h-full object-cover" />
          ) : (
            <span className="h-full flex items-center justify-center p-3 text-center text-sm text-stone-400">{card.displayName}</span>
          )}
          {finishStyle && <span aria-hidden className="absolute inset-0 pointer-events-none" style={{ background: finishStyle.sheen }} />}
          {card.backImageUrl && (
            <button
              onClick={() => setFlipped(f => !f)}
              aria-label={flipped ? 'Show front face' : 'Show back face'}
              className="absolute top-2 right-2 w-10 h-10 rounded-full bg-black/70 text-stone-200 flex items-center justify-center text-lg hover:bg-black/90 transition-colors"
            >↺</button>
          )}
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm sm:text-base content-start">
            <dt className="text-stone-500">Price</dt>
            <dd className="font-mono text-stone-100">{money(card.price)}</dd>
            <dt className="text-stone-500">Set</dt>
            <dd className="text-stone-200">{card.setName ?? card.setCode.toUpperCase()}</dd>
            <dt className="text-stone-500">Finish</dt>
            <dd className="text-stone-200 capitalize">{finish ?? 'Non-foil'}</dd>
            {card.purchasePrice != null && (
              <>
                <dt className="text-stone-500">Paid</dt>
                <dd className="font-mono text-stone-400">{paidLabel(card.purchasePrice)}</dd>
              </>
            )}
            {card.count > 1 && (
              <>
                <dt className="text-stone-500">Copies</dt>
                <dd className="text-stone-200">{card.count}</dd>
              </>
            )}
          </dl>
          <OracleText name={card.baseName} />
          {series.length >= 2 && (
            <div className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between text-xs text-stone-400">
                {card.purchasePrice != null ? 'Since you paid, then last 14 days' : 'Last 14 days'} <ChangeLabel history={series} />
              </span>
              <div className="bg-stone-950 border border-stone-800 rounded-lg px-3 py-2">
                <Sparkline values={series} className="w-full h-12" />
              </div>
            </div>
          )}
          <div className="flex flex-col gap-2 sm:mt-auto">
            <ModalError error={error} />
            <button
              onClick={toggleFlag}
              disabled={saving != null}
              aria-pressed={card.flaggedForRemoval}
              className={`w-full px-4 py-3 rounded-xl text-sm font-medium border disabled:opacity-50 transition-colors ${card.flaggedForRemoval ? 'border-amber-600 bg-amber-950/40 text-amber-300' : 'border-stone-700 text-stone-200 hover:border-stone-500'}`}
            >
              {saving === 'flag' ? 'Saving…' : card.flaggedForRemoval ? '✓ Flagged to pull' : 'Flag to pull'}
            </button>
            <PrimaryButton onClick={remove} disabled={saving != null}>{saving === 'remove' ? 'Taking out…' : 'Take out of binder'}</PrimaryButton>
            <p className="text-xs text-stone-500 text-center">It stays in your Collection.</p>
          </div>
        </div>
      </div>
    </LeagueModal>
  )
}

function ChangeLabel({ history }: { history: number[] }) {
  const change = percentChange(history)
  if (change == null) return null
  const rising = change >= 0
  return <span className={`font-mono ${rising ? 'text-green-400' : 'text-red-400'}`}>{rising ? '▲' : '▼'}{Math.abs(change).toFixed(1)}%</span>
}

// What the cards in the binder now were worth on each day of the history window. A card with no price
// on a day uses its last known price, or its first one if the history starts later.
function valueSeries(cards: BinderCard[], history: Record<string, { date: string; price: number }[]>) {
  const dates = [...new Set(cards.flatMap(c => (history[c.displayName] ?? []).map(h => h.date.slice(0, 10))))].sort()
  if (dates.length < 2) return []
  const totals = dates.map(() => 0)
  for (const c of cards) {
    const points = history[c.displayName] ?? []
    if (points.length === 0) {
      dates.forEach((_, i) => { totals[i] += cardValue(c) })
      continue
    }
    const byDate = new Map(points.map(h => [h.date.slice(0, 10), h.price]))
    let price = points[0].price
    dates.forEach((d, i) => {
      price = byDate.get(d) ?? price
      totals[i] += price * c.count
    })
  }
  return dates.map((date, i) => ({ date, value: totals[i] }))
}

function shortDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function ValueStrip({ value, count, series }: { value: number; count: number; series: { date: string; value: number }[] }) {
  const hasSeries = series.length >= 2
  const change = hasSeries ? series[series.length - 1].value - series[0].value : null
  const changePct = change != null && series[0].value > 0 ? (change / series[0].value) * 100 : null
  const rising = (change ?? 0) >= 0
  const changeText = change != null && changePct != null
    ? `${rising ? '▲' : '▼'} ${money(Math.abs(change))} · ${Math.abs(changePct).toFixed(1)}%`
    : null

  return (
    <section aria-label="Binder value" className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-7 rounded-2xl border border-stone-800 bg-stone-900 p-4 sm:px-6 sm:py-5">
      <div className="shrink-0">
        <p className="hidden sm:block text-xs uppercase tracking-widest text-stone-400">Binder value</p>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-mono text-2xl sm:text-3xl text-stone-100">{money(value)}</p>
          {changePct != null && <span className={`sm:hidden font-mono text-sm ${rising ? 'text-green-400' : 'text-red-400'}`}>{rising ? '▲' : '▼'} {Math.abs(changePct).toFixed(1)}%</span>}
        </div>
        <p className="hidden sm:block mt-0.5 text-sm text-stone-400">
          {changeText && <><span className={`font-mono ${rising ? 'text-green-400' : 'text-red-400'}`}>{changeText}</span> last {series.length} days · </>}
          {count} card{count === 1 ? '' : 's'}
        </p>
      </div>
      {hasSeries && (
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <Sparkline values={series.map(p => p.value)} className="w-full h-14 sm:h-16" />
          <div className="hidden sm:flex justify-between text-[11px] text-stone-400">
            <span>{shortDate(series[0].date)}</span>
            <span>{shortDate(series[series.length - 1].date)}</span>
          </div>
        </div>
      )}
      <p className="sm:hidden text-xs text-stone-400">
        {change != null && <>{rising ? '▲' : '▼'} {money(Math.abs(change))} in {series.length} days · </>}
        {count} card{count === 1 ? '' : 's'}
      </p>
    </section>
  )
}

function CardTile({ card, history, onOpen }: { card: BinderCard; history: number[]; onOpen: () => void }) {
  const finish = finishLabel(card.foilType)
  const finishStyle = FINISH_STYLES[card.foilType]
  const copies = card.count > 1 ? `${card.count}×` : null
  const extras = [finish, copies].filter(Boolean).join(' · ')
  const flagNote = card.flaggedForRemoval ? ', flagged to pull' : ''
  return (
    <button
      onClick={onOpen}
      aria-label={`${card.displayName}, ${money(card.price)}${extras ? `, ${extras}` : ''}${flagNote}`}
      className="group flex flex-col gap-1.5 text-left min-w-0"
    >
      <span className={`relative block w-full aspect-[5/7] bg-stone-800 rounded-lg overflow-hidden border border-stone-800 group-hover:border-amber-700/70 shadow-lg shadow-black/40 transition-colors ${finishStyle?.ring ?? ''}`}>
        {card.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.imageUrl} alt="" loading="lazy" className={`w-full h-full object-cover ${card.flaggedForRemoval ? 'opacity-45' : ''}`} />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs text-stone-400">{card.displayName}</span>
        )}
        {finishStyle && <span aria-hidden className="absolute inset-0 pointer-events-none" style={{ background: finishStyle.sheen }} />}
        {card.flaggedForRemoval && (
          <span aria-hidden className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-amber-500 text-stone-950 text-xs font-bold uppercase tracking-wide">Pull</span>
        )}
      </span>
      <span className="flex items-baseline justify-between gap-2 px-0.5 text-sm">
        <span className="font-mono text-stone-100">{money(card.price)}</span>
        <span className="text-xs"><ChangeLabel history={history} /></span>
      </span>
      {copies && <span className="-mt-1 px-0.5 text-xs text-stone-400">{copies}</span>}
    </button>
  )
}

interface CollectionEntry {
  id: string
  displayName: string
  setCode: string
  scryfallId: string | null
  foilType: string
  snapshotPrice: number
  inBinder?: boolean
}

const MAX_RESULTS = 30

function AddCardSheet({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [entries, setEntries] = useState<CollectionEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [savingId, setSavingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/binder')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(d => setEntries(d.entries ?? []))
      .catch(e => {
        console.error('[binder] collection load failed', e)
        setError('Could not load your Collection')
        setEntries([])
      })
  }, [])

  async function add(entry: CollectionEntry) {
    setSavingId(entry.id)
    setError(null)
    const res = await fetch('/api/binder/pockets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: entry.id, inBinder: true }),
    })
    setSavingId(null)
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error ?? 'Could not add it')
      return
    }
    setAdded(prev => new Set(prev).add(entry.id))
    onAdded()
  }

  const needle = query.trim().toLowerCase()
  const matches = needle
    ? (entries ?? []).filter(e => e.displayName.toLowerCase().includes(needle)).sort((a, b) => b.snapshotPrice - a.snapshotPrice).slice(0, MAX_RESULTS)
    : []

  return (
    <LeagueModal title="Add to binder" onClose={onClose}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="binder-add-search" className="text-xs text-stone-400">Search your Collection</label>
        <input
          id="binder-add-search"
          type="search"
          autoFocus
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Card name"
          className="h-11 rounded-lg border border-stone-700 bg-stone-800 px-3 text-base text-stone-100 placeholder-stone-500 focus:outline-none focus:border-amber-600"
        />
      </div>
      <ModalError error={error} />
      {entries === null && <p className="text-sm text-stone-400">Loading your Collection…</p>}
      {entries && needle && matches.length === 0 && <p className="text-sm text-stone-400">No cards in your Collection match “{query.trim()}”.</p>}
      {matches.length > 0 && (
        <ul className="-mx-5 border-t border-stone-800">
          {matches.map(e => {
            const inBinder = e.inBinder || added.has(e.id)
            const finish = finishLabel(e.foilType)
            return (
              <li key={e.id} className="flex items-center gap-3 px-5 py-2 border-b border-stone-800">
                <div className="w-9 aspect-[5/7] rounded bg-stone-800 overflow-hidden shrink-0">
                  {e.scryfallId && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`https://api.scryfall.com/cards/${e.scryfallId}?format=image&version=small`} alt="" loading="lazy" className="w-full h-full object-cover" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-stone-100 truncate">{e.displayName}</p>
                  <p className="text-xs text-stone-400 font-mono">{e.setCode.toUpperCase()}{finish && ` · ${finish}`}</p>
                </div>
                <span className="w-20 text-right text-sm font-mono text-stone-200">{money(e.snapshotPrice)}</span>
                {inBinder ? (
                  <span className="w-24 text-center text-sm text-stone-400">✓ In binder</span>
                ) : (
                  <button
                    onClick={() => add(e)}
                    disabled={savingId === e.id}
                    className="w-24 min-h-10 rounded-lg border border-amber-700/60 bg-amber-950/60 text-sm font-semibold text-amber-200 hover:bg-amber-900/60 disabled:opacity-50 transition-colors"
                  >
                    {savingId === e.id ? 'Adding…' : 'Add'}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-xs text-stone-500">Only cards in your Collection show here. Not there yet? Add it on the <Link href="/collection" className="text-amber-500 hover:text-amber-400">Collection</Link> page first.</p>
    </LeagueModal>
  )
}

function PasteModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<PastePreview | null>(null)
  const [addMissing, setAddMissing] = useState(false)
  const [mode, setMode] = useState<'add' | 'replace'>('add')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(confirm: boolean) {
    setBusy(true)
    setError(null)
    const res = await fetch('/api/binder/pockets/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, confirm, addMissing, mode }),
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

  const missingCount = preview && addMissing ? preview.missing.length : 0
  const totalInBinder = preview ? preview.matched.length + missingCount : 0
  const newToBinder = preview ? preview.matched.filter(c => !c.alreadyIn).length + missingCount : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={busy ? undefined : onClose}>
      <div className="bg-stone-900 border border-stone-700 rounded-2xl w-full max-w-lg md:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-800">
          <p className="font-semibold text-stone-100">{preview ? 'Check your binder' : 'Paste cards'}</p>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-stone-500 hover:text-stone-200 text-xl leading-none">×</button>
        </div>

        <div className="p-5 flex flex-col gap-4 overflow-y-auto">
          {!preview ? (
            <>
              <div role="radiogroup" aria-label="What the paste does" className="grid grid-cols-2 gap-2">
                {([
                  ['add', 'Add to binder', 'Keeps what’s there'],
                  ['replace', 'Replace binder', 'Binder matches the list exactly'],
                ] as const).map(([value, title, hint]) => (
                  <button
                    key={value}
                    role="radio"
                    aria-checked={mode === value}
                    onClick={() => setMode(value)}
                    className={`text-left rounded-xl border px-3 py-2.5 transition-colors ${mode === value ? 'border-amber-600 bg-amber-950/50 text-amber-200' : 'border-stone-700 text-stone-200 hover:border-stone-500'}`}
                  >
                    <span className="block text-sm font-semibold">{title}</span>
                    <span className={`block text-xs ${mode === value ? 'text-stone-200' : 'text-stone-400'}`}>{hint}</span>
                  </button>
                ))}
              </div>
              <textarea
                autoFocus
                value={text}
                onChange={e => setText(e.target.value)}
                rows={12}
                aria-label="Card list"
                placeholder={'1 Sol Ring (CMM) 410 *F*\n1 The One Ring (LTR) 246\n1 Rhystic Study (PCY) 45 *E*\n…'}
                className="bg-stone-800 border border-stone-700 rounded-lg px-3 py-2.5 text-sm font-mono text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-600"
              />
              <p className="text-xs text-stone-500">One card per line: name, set code in brackets, collector number. Add *F* for foil or *E* for etched. The quantity in front is optional.</p>
            </>
          ) : (
            <>
              <p className="text-sm text-stone-300">
                {mode === 'replace'
                  ? <><span className="font-semibold text-stone-100">{totalInBinder}</span> cards will be in your binder.</>
                  : <><span className="font-semibold text-stone-100">{newToBinder}</span> card{newToBinder === 1 ? '' : 's'} will be added to your binder{totalInBinder > newToBinder && ` (${totalInBinder - newToBinder} already there)`}.</>}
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
  const [history, setHistory] = useState<Record<string, { date: string; price: number }[]>>({})
  const [error, setError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<BinderCard | null>(null)
  const [pasting, setPasting] = useState(false)
  const [adding, setAdding] = useState(false)
  const [clearing, setClearing] = useState(false)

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
    fetch('/api/binder/card-history')
      .then(r => (r.ok ? r.json() : {}))
      .then(setHistory)
      .catch(() => {})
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
  const historyFor = (c: BinderCard) => (history[c.displayName] ?? []).map(h => h.price)
  const selectedHistory = selected ? historyFor(selected) : []

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-stone-100">Binder</h1>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setAdding(true)}
            className="min-h-10 text-sm font-semibold px-4 rounded-lg border border-amber-700/60 bg-amber-950/60 text-amber-200 hover:bg-amber-900/60 transition-colors"
          >
            + Add card
          </button>
          <button
            onClick={() => setPasting(true)}
            className="min-h-10 text-sm font-semibold px-4 rounded-lg border border-amber-800/60 text-amber-500 hover:border-amber-500 hover:text-amber-400 transition-colors"
          >
            Paste list
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {cards && cards.length > 0 && <ValueStrip value={totalValue} count={totalCount} series={valueSeries(cards, history)} />}

      {cards === null && (
        <div className="flex flex-col gap-3" aria-label="Loading binder">
          <div className="h-64 bg-stone-900 border border-stone-800 rounded-xl animate-pulse" />
          <div className="h-64 bg-stone-900 border border-stone-800 rounded-xl animate-pulse" />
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

      {groups.map(g => {
        const open = !collapsed.has(g.title)
        return (
          <section key={g.title} className="flex flex-col gap-2">
            <h2>
              <button
                onClick={() => toggleGroup(g.title)}
                aria-expanded={open}
                className="min-h-11 flex items-center gap-2.5 text-base sm:text-lg text-stone-100 uppercase tracking-wider hover:text-amber-200 transition-colors"
              >
                <span aria-hidden className={`text-stone-500 text-sm transition-transform ${open ? '' : '-rotate-90'}`}>▾</span>
                {g.title}
                <span className="font-sans normal-case tracking-normal text-sm text-stone-400">{g.count} card{g.count === 1 ? '' : 's'}</span>
                <span className="font-mono normal-case tracking-normal text-sm text-amber-400">{money(g.value)}</span>
              </button>
            </h2>
            {open && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {g.cards.map(c => (
                  <CardTile key={c.id} card={c} history={historyFor(c)} onOpen={() => setSelected(c)} />
                ))}
              </div>
            )}
          </section>
        )
      })}

      {cards && cards.length > 0 && (
        <div className="flex justify-center pt-6 border-t border-stone-800">
          <button
            onClick={() => setClearing(true)}
            className="min-h-10 px-4 text-sm text-stone-400 hover:text-red-400 transition-colors"
          >
            Clear binder
          </button>
        </div>
      )}

      {clearing && (
        <ClearBinderModal
          count={totalCount}
          onClose={() => setClearing(false)}
          onCleared={() => {
            setClearing(false)
            setCards([])
          }}
        />
      )}
      {selected && (
        <CardSheet
          card={selected}
          history={selectedHistory}
          onClose={() => setSelected(null)}
          onRemoved={() => {
            setSelected(null)
            setCards(prev => prev?.filter(c => c.id !== selected.id) ?? null)
          }}
          onFlagChanged={flagged => {
            const updated = { ...selected, flaggedForRemoval: flagged }
            setSelected(updated)
            setCards(prev => prev?.map(c => (c.id === updated.id ? updated : c)) ?? null)
          }}
        />
      )}
      {adding && <AddCardSheet onClose={() => setAdding(false)} onAdded={load} />}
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
