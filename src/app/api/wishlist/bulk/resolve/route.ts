import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { frameSuffix, getPrice, sleep, type ScryfallCard } from '@/lib/scryfall'
import { parseWishlistPaste, type PastedCard, type ResolvedRow, type ResolvedStatus } from '@/lib/wishlist-paste'

export const dynamic = 'force-dynamic'

const BASE = 'https://api.scryfall.com'
const HEADERS = { 'User-Agent': 'SpencerMTGDashboard/1.0', 'Content-Type': 'application/json' }
const WISHLIST_LIMIT = 100
const MAX_SUGGESTIONS = 10
const SCRYFALL_GAP_MS = 100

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

async function lookupCollection(pasted: PastedCard[]): Promise<Map<PastedCard, ScryfallCard>> {
  const found = new Map<PastedCard, ScryfallCard>()
  const BATCH = 75
  for (let i = 0; i < pasted.length; i += BATCH) {
    if (i > 0) await sleep(SCRYFALL_GAP_MS)
    const batch = pasted.slice(i, i + BATCH)
    const identifiers = batch.map(p => {
      if (p.setCode && p.collectorNumber) return { set: p.setCode, collector_number: p.collectorNumber }
      if (p.setCode) return { name: p.name, set: p.setCode }
      return { name: p.name }
    })
    const res = await fetch(`${BASE}/cards/collection`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ identifiers }) })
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

async function fuzzyLookup(name: string): Promise<ScryfallCard | null> {
  const res = await fetch(`${BASE}/cards/named?` + new URLSearchParams({ fuzzy: name }), { headers: HEADERS })
  if (!res.ok) return null
  return res.json()
}

// Wishlist prices track the non-foil price, so "cheapest" means the lowest non-foil paper printing
async function cheapestPrinting(card: ScryfallCard, setCode: string | null): Promise<ScryfallCard | null> {
  const exactName = card.name.replace(/"/g, '')
  // The List (plst) reprints are often cheapest but rarely what someone means by "a copy"
  const query = `!"${exactName}" game:paper -set:plst -is:oversized -border:gold${setCode ? ` set:${setCode}` : ''}`
  const url = `${BASE}/cards/search?` + new URLSearchParams({ q: query, unique: 'prints', order: 'usd', dir: 'asc' })
  const res = await fetch(url, { headers: HEADERS })
  if (!res.ok) return null
  const data: { data?: ScryfallCard[] } = await res.json()
  return (data.data ?? []).find(c => c.prices.usd) ?? null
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

  const found = await lookupCollection(pasted)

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
    await sleep(SCRYFALL_GAP_MS)
    const suggestion = await fuzzyLookup(p.name)
    // The collection lookup misses some exact names (split cards like "Fire // Ice"); a fuzzy hit on the same name is not a guess
    const isSameCard = suggestion != null && matches(suggestion, { ...p, setCode: null, collectorNumber: null })
    resolved.push({ pasted: p, card: suggestion, suggested: suggestion != null && !isSameCard })
  }

  if (useCheapest) {
    for (const r of resolved) {
      const hasExactPrinting = r.pasted.collectorNumber != null
      if (!r.card || hasExactPrinting) continue
      await sleep(SCRYFALL_GAP_MS)
      const cheapest = await cheapestPrinting(r.card, r.suggested ? null : r.pasted.setCode)
      if (cheapest) r.card = cheapest
    }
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
  console.log(`[wishlist/bulk/resolve] result ${JSON.stringify(counts)}`)
  return NextResponse.json({ rows, count: wishlist?.length ?? 0, limit: WISHLIST_LIMIT })
}
