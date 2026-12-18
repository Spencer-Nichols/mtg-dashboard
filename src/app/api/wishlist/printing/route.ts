import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { fetchById, getPrice, frameSuffix } from '@/lib/scryfall'

// Swaps a wishlist card to another printing. The drop baseline, price history and ATL alert record
// belong to the old printing, so they start over.
export async function PATCH(req: NextRequest) {
  const { name, scryfallId } = await req.json().catch(() => ({}))
  if (typeof name !== 'string' || typeof scryfallId !== 'string') {
    return NextResponse.json({ error: 'Missing card or printing' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: row } = await supabase
    .from('wishlist_singles')
    .select('id, name')
    .eq('user_id', user.id)
    .eq('name', name)
    .maybeSingle()
  if (!row) return NextResponse.json({ error: 'Card not on your wishlist' }, { status: 404 })

  const card = await fetchById(scryfallId)
  if (!card) return NextResponse.json({ error: 'Printing not found' }, { status: 404 })
  const isSameCard = name === card.name || name.startsWith(`${card.name} (`)
  if (!isSameCard) return NextResponse.json({ error: `That printing is ${card.name}, not ${name}` }, { status: 400 })

  const newName = card.name + frameSuffix(card)
  if (newName !== name) {
    const { data: clash } = await supabase
      .from('wishlist_singles')
      .select('id')
      .eq('user_id', user.id)
      .eq('name', newName)
      .maybeSingle()
    if (clash) return NextResponse.json({ error: `${newName} is already on the wishlist` }, { status: 409 })
  }

  const price = getPrice(card)
  const { error } = await supabase
    .from('wishlist_singles')
    .update({
      name: newName,
      set_code: card.set ?? null,
      scryfall_id: card.id,
      tcgplayer_id: card.tcgplayer_id ?? null,
      snapshot_price: price ?? null,
      snapshot_added_at: new Date().toISOString(),
    })
    .eq('id', row.id)
  if (error) {
    console.error('[wishlist/printing] update failed:', error.message)
    return NextResponse.json({ error: 'Could not change the printing' }, { status: 500 })
  }

  const cleared = await Promise.all([
    supabase.from('wishlist_card_history').delete().eq('user_id', user.id).in('card_name', [name, newName]),
    supabase.from('wishlist_atl_notifications').delete().eq('user_id', user.id).in('card_name', [name, newName]),
  ])
  for (const { error: clearError } of cleared) {
    if (clearError) console.error('[wishlist/printing] reset failed:', clearError.message)
  }

  console.log(`[wishlist/printing] ${user.id}: ${name} -> ${newName} (${card.set} #${card.collector_number})`)
  const imageUrl = card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? null
  return NextResponse.json({ name: newName, price, setCode: card.set, imageUrl })
}
