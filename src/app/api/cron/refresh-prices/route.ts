import { NextRequest, NextResponse } from 'next/server'
import { refreshAllPrices, type RefreshResult } from '@/lib/price-refresh'
import { getCronTimestamp } from '@/lib/cache'
import { alertAdminsOfCronProblems } from '@/lib/cron-alert'
import { refreshDeckIdeaPrices } from '@/lib/deck-ideas'
import { loadLeagueFromDb } from '@/lib/league/db'
import { recordPullPrices } from '@/lib/league/prices'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Deck ideas run first with a fixed budget so the slower binder/wishlist refresh can't starve them
const DECK_IDEA_BUDGET_MS = 90_000
// Runs are 8 hours apart, so a longer gap means the last one never reached the end
const MISSED_RUN_MS = 9 * 60 * 60 * 1000

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const started = Date.now()
  // A run killed by the function time limit can't report itself, so the next one does
  const lastFinished = await getCronTimestamp().catch(() => null)
  if (lastFinished && started - lastFinished > MISSED_RUN_MS) {
    await alertAdminsOfCronProblems(['The previous price update did not finish.'])
  }

  let deckIdeas = null
  try {
    deckIdeas = await refreshDeckIdeaPrices(started + DECK_IDEA_BUDGET_MS)
  } catch (err) {
    console.error('Deck idea price refresh failed:', err)
  }
  const deckIdeasElapsed = ((Date.now() - started) / 1000).toFixed(1)

  let leaguePulls = null
  try {
    const league = await loadLeagueFromDb()
    if (league) leaguePulls = await recordPullPrices(league)
  } catch (err) {
    console.error('League pull price history failed:', err)
  }

  let result: RefreshResult
  try {
    result = await refreshAllPrices()
  } catch (err) {
    await alertAdminsOfCronProblems(['The price update stopped partway with an error.'])
    throw err
  }
  await alertAdminsOfCronProblems(result.problems)
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)

  return NextResponse.json({ ok: true, elapsed: `${elapsed}s`, deckIdeasElapsed: `${deckIdeasElapsed}s`, ...result, deckIdeas, leaguePulls })
}
