'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import DeckIdeaModal from '@/components/DeckIdeaModal'

interface DeckIdeaSummary {
  id: string
  name: string
  commanders: string[]
  artUrl: string | null
  cheapestTotal: number | null
  unpricedCount: number
  weekDelta: number | null
  pendingCheapest: number
}

const LS_DECK_IDEAS = 'tnk:deck-ideas'
const POLL_MS = 5000
const MAX_POLLS = 36

function formatDelta(delta: number | null) {
  if (delta == null || Math.abs(delta) < 0.01) return { text: '— 7d', className: 'text-stone-500' }
  return delta < 0
    ? { text: `▼ $${Math.abs(delta).toFixed(2)} 7d`, className: 'text-green-400' }
    : { text: `▲ $${delta.toFixed(2)} 7d`, className: 'text-red-400' }
}

export default function DeckIdeasWidget() {
  const router = useRouter()
  const [decks, setDecks] = useState<DeckIdeaSummary[] | null>(() => {
    if (typeof window === 'undefined') return null
    try { const c = localStorage.getItem(LS_DECK_IDEAS); return c ? JSON.parse(c) : null } catch { return null }
  })
  const [max, setMax] = useState(3)
  const [adding, setAdding] = useState(false)

  function load() {
    return fetch('/api/deck-ideas')
      .then(r => r.json())
      .then(data => {
        if (!Array.isArray(data.decks)) return
        setDecks(data.decks)
        setMax(data.max)
        try { localStorage.setItem(LS_DECK_IDEAS, JSON.stringify(data.decks)) } catch {}
      })
  }

  useEffect(() => { load() }, [])

  const pricing = decks?.some(d => d.pendingCheapest > 0)
  useEffect(() => {
    if (!pricing) return
    let polls = 0
    const timer = setInterval(() => {
      if (++polls >= MAX_POLLS) clearInterval(timer)
      load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [pricing])

  if (decks == null) return null

  return (
    <section id="deck-ideas" className="bg-stone-900 border border-stone-800 rounded-xl p-5">
      <div className="flex items-center justify-between mb-3 min-h-[44px]">
        <h2 className="text-sm tracking-wider text-stone-200">Deck Ideas</h2>
        {decks.length > 0 && decks.length < max && (
          <button onClick={() => setAdding(true)} className="min-h-[44px] text-sm font-semibold text-amber-500 hover:text-amber-400 transition-colors">
            + Add deck
          </button>
        )}
      </div>

      {decks.length === 0 ? (
        <div className="border border-dashed border-stone-700 rounded-lg p-5 flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-stone-400">Paste a Moxfield list to see what a deck would cost.</p>
          <button
            onClick={() => setAdding(true)}
            className="text-xs font-semibold text-amber-200 bg-amber-950/60 border-2 border-amber-700/50 hover:bg-amber-900/60 hover:border-amber-600 transition-colors rounded-lg px-3 py-1.5"
          >
            + Add a deck
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {decks.map(d => {
            const delta = formatDelta(d.weekDelta)
            return (
              <Link
                key={d.id}
                href={`/deck-ideas/${d.id}`}
                className="flex items-center gap-3 p-2.5 bg-stone-950 border border-stone-800 hover:border-amber-800/70 rounded-lg transition-colors"
              >
                <div className="w-12 h-12 rounded-md bg-stone-800 overflow-hidden shrink-0">
                  {d.artUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={d.artUrl} alt="" className="w-full h-full object-cover" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-stone-100 truncate">{d.name}</p>
                  <p className="text-xs text-stone-400 truncate">{d.commanders.join(' & ') || 'No commander'}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold font-mono text-stone-100">
                    {d.cheapestTotal != null ? `$${d.cheapestTotal.toFixed(2)}${d.unpricedCount > 0 ? '+' : ''}` : '—'}
                  </p>
                  {d.pendingCheapest > 0 ? (
                    <p className="text-xs text-stone-400">Pricing…</p>
                  ) : (
                    <p className={`text-xs font-mono ${delta.className}`}>{delta.text}</p>
                  )}
                </div>
              </Link>
            )
          })}
          {decks.length < max && (
            <button
              onClick={() => setAdding(true)}
              className="min-h-[48px] rounded-lg border border-dashed border-stone-700 text-sm text-stone-400 hover:border-amber-700 hover:text-stone-200 transition-colors"
            >
              Paste a Moxfield list to price a new deck
            </button>
          )}
        </div>
      )}

      {adding && (
        <DeckIdeaModal
          onClose={() => setAdding(false)}
          onSaved={id => router.push(`/deck-ideas/${id}`)}
        />
      )}
    </section>
  )
}
