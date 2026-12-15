'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import CollectionChart, { type ChartEvent } from '@/components/CollectionChart'
import OnboardingModal from '@/components/OnboardingModal'
import dynamic from 'next/dynamic'
import setReleases from '@/lib/set-releases.json'

// Reads its localStorage cache on first render, so it must not render on the server
const DeckIdeasWidget = dynamic(() => import('@/components/DeckIdeasWidget'), { ssr: false })

interface Card {
  name: string
  mana_cost?: string
  type_line: string
  set_name: string
  image_uris?: { normal: string }
  card_faces?: { name: string; image_uris?: { normal: string } }[]
  prices: { usd?: string | null; usd_foil?: string | null }
}

interface HighlightCard {
  displayName: string
  snapshotPrice: number
  currentPrice: number
  pct: number
  imageUrl: string | null
  isAtl?: boolean
  productId?: number
}

const LS_SEALED_DISMISSED = 'tnk:sealed:dismissed'
const LS_WISHLIST_DISMISSED = 'tnk:wishlist:dismissed'
const DISMISS_DELTA = 0.25

function getDismissed(): Record<number, number> {
  try { return JSON.parse(localStorage.getItem(LS_SEALED_DISMISSED) ?? '{}') } catch { return {} }
}

function isSealedDismissed(productId: number, currentPrice: number): boolean {
  const d = getDismissed()[productId]
  return d != null && currentPrice >= d - DISMISS_DELTA
}

function dismissSealed(productId: number, price: number) {
  const next = { ...getDismissed(), [productId]: price }
  localStorage.setItem(LS_SEALED_DISMISSED, JSON.stringify(next))
}

function getWishlistDismissed(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(LS_WISHLIST_DISMISSED) ?? '{}') } catch { return {} }
}

function isWishlistDismissed(displayName: string, currentPrice: number): boolean {
  const d = getWishlistDismissed()[displayName]
  return d != null && currentPrice >= d - DISMISS_DELTA
}

function dismissWishlist(displayName: string, price: number) {
  const next = { ...getWishlistDismissed(), [displayName]: price }
  localStorage.setItem(LS_WISHLIST_DISMISSED, JSON.stringify(next))
}

interface HistoryPoint {
  date: string
  total: number
  card_count?: number | null
}

type MoverTab = 'all' | 'binder' | 'wishlist' | 'sealed'

interface MoverRow {
  key: string
  kind: 'binder' | 'wishlist' | 'sealed'
  name: string
  imageUrl: string | null
  from: number
  to: number
  pct: number
  isAtl: boolean
  href: string
  onDismiss: (() => void) | null
}

const MOVER_TABS: { id: MoverTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'binder', label: 'Collection' },
  { id: 'wishlist', label: 'Wishlist' },
  { id: 'sealed', label: 'Sealed' },
]

const EMPTY_MOVERS: Record<MoverTab, string> = {
  all: 'Nothing moved enough to show today.',
  binder: 'No collection card moved enough to show today.',
  wishlist: 'No wishlist drops right now.',
  sealed: 'No sealed product at an all-time low right now.',
}

const LS_HIGHLIGHTS = 'tnk:highlights'
const LS_HISTORY = 'tnk:history'

