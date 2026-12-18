import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { frameSuffix, getPrice, sleep, type ScryfallCard } from '@/lib/scryfall'
import { parseWishlistPaste, type PastedCard, type ResolvedRow, type ResolvedStatus } from '@/lib/wishlist-paste'

export const dynamic = 'force-dynamic'

const BASE = 'https://api.scryfall.com'
const HEADERS = { 'User-Agent': 'SpencerMTGDashboard/1.0', 'Content-Type': 'application/json' }
const WISHLIST_LIMIT = 100
const MAX_SUGGESTIONS = 10
// Scryfall allows 2 requests/second on /cards/search, /cards/named and /cards/collection, and a 429 locks us out for 30s
const SCRYFALL_GAP_MS = 550
const CHEAPEST_BATCH = 20
const MAX_PAGES_PER_BATCH = 5

// One gate for every Scryfall call in a request: keeps calls 550ms apart and stops all further calls after a 429
function scryfallGate() {
  let lastCall = 0
  let rateLimited = false
  async function call(url: string, init?: RequestInit): Promise<Response | null> {
    if (rateLimited) return null
    const wait = lastCall + SCRYFALL_GAP_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastCall = Date.now()
    const res = await fetch(url, { ...init, headers: HEADERS })
    if (res.status === 429) {
      rateLimited = true
      console.error(`[wishlist/bulk/resolve] Scryfall 429 on ${new URL(url).pathname}; skipping remaining lookups`)
      return null
    }
    return res
  }
  return { call, isRateLimited: () => rateLimited }
}
type Gate = ReturnType<typeof scryfallGate>

function toRow(line: string, status: ResolvedStatus, card: ScryfallCard): ResolvedRow {
  return {
    line,
    status,
    name: card.name + frameSuffix(card),
    scryfallId: card.id,
    setCode: card.set,
    setName: card.set_name,
    collectorNumber: card.collector_number,
    price: getPrice(card),
    imageUrl: card.image_uris?.small ?? card.card_faces?.[0]?.image_uris?.small ?? null,
  }
}

function matches(card: ScryfallCard, pasted: PastedCard): boolean {
  if (pasted.setCode && pasted.collectorNumber) {
    return card.set === pasted.setCode && card.collector_number === pasted.collectorNumber
  }
  const wanted = pasted.name.toLowerCase()
  const names = [card.name, ...(card.card_faces?.map(f => f.name) ?? [])].map(n => n.toLowerCase())
  const nameMatches = names.includes(wanted)
  const setMatches = !pasted.setCode || card.set === pasted.setCode
  return nameMatches && setMatches
}

async function lookupCollection(gate: Gate, pasted: PastedCard[]): Promise<Map<PastedCard, ScryfallCard>> {
  const found = new Map<PastedCard, ScryfallCard>()
  const BATCH = 75
  for (let i = 0; i < pasted.length; i += BATCH) {
    const batch = pasted.slice(i, i + BATCH)
    const identifiers = batch.map(p => {
      if (p.setCode && p.collectorNumber) return { set: p.setCode, collector_number: p.collectorNumber }
      if (p.setCode) return { name: p.name, set: p.setCode }
      return { name: p.name }
    })
    const res = await gate.call(`${BASE}/cards/collection`, { method: 'POST', body: JSON.stringify({ identifiers }) })
    if (!res) break
    if (!res.ok) {
      console.error(`[wishlist/bulk/resolve] collection lookup failed (${res.status})`)
      continue
    }
    const data: { data?: ScryfallCard[] } = await res.json()
    const cards = data.data ?? []
    for (const p of batch) {
      const card = cards.find(c => matches(c, p))
      if (card) found.set(p, card)
    }
  }
  return found
}

async function fuzzyLookup(gate: Gate, name: string): Promise<ScryfallCard | null> {
  const res = await gate.call(`${BASE}/cards/named?` + new URLSearchParams({ fuzzy: name }))
  if (!res || !res.ok) return null
  return res.json()
}

type CheapestWanted = { name: string; setCode: string | null }

