import { NextRequest, NextResponse } from 'next/server'
import { refreshDeckIdeaPrices } from '@/lib/deck-ideas'

export const dynamic = 'force-dynamic'
export const maxDuration = 600

// Leaves time after the last lookup for a Scryfall rate-limit wait and saving the totals
const LOOKUP_BUDGET_MS = 500_000

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const started = Date.now()
  const result = await refreshDeckIdeaPrices(started + LOOKUP_BUDGET_MS)
  const elapsed = `${((Date.now() - started) / 1000).toFixed(1)}s`
  console.log(`[refresh-deck-ideas] finished, ${elapsed}:`, result)

  return NextResponse.json({ ok: true, elapsed, ...result })
}