function money(n: number) {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function HomePage() {
  const router = useRouter()
  const [card, setCard] = useState<Card | null>(null)
  const [displayName, setDisplayName] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [topGainers, setTopGainers] = useState<HighlightCard[]>([])
  const [wishlistDrops, setWishlistDrops] = useState<HighlightCard[]>([])
  const [sealedDrops, setSealedDrops] = useState<HighlightCard[]>([])
  const [binderHistory, setBinderHistory] = useState<HistoryPoint[]>([])
  const [historyReady, setHistoryReady] = useState(false)
  const [faceIndex, setFaceIndex] = useState(0)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [, setDismissedSealed] = useState<Record<number, number>>({})
  const [, setDismissedWishlist] = useState<Record<string, number>>({})
  const [chartEvents, setChartEvents] = useState<ChartEvent[]>([])
  const [moverTab, setMoverTab] = useState<MoverTab>('all')

  useEffect(() => {
    setDismissedSealed(getDismissed())
    setDismissedWishlist(getWishlistDismissed())
    fetch('/api/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: 'home' }) })
  }, [])

  function fetchHighlights() {
    const cached = localStorage.getItem(LS_HIGHLIGHTS)
    if (cached) {
      const data = JSON.parse(cached)
      setTopGainers(data.topGainers ?? [])
      setWishlistDrops(data.wishlistDrops ?? [])
      setSealedDrops(data.sealedDrops ?? [])
    }
    fetch('/api/highlights')
      .then(r => r.json())
      .then(data => {
        setTopGainers(data.topGainers ?? [])
        setWishlistDrops(data.wishlistDrops ?? [])
        setSealedDrops(data.sealedDrops ?? [])
        localStorage.setItem(LS_HIGHLIGHTS, JSON.stringify(data))
      })
  }

  function fetchHistory() {
    try {
      const cached = localStorage.getItem(LS_HISTORY)
      if (cached) {
        setBinderHistory(JSON.parse(cached))
        setHistoryReady(true)
      }
    } catch { /* ignore a corrupt cache */ }
    fetch('/api/binder/history').then(r => r.json()).then(h => {
      if (Array.isArray(h)) {
        setBinderHistory(h)
        localStorage.setItem(LS_HISTORY, JSON.stringify(h))
      }
    }).finally(() => setHistoryReady(true))
  }

  useEffect(() => {
    fetch('/api/profile').then(r => r.json()).then(d => { if (!d.onboarded) setShowOnboarding(true) })
    fetchHighlights()
    fetchHistory()
    fetch('/api/binder/events').then(r => r.json()).then(data => {
      if (Array.isArray(data)) setChartEvents(data)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function fetchCard(url = '/api/card-of-the-day') {
    const now = new Date()
    const hourKey = `tnk:card:${now.toISOString().split('T')[0]}:${now.getHours()}`
    if (url === '/api/card-of-the-day') {
      const cached = localStorage.getItem(hourKey)
      if (cached) {
        const data = JSON.parse(cached)
        setCard(data.card)
        setDisplayName(data.displayName)
        setFaceIndex(0)
        setLoading(false)
        return
      }
    }
    setLoading(true)
    fetch(url)
      .then(r => r.json())
      .then(data => {
        if (data.card) {
          setCard(data.card)
          setDisplayName(data.displayName)
          setFaceIndex(0)
          setLoading(false)
          if (url === '/api/card-of-the-day') {
            localStorage.setItem(hourKey, JSON.stringify({ ...data, fetchedAt: new Date().toISOString() }))
          }
        }
      })
  }

  useEffect(() => { fetchCard() }, [])

  const isDoubleFaced = !!(card?.card_faces && card.card_faces.length >= 2 && card.card_faces[0].image_uris && card.card_faces[1].image_uris)
  const image = isDoubleFaced
    ? card!.card_faces![faceIndex].image_uris!.normal
    : (card?.image_uris?.normal ?? card?.card_faces?.[0]?.image_uris?.normal)

  const lastPoint = binderHistory.length > 0 ? binderHistory[binderHistory.length - 1] : null
  const previousPoint = binderHistory.length > 1 ? binderHistory[binderHistory.length - 2] : null
  const firstPoint = binderHistory.length > 1 ? binderHistory[0] : null
  const recentChange = lastPoint && previousPoint ? lastPoint.total - previousPoint.total : null
  const allTimeChange = lastPoint && firstPoint ? lastPoint.total - firstPoint.total : null

  const todayMidnight = new Date()
  todayMidnight.setHours(0, 0, 0, 0)
  const nextRelease = setReleases.find(s => new Date(s.date) >= todayMidnight)
  const daysToRelease = nextRelease ? Math.round((new Date(nextRelease.date).getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24)) : null

  const sealedRows: MoverRow[] = sealedDrops
    .filter(c => c.productId != null && !isSealedDismissed(c.productId, c.currentPrice))
    .map(c => ({
      key: `sealed:${c.displayName}`,
      kind: 'sealed',
      name: c.displayName.includes(' - ') ? c.displayName.slice(c.displayName.indexOf(' - ') + 3) : c.displayName,
      imageUrl: c.imageUrl,
      from: c.snapshotPrice,
      to: c.currentPrice,
      pct: c.snapshotPrice > 0 ? ((c.currentPrice - c.snapshotPrice) / c.snapshotPrice) * 100 : 0,
      isAtl: true,
      href: '/wishlist#wishlist-sealed',
      onDismiss: () => { dismissSealed(c.productId!, c.currentPrice); setDismissedSealed(getDismissed()) },
    }))
  const wishlistRows: MoverRow[] = wishlistDrops
    .filter(c => !isWishlistDismissed(c.displayName, c.currentPrice))
    .map(c => ({
      key: `wishlist:${c.displayName}`,
      kind: 'wishlist',
      name: c.displayName,
      imageUrl: c.imageUrl,
      from: c.snapshotPrice,
      to: c.currentPrice,
      pct: -Math.abs(c.pct),
      isAtl: !!c.isAtl,
      href: '/wishlist',
      onDismiss: () => { dismissWishlist(c.displayName, c.currentPrice); setDismissedWishlist(getWishlistDismissed()) },
    }))
  const binderRows: MoverRow[] = topGainers.map(c => ({
    key: `binder:${c.displayName}`,
    kind: 'binder',
    name: c.displayName,
    imageUrl: c.imageUrl,
    from: c.snapshotPrice,
    to: c.currentPrice,
    pct: c.pct,
    isAtl: false,
    href: `/collection?expand=${encodeURIComponent(c.displayName)}`,
    onDismiss: null,
  }))
  const allMovers = [...binderRows, ...wishlistRows, ...sealedRows].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
  const movers = moverTab === 'all' ? allMovers : allMovers.filter(r => r.kind === moverTab)
  const hasAnyHighlights = topGainers.length > 0 || wishlistDrops.length > 0 || sealedDrops.length > 0

  return (
    <div className="flex flex-col gap-6">
      {showOnboarding && <OnboardingModal onDismiss={() => setShowOnboarding(false)} />}

      {!historyReady ? (
        <section className="bg-stone-900 border-2 border-amber-900/60 rounded-xl h-[330px] animate-pulse" aria-label="Loading collection value" />
      ) : lastPoint ? (
        <section className="bg-stone-900 border-2 border-amber-900/60 rounded-xl px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
            <div>
              <p className="text-xs text-stone-400 uppercase tracking-widest font-semibold mb-1.5">Collection Value</p>
              <p className="text-4xl sm:text-5xl font-bold font-mono text-stone-50 leading-none">{money(lastPoint.total)}</p>
            </div>
            <div className="flex gap-6 sm:pt-6">
              {recentChange != null && previousPoint && (
                <div>
                  <p className={`text-base sm:text-lg font-bold font-mono ${recentChange >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {recentChange >= 0 ? '▲' : '▼'} {money(Math.abs(recentChange))}
                  </p>
                  <p className="text-xs text-stone-400 mt-0.5">since {shortDate(previousPoint.date)}</p>
                </div>
              )}
              {allTimeChange != null && (
                <div>
                  <p className={`text-base sm:text-lg font-bold font-mono ${allTimeChange >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {allTimeChange >= 0 ? '▲' : '▼'} {money(Math.abs(allTimeChange))}
                  </p>
                  <p className="text-xs text-stone-400 mt-0.5">
                    all time{lastPoint.card_count ? ` · ${lastPoint.card_count} cards` : ''}
                  </p>
                </div>
              )}
            </div>
            {nextRelease && daysToRelease != null && (
              <div className="w-full sm:w-auto sm:ml-auto flex items-center gap-2.5 rounded-full border border-stone-700 bg-stone-950 px-3.5 py-2">
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
                <span className="text-sm text-stone-300 truncate">{nextRelease.name}</span>
                <span className="ml-auto sm:ml-0 text-sm font-bold font-mono text-amber-400 shrink-0">
                  {daysToRelease === 0 ? 'today' : `${daysToRelease} day${daysToRelease === 1 ? '' : 's'}`}
                </span>
              </div>
            )}
          </div>
          <div className="mt-4">
            <CollectionChart data={binderHistory} events={chartEvents} height={190} />
          </div>
        </section>
      ) : (
        <section className="bg-stone-900 border-2 border-stone-800 rounded-xl p-5 flex flex-col items-center justify-center gap-2 min-h-[140px]">
          <p className="text-sm font-semibold text-stone-400">No collection data yet</p>
          <p className="text-xs text-stone-500 text-center">Add cards to your <Link href="/collection" className="text-amber-500 hover:text-amber-400">collection</Link> to start tracking your collection value.</p>
        </section>
      )}

      <div className="flex flex-wrap gap-6 items-start">
        <section id="what-moved" className="flex-[3_1_420px] min-w-0 bg-stone-900 border border-stone-800 rounded-xl p-5">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <h2 className="text-sm tracking-wider text-stone-200">What moved</h2>
            <div className="flex gap-1.5 sm:ml-auto">
              {MOVER_TABS.map(t => {
                const isOn = moverTab === t.id
                return (
                  <button
                    key={t.id}
                    onClick={() => setMoverTab(t.id)}
                    aria-pressed={isOn}
                    className={`min-h-[44px] px-3.5 rounded-full border text-xs font-semibold transition-colors ${isOn ? 'border-amber-600 bg-amber-950 text-amber-200' : 'border-stone-700 bg-stone-900 text-stone-300 hover:border-stone-500'}`}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>
          </div>

          {!hasAnyHighlights ? (
            <p className="py-5 border-t border-stone-800 text-sm text-stone-400">
              Price moves show here once you have cards in your <Link href="/collection" className="text-amber-500 hover:text-amber-400">collection</Link> and <Link href="/wishlist" className="text-amber-500 hover:text-amber-400">wishlist</Link>.
            </p>
          ) : movers.length === 0 ? (
            <p className="py-5 border-t border-stone-800 text-sm text-stone-400">{EMPTY_MOVERS[moverTab]}</p>
          ) : (
            <ul>
              {movers.map(r => {
                const isUp = r.pct >= 0
                return (
                  <li key={r.key} className="group relative border-t border-stone-800">
                    <button
                      onClick={() => router.push(r.href)}
                      className="flex items-center gap-3 w-full py-2.5 px-1 text-left hover:bg-stone-800/50 rounded transition-colors"
                    >
                      {r.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={r.imageUrl} alt="" className="w-8 h-8 object-cover rounded shrink-0" />
                      ) : (
                        <span className="w-8 h-8 rounded bg-stone-800 shrink-0" aria-hidden="true" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-stone-100 font-semibold truncate">{r.name}</p>
                        <p className="text-xs text-stone-400 font-mono">
                          <span className="capitalize">{r.kind}</span> · {money(r.from)} → {money(r.to)}
                        </p>
                      </div>
                      {r.isAtl && (
                        <span className="text-[11px] font-bold text-green-300 bg-green-950 rounded-full px-2 py-0.5 shrink-0">ATL</span>
                      )}
                      <span className={`w-16 text-right text-sm font-bold font-mono shrink-0 ${isUp ? 'text-green-400' : 'text-red-400'} ${r.onDismiss ? 'sm:group-hover:opacity-0' : ''}`}>
                        {isUp ? '▲' : '▼'}{Math.abs(r.pct).toFixed(1)}%
                      </span>
                    </button>
                    {r.onDismiss && (
                      <button
                        onClick={r.onDismiss}
                        className="absolute right-1 top-1/2 -translate-y-1/2 text-xs px-2 py-0.5 rounded-full bg-red-950/60 border border-red-900/50 hover:border-red-700 text-red-400 hover:text-red-300 transition-colors hidden sm:block sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
                      >
                        Dismiss
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          <Link href="/wishlist" className="inline-block mt-3 text-sm font-semibold text-amber-500 hover:text-amber-400">Open wishlist →</Link>
        </section>

        <div className="flex-[2_1_300px] min-w-0">
          <DeckIdeasWidget />
        </div>
      </div>

      <section className="flex flex-wrap items-center gap-5 bg-stone-900 border border-stone-800 rounded-xl px-5 py-4">
        {loading ? (
          <>
            <div className="w-24 aspect-[5/7] bg-stone-800 rounded-md animate-pulse shrink-0" />
            <div className="flex-1 flex flex-col gap-2">
              <div className="h-5 bg-stone-800 rounded animate-pulse w-1/2" />
              <div className="h-4 bg-stone-800 rounded animate-pulse w-1/3" />
            </div>
          </>
        ) : card && (
          <>
            <div className="flex flex-col items-center gap-1 shrink-0">
              {image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt={card.name} className="w-24 rounded-md shadow-xl" />
              )}
              {isDoubleFaced && (
                <button
                  onClick={() => setFaceIndex(i => i === 0 ? 1 : 0)}
                  className="text-xs text-amber-500 hover:text-amber-400 font-medium transition-colors"
                >
                  ↻ Flip
                </button>
              )}
            </div>
            <div className="flex-[1_1_180px] min-w-0">
              <p className="text-xs text-stone-400 uppercase tracking-widest font-semibold">Card of the Hour</p>
              <h2 className="text-lg text-stone-100 mt-1">{displayName}</h2>
              <p className="text-sm text-stone-400 mt-0.5">{card.type_line} · {card.set_name}</p>
              <p className="text-sm font-mono mt-2">
                {card.prices.usd && <span className="text-green-400">${card.prices.usd}</span>}
                {card.prices.usd && card.prices.usd_foil && <span className="text-stone-500"> · foil </span>}
                {card.prices.usd_foil && <span className="text-amber-400">${card.prices.usd_foil}</span>}
              </p>
            </div>
          </>
        )}
        <div className="flex gap-2.5 w-full sm:w-auto">
          <button
            onClick={() => fetchCard('/api/random-card')}
            className="min-h-[44px] px-4 rounded-full border border-stone-700 bg-stone-900 text-stone-200 text-sm font-semibold hover:border-amber-600 transition-colors"
          >
            Random card
          </button>
          <a
            href="https://scryfall.com"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Scryfall"
            title="Open Scryfall"
            className="w-11 h-11 flex items-center justify-center rounded-lg border-2 border-amber-800 bg-amber-950/60 text-amber-200 hover:border-amber-600 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
          </a>
          <a
            href="https://botbox.dev/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Feeling bored? Open a pack on botbox.dev"
            title="Feeling bored?"
            className="w-11 h-11 flex items-center justify-center rounded-lg border-2 border-amber-800 bg-amber-950/60 text-amber-200 hover:border-amber-600 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="16" cy="16" r="1.2" fill="currentColor" /></svg>
          </a>
        </div>
      </section>
    </div>
  )
}