// Wishlist prices track the non-foil price, so "cheapest" means the lowest non-foil paper printing.
// One search covers up to 20 cards; results come back sorted by price, so the first hit per card is its cheapest.
async function cheapestPrintings(gate: Gate, wanted: CheapestWanted[], result = new Map<CheapestWanted, ScryfallCard>(), retry = true): Promise<Map<CheapestWanted, ScryfallCard>> {
  for (let i = 0; i < wanted.length; i += CHEAPEST_BATCH) {
    const batch = wanted.slice(i, i + CHEAPEST_BATCH)
    const terms = batch.map(w => {
      const exactName = w.name.replace(/"/g, '')
      return w.setCode ? `(!"${exactName}" set:${w.setCode})` : `!"${exactName}"`
    })
    // The List (plst) reprints are often cheapest but rarely what someone means by "a copy"
    const query = `(${terms.join(' or ')}) game:paper -set:plst -is:oversized -border:gold`
    let url: string | null = `${BASE}/cards/search?` + new URLSearchParams({ q: query, unique: 'prints', order: 'usd', dir: 'asc' })
    let pages = 0
    while (url && pages < MAX_PAGES_PER_BATCH && batch.some(w => !result.has(w))) {
      const res = await gate.call(url)
      pages++
      if (!res || !res.ok) {
        if (res) console.error(`[wishlist/bulk/resolve] cheapest search failed (${res.status})`)
        break
      }
      const data: { data?: ScryfallCard[]; has_more?: boolean; next_page?: string } = await res.json()
      for (const card of data.data ?? []) {
        if (!card.prices.usd) continue
        for (const w of batch) {
          if (result.has(w)) continue
          const setMatches = !w.setCode || card.set === w.setCode
          if (card.name === w.name && setMatches) result.set(w, card)
        }
      }
      url = data.has_more && data.next_page ? data.next_page : null
    }
    const matched = batch.filter(w => result.has(w)).length
    console.log(`[wishlist/bulk/resolve] cheapest batch: ${matched}/${batch.length} found in ${pages} search page(s)`)
  }
  // Cards past the page cap are pricier than the rest of their batch; one more pass with just them usually finds them
  const missed = wanted.filter(w => !result.has(w))
  if (retry && missed.length > 0 && missed.length < wanted.length && !gate.isRateLimited()) {
    return cheapestPrintings(gate, missed, result, false)
  }
  return result
}

export async function POST(req: NextRequest) {
  const { text, printing } = await req.json().catch(() => ({}))
  if (typeof text !== 'string' || !text.trim()) return NextResponse.json({ error: 'Paste at least one card' }, { status: 400 })
  const useCheapest = printing !== 'default'

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const pasted = parseWishlistPaste(text)
  if (pasted.length === 0) return NextResponse.json({ error: 'No card names found in that paste' }, { status: 400 })
  console.log(`[wishlist/bulk/resolve] ${pasted.length} lines, ${useCheapest ? 'cheapest' : 'default'} printing, user ${user.id}`)

  const { data: wishlist } = await supabase.from('wishlist_singles').select('name').eq('user_id', user.id)
  const existing = new Set((wishlist ?? []).map(w => w.name.toLowerCase()))

  const gate = scryfallGate()
  const found = await lookupCollection(gate, pasted)

  const resolved: { pasted: PastedCard; card: ScryfallCard | null; suggested: boolean }[] = []
  let suggestionsTried = 0
  for (const p of pasted) {
    const card = found.get(p)
    if (card) {
      resolved.push({ pasted: p, card, suggested: false })
      continue
    }
    if (suggestionsTried >= MAX_SUGGESTIONS) {
      resolved.push({ pasted: p, card: null, suggested: false })
      continue
    }
    suggestionsTried++
    const suggestion = await fuzzyLookup(gate, p.name)
    // The collection lookup misses some exact names (split cards like "Fire // Ice"); a fuzzy hit on the same name is not a guess
    const isSameCard = suggestion != null && matches(suggestion, { ...p, setCode: null, collectorNumber: null })
    resolved.push({ pasted: p, card: suggestion, suggested: suggestion != null && !isSameCard })
  }

  if (useCheapest) {
    const needsCheapest = resolved.filter(r => r.card && r.pasted.collectorNumber == null)
    const wanted = needsCheapest.map(r => ({ name: r.card!.name, setCode: r.suggested ? null : r.pasted.setCode }))
    const cheapest = await cheapestPrintings(gate, wanted)
    needsCheapest.forEach((r, i) => {
      const card = cheapest.get(wanted[i])
      if (card) r.card = card
    })
  }

  const rows: ResolvedRow[] = resolved.map(r => {
    if (!r.card) {
      return { line: r.pasted.line, status: 'not_found', name: r.pasted.name, scryfallId: null, setCode: null, setName: null, collectorNumber: null, price: null, imageUrl: null }
    }
    const row = toRow(r.pasted.line, r.suggested ? 'suggested' : 'ready', r.card)
    const key = row.name.toLowerCase()
    if (existing.has(key)) row.status = 'duplicate'
    else if (row.status === 'ready') existing.add(key)
    return row
  })

  const counts = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {})
  const rateLimited = gate.isRateLimited()
  console.log(`[wishlist/bulk/resolve] result ${JSON.stringify(counts)}${rateLimited ? ' (rate limited)' : ''}`)
  return NextResponse.json({ rows, count: wishlist?.length ?? 0, limit: WISHLIST_LIMIT, rateLimited })
}
