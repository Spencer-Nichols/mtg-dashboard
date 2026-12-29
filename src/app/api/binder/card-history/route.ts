import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { loadCardPrices, saveCardPrices } from '@/lib/card-history'

async function getHistory(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const since = new Date()
  since.setDate(since.getDate() - 14)

  let rows
  try {
    rows = await loadCardPrices(supabase, userId, since.toISOString().split('T')[0])
  } catch (err) {
    console.error('[binder/card-history]', err)
    return null
  }

  const history: Record<string, Array<{ date: string; price: number }>> = {}
  for (const { display_name, date, price } of rows) {
    history[display_name] ??= []
    history[display_name].push({ date, price })
  }
  return history
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const history = await getHistory(supabase, user.id)
  if (!history) return NextResponse.json({}, { status: 500 })
  return NextResponse.json(history)
}

export async function POST(req: NextRequest) {
  const { prices } = await req.json()
  if (!prices || typeof prices !== 'object') {
    return NextResponse.json({ error: 'Missing prices' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const today = new Date().toISOString().split('T')[0]
  const rows = Object.entries(prices as Record<string, number>).map(([display_name, price]) => ({
    user_id: user.id,
    display_name,
    date: today,
    price: parseFloat((price as number).toFixed(2)),
  }))

  // The old table is still written until binder_card_prices is proven
  const { error: oldTableError } = await supabase
    .from('binder_card_history')
    .upsert(rows, { onConflict: 'user_id,display_name,date' })
  const newTableError = await saveCardPrices(supabase, user.id, today, Object.fromEntries(rows.map(r => [r.display_name, r.price])))

  const error = oldTableError ?? newTableError
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const history = await getHistory(supabase, user.id)
  if (!history) return NextResponse.json({}, { status: 500 })
  return NextResponse.json(history)
}
