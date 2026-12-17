import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { fetchCollection, getPrice, getPriceByFoilType } from '@/lib/scryfall'
import { getCachedMany, getManapoolMany, setCached, ownedCardPrice, cacheKey, type CacheEntry } from '@/lib/cache'
import { typeLine } from '@/lib/deck-ideas'

export const dynamic = 'force-dynamic'

// The cards marked as being in the user's physical binder, with price, image and type line for grouping
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('binder_cards')
    .select('id, display_name, base_name, set_code, scryfall_id, foil_type, count, purchase_price, flagged_for_removal')
    .eq('user_id', user.id)
    .eq('in_binder', true)

  if (error) {
    console.error('[binder/pockets] load failed:', error.message)
    return NextResponse.json({ error: 'Could not load your binder' }, { status: 500 })
  }
  const rows = data ?? []

  const keys = rows.map(r => cacheKey(r.base_name, r.scryfall_id ?? r.set_code ?? ''))
  const [cached, manapool] = await Promise.all([getCachedMany(keys), getManapoolMany(rows.map(r => r.scryfall_id))])
  const byKey = new Map<string, CacheEntry>()
  rows.forEach((_, i) => { if (cached[i]) byKey.set(keys[i], cached[i]!) })

  // Older cache entries were written without backImageUrl, so refetch those to find double-faced cards
  const needsFetch = rows.filter((r, i) => {
    const entry = byKey.get(keys[i])
    return r.scryfall_id && (!entry?.typeLine || entry.backImageUrl === undefined)
  })
  if (needsFetch.length > 0) {
    console.log(`[binder/pockets] fetching ${needsFetch.length} cards from Scryfall for type lines and back faces`)
    const cards = await fetchCollection(needsFetch.map(r => r.scryfall_id as string))
    for (const r of needsFetch) {
      const card = cards.get(r.scryfall_id as string)
      if (!card) continue
      const key = cacheKey(r.base_name, r.scryfall_id as string)
      const imageUrl = card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? null
      const backImageUrl = card.card_faces?.[1]?.image_uris?.normal ?? null
      const meta = { setName: card.set_name, setCode: card.set, rarity: card.rarity, typeLine: typeLine(card), backImageUrl, etchedPrice: getPriceByFoilType(card, 'etched') }
      const price = getPrice(card, false)
      const foilPrice = getPrice(card, true)
      await setCached(key, price, foilPrice, imageUrl, meta)
      byKey.set(key, { price, foilPrice, imageUrl, timestamp: Date.now(), ...meta })
    }
  }

  const cards = rows.map((r, i) => {
    const entry = byKey.get(keys[i])
    return {
      id: r.id,
      displayName: r.display_name,
      baseName: r.base_name,
      setCode: r.set_code ?? '',
      setName: entry?.setName ?? null,
      foilType: r.foil_type ?? 'none',
      count: r.count ?? 1,
      price: ownedCardPrice(entry ?? null, manapool[i], r.foil_type ?? 'none'),
      purchasePrice: r.purchase_price ?? null,
      flaggedForRemoval: r.flagged_for_removal ?? false,
      imageUrl: entry?.imageUrl ?? null,
      backImageUrl: entry?.backImageUrl ?? null,
      typeLine: entry?.typeLine ?? '',
    }
  })

  return NextResponse.json({ cards })
}

// Mark or unmark one collection card as being in the binder, or flag it to be pulled out later.
// Taking a card out also clears its flag.
export async function PATCH(req: NextRequest) {
  const { id, inBinder, flaggedForRemoval } = await req.json().catch(() => ({}))
  const hasInBinder = typeof inBinder === 'boolean'
  const hasFlag = typeof flaggedForRemoval === 'boolean'
  if (typeof id !== 'string' || (!hasInBinder && !hasFlag)) {
    return NextResponse.json({ error: 'Missing id, inBinder or flaggedForRemoval' }, { status: 400 })
  }
  const changes = hasInBinder
    ? { in_binder: inBinder, ...(inBinder ? {} : { flagged_for_removal: false }) }
    : { flagged_for_removal: flaggedForRemoval }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('binder_cards')
    .update(changes)
    .eq('user_id', user.id)
    .eq('id', id)
    .select('id')

  if (error) {
    console.error('[binder/pockets] toggle failed:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data?.length) return NextResponse.json({ error: 'Card not found in collection' }, { status: 404 })

  return NextResponse.json({ ok: true })
}

export async function DELETE() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('binder_cards')
    .update({ in_binder: false, flagged_for_removal: false })
    .eq('user_id', user.id)
    .eq('in_binder', true)
    .select('id')

  if (error) {
    console.error('[binder/pockets] clear failed:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  console.log(`[binder/pockets] cleared ${data?.length ?? 0} cards for ${user.id}`)
  return NextResponse.json({ ok: true, cleared: data?.length ?? 0 })
}
