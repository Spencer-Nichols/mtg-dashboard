import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { loadCardPrices } from '@/lib/card-history'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json([], { status: 401 })

  let cards, history
  try {
    const [cardsRes, historyRows] = await Promise.all([
      supabase
        .from('binder_cards')
        .select('display_name, purchase_price, snapshot_price, added_price, date_added')
        .eq('user_id', user.id),
      loadCardPrices(supabase, user.id),
    ])
    if (cardsRes.error) throw cardsRes.error
    cards = cardsRes.data
    history = historyRows
  } catch (err) {
    console.error('[binder/gain-history]', err)
    return NextResponse.json([], { status: 500 })
  }

  // One price series per card
  const seriesByCard = new Map<string, Array<{ date: string; price: number }>>()
  for (const { display_name, date, price } of history) {
    const series = seriesByCard.get(display_name)
    if (series) series.push({ date, price })
    else seriesByCard.set(display_name, [{ date, price }])
  }

  const allDates = [...new Set(history.map(row => row.date))].sort()

  // Forward-fill each currently-owned card's price across the shared date axis,
  // summing (price - cost basis) starting from the date it was added.
  const cursors = new Map<string, number>()
  const points = allDates.map(date => {
    let gain = 0
    for (const card of cards ?? []) {
      if (card.date_added && card.date_added > date) continue
      const series = seriesByCard.get(card.display_name)
      if (!series) continue
      let i = cursors.get(card.display_name) ?? 0
      while (i + 1 < series.length && series[i + 1].date <= date) i++
      cursors.set(card.display_name, i)
      if (series[i].date > date) continue
      const costBasis = card.purchase_price ?? card.added_price ?? card.snapshot_price ?? 0
      gain += series[i].price - costBasis
    }
    return { date, total: parseFloat(gain.toFixed(2)) }
  })

  return NextResponse.json(points)
}
