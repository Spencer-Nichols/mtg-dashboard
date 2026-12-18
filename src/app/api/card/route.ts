import { NextRequest, NextResponse } from 'next/server'
import { fetchByName, fetchById, searchAllPrintings, searchCards, searchPrintings, type ScryfallCard } from '@/lib/scryfall'
import { createClient } from '@/lib/supabase/server'

const HEADERS = { 'User-Agent': 'SpencerMTGDashboard/1.0' }

async function getCollectionStatus(name: string): Promise<'owned' | 'not_owned'> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('binder_cards')
    .select('id')
    .ilike('base_name', name)
    .limit(1)
    .maybeSingle()
  return data ? 'owned' : 'not_owned'
}

export async function GET(req: NextRequest) {
  // Random card mode
  if (req.nextUrl.searchParams.get('random') === 'true') {
    const res = await fetch('https://api.scryfall.com/cards/random', { headers: HEADERS })
    if (!res.ok) return NextResponse.json({ error: 'Failed to fetch random card' }, { status: 500 })
    const card = await res.json()
    const status = await getCollectionStatus(card.name)
    return NextResponse.json({ card, status, candidates: null })
  }

  const q = req.nextUrl.searchParams.get('q')?.trim()
  if (!q) return NextResponse.json({ error: 'Missing query' }, { status: 400 })

  // Printings mode — all printings of a specific card name
  if (req.nextUrl.searchParams.get('prints') === 'true') {
    const order = req.nextUrl.searchParams.get('order')
    let cards: ScryfallCard[]
    if (order === 'released' || order === 'usd') {
      const all = await searchAllPrintings(q, order)
      if (all == null) return NextResponse.json({ error: 'Scryfall did not answer. Try again.' }, { status: 502 })
      cards = all
    } else {
      cards = await searchPrintings(q)
    }
    return NextResponse.json(cards.map(c => ({
      scryfallId: c.id,
      name: c.name,
      setCode: c.set,
      setName: c.set_name,
      price: c.prices.usd ? parseFloat(c.prices.usd) : null,
      foilPrice: c.prices.usd_foil ? parseFloat(c.prices.usd_foil) : null,
      etchedPrice: c.prices.usd_etched ? parseFloat(c.prices.usd_etched) : null,
      type_line: c.type_line,
      collectorNumber: c.collector_number,
      rarity: c.rarity,
      releasedAt: c.released_at,
      imageUrl: c.image_uris?.small ?? c.card_faces?.[0]?.image_uris?.small ?? null,
    })))
  }

  // Candidate-list mode for dropdowns — always returns array
  if (req.nextUrl.searchParams.get('candidates') === 'true') {
    const cards = await searchCards(q)
    return NextResponse.json(cards.map(c => ({
      name: c.name,
      setCode: c.set,
      setName: c.set_name,
      price: c.prices.usd ? parseFloat(c.prices.usd) : null,
      type_line: c.type_line,
    })))
  }

  // Try exact fuzzy match first
  const card = await fetchByName(q)
  if (card) {
    const status = await getCollectionStatus(card.name)
    return NextResponse.json({ card, status, candidates: null })
  }

  // Fall back to search — return candidates for user to pick from
  const candidates = await searchCards(q)
  if (candidates.length === 0) {
    return NextResponse.json({ error: 'No cards found' }, { status: 404 })
  }

  // If only one result, return it directly
  if (candidates.length === 1) {
    const status = await getCollectionStatus(candidates[0].name)
    return NextResponse.json({ card: candidates[0], status, candidates: null })
  }

  return NextResponse.json({ card: null, candidates })
}
