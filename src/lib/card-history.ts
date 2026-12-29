import type { SupabaseClient } from '@supabase/supabase-js'

export type CardPriceRow = { display_name: string; date: string; price: number }

// Supabase returns at most 10k rows per request
const PAGE_SIZE = 5000

// binder_card_prices holds one row per card per month: prices[0] is the 1st, null means no price that day.
// Returns one entry per card per day, each card's entries oldest first.
export async function loadCardPrices(supabase: SupabaseClient, userId: string, sinceDay = '0001-01-01'): Promise<CardPriceRow[]> {
  const sinceMonth = `${sinceDay.slice(0, 7)}-01`
  const rows: CardPriceRow[] = []

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('binder_card_prices')
      .select('month, display_name, prices')
      .eq('user_id', userId)
      .gte('month', sinceMonth)
      .order('month')
      .order('display_name')
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`card prices load failed: ${error.message}`)

    for (const { month, display_name, prices } of data as { month: string; display_name: string; prices: (number | null)[] }[]) {
      prices.forEach((price, i) => {
        const date = `${month.slice(0, 7)}-${String(i + 1).padStart(2, '0')}`
        if (price != null && date >= sinceDay) rows.push({ display_name, date, price })
      })
    }
    if (data.length < PAGE_SIZE) return rows
  }
}

export async function saveCardPrices(supabase: SupabaseClient, userId: string, day: string, prices: Record<string, number>) {
  const { error } = await supabase.rpc('save_binder_card_prices', { p_user_id: userId, p_day: day, p_prices: prices })
  return error
}
