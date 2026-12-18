import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { fetchCollection, frameSuffix, getPrice } from '@/lib/scryfall'

export const dynamic = 'force-dynamic'

const WISHLIST_LIMIT = 100

export async function POST(req: NextRequest) {
  const { scryfallIds, listId } = await req.json().catch(() => ({}))
  const ids: string[] = Array.isArray(scryfallIds) ? scryfallIds.filter((id): id is string => typeof id === 'string') : []
  if (ids.length === 0) return NextResponse.json({ error: 'Pick at least one card' }, { status: 400 })
  if (ids.length > WISHLIST_LIMIT) return NextResponse.json({ error: `At most ${WISHLIST_LIMIT} cards at once` }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (listId != null) {
    const { data: list } = await supabase.from('wishlist_lists').select('id').eq('user_id', user.id).eq('id', listId).maybeSingle()
    if (!list) return NextResponse.json({ error: 'List not found' }, { status: 404 })
  }

  const { data: wishlist } = await supabase.from('wishlist_singles').select('name').eq('user_id', user.id)
  const existing = new Set((wishlist ?? []).map(w => w.name.toLowerCase()))
  let capacity = WISHLIST_LIMIT - (wishlist?.length ?? 0)

  const cards = await fetchCollection(ids)
  const added: { name: string; price: number | null; imageUrl: string | null }[] = []
  const skipped: string[] = []
  let limitReached = false
  const rows = []
  for (const id of ids) {
    const card = cards.get(id)
    if (!card) continue
    const cardName = card.name + frameSuffix(card)
    if (existing.has(cardName.toLowerCase())) {
      skipped.push(cardName)
      continue
    }
    if (capacity <= 0) {
      limitReached = true
      break
    }
    capacity--
    existing.add(cardName.toLowerCase())
    const price = getPrice(card)
    added.push({ name: cardName, price, imageUrl: card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? null })
    rows.push({
      user_id: user.id,
      name: cardName,
      set_code: card.set ?? null,
      scryfall_id: card.id,
      tcgplayer_id: card.tcgplayer_id ?? null,
      snapshot_price: price,
      snapshot_added_at: new Date().toISOString(),
      list_id: listId ?? null,
    })
  }

  if (rows.length > 0) {
    const { error } = await supabase.from('wishlist_singles').insert(rows)
    if (error) {
      console.error('[wishlist/bulk] insert failed:', error.message)
      return NextResponse.json({ error: 'Could not add the cards' }, { status: 500 })
    }
  }
  console.log(`[wishlist/bulk] added ${rows.length}, skipped ${skipped.length}, limitReached ${limitReached}, user ${user.id}`)
  return NextResponse.json({ added, skipped, limitReached })
}
