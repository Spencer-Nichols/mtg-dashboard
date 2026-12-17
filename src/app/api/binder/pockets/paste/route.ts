import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { frameSuffix } from '@/lib/scryfall'
import { parseDecklist, type ParsedLine } from '@/lib/deck-idea-parse'
import { resolveLines, exactPrice, cardImageUrl, type DeckScryfallCard } from '@/lib/deck-ideas'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const COLLECTION_LIMIT = 500
const HEADER_WORDS = /^(commanders?|sideboard|maybeboard|considering|companion|deck|main(?:board)?)\s*:?$/i

interface CollectionRow {
  id: string
  display_name: string
  base_name: string
  scryfall_id: string | null
  foil_type: string | null
  in_binder: boolean
}

interface MissingCard {
  key: string
  name: string
  displayName: string
  setCode: string
  collectorNumber: string
  foilType: string
  scryfallId: string
  price: number | null
  imageUrl: string | null
}

// Moxfield lines start with a quantity; let people paste "Sol Ring (CMM) 410" without one
function withQuantities(text: string): string {
  return text
    .split(/\r?\n/)
    .map(raw => {
      const line = raw.trim()
      const needsQty = line && !/^\d/.test(line) && !line.startsWith('//') && !HEADER_WORDS.test(line)
      return needsQty ? `1 ${line}` : raw
    })
    .join('\n')
}

function nameMatches(row: CollectionRow, card: DeckScryfallCard): boolean {
  const rowName = row.base_name.toLowerCase()
  const full = card.name.toLowerCase()
  return rowName === full || rowName === full.split(' // ')[0]
}

function findRow(rows: CollectionRow[], line: ParsedLine, card: DeckScryfallCard): CollectionRow | null {
  const exactPrinting = !!(line.setCode && line.collectorNumber)
  const candidates = exactPrinting
    ? rows.filter(r => r.scryfall_id === card.id || (!r.scryfall_id && nameMatches(r, card)))
    : rows.filter(r => nameMatches(r, card))
  const sameFinish = candidates.find(r => (r.foil_type ?? 'none') === line.foilType)
  return sameFinish ?? candidates[0] ?? null
}

async function matchPaste(text: string, rows: CollectionRow[]) {
  const parsed = parseDecklist(withQuantities(text))
  const lines = parsed.lines
  const resolved = await resolveLines(lines)

  const matchedIds = new Set<string>()
  const missing = new Map<string, MissingCard>()
  const unresolved = [...parsed.unparsed]

  lines.forEach((line, i) => {
    const card = resolved[i]
    if (!card) {
      const printing = line.setCode ? ` (${line.setCode.toUpperCase()}) ${line.collectorNumber ?? ''}` : ''
      unresolved.push(`${line.name}${printing}`.trim())
      return
    }
    const row = findRow(rows, line, card)
    if (row) {
      matchedIds.add(row.id)
      return
    }
    const key = `${card.id}|${line.foilType}`
    if (missing.has(key)) return
    missing.set(key, {
      key,
      name: card.name,
      displayName: card.name + frameSuffix(card),
      setCode: card.set,
      collectorNumber: card.collector_number,
      foilType: line.foilType,
      scryfallId: card.id,
      price: exactPrice(card, line.foilType),
      imageUrl: cardImageUrl(card),
    })
  })

  const matched = rows.filter(r => matchedIds.has(r.id))
  const removed = rows.filter(r => r.in_binder && !matchedIds.has(r.id))
  console.log(`[binder/paste] ${lines.length} lines: ${matched.length} matched, ${missing.size} missing, ${unresolved.length} unresolved, ${removed.length} leaving binder`)
  return { matched, missing: [...missing.values()], unresolved, removed }
}

// Without confirm: preview what a paste would do. With confirm: apply it.
// mode 'add' marks the pasted cards and leaves the rest; 'replace' makes the binder match the paste exactly.
export async function POST(req: NextRequest) {
  const { text, confirm, addMissing, mode } = await req.json().catch(() => ({}))
  const replace = mode === 'replace'
  if (typeof text !== 'string' || !text.trim()) return NextResponse.json({ error: 'Paste a card list first' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('binder_cards')
    .select('id, display_name, base_name, scryfall_id, foil_type, in_binder')
    .eq('user_id', user.id)
  if (error) {
    console.error('[binder/paste] load failed:', error.message)
    return NextResponse.json({ error: 'Could not load your collection' }, { status: 500 })
  }
  const rows = (data ?? []) as CollectionRow[]

  const result = await matchPaste(text, rows)
  const leaving = replace ? result.removed : []
  const preview = {
    matched: result.matched.map(r => ({ id: r.id, displayName: r.display_name, foilType: r.foil_type ?? 'none', alreadyIn: r.in_binder })),
    missing: result.missing,
    unresolved: result.unresolved,
    removed: leaving.map(r => ({ id: r.id, displayName: r.display_name, foilType: r.foil_type ?? 'none' })),
  }
  if (!confirm) return NextResponse.json(preview)

  const toAdd = addMissing ? result.missing : []
  if (toAdd.length > 0) {
    const { data: profile } = await supabase.from('user_profiles').select('unlimited_binder').eq('user_id', user.id).maybeSingle()
    const roomLeft = COLLECTION_LIMIT - rows.length
    if (!profile?.unlimited_binder && toAdd.length > roomLeft) {
      return NextResponse.json({ error: `Adding ${toAdd.length} cards would pass the ${COLLECTION_LIMIT}-card collection limit (${Math.max(roomLeft, 0)} spots left)` }, { status: 403 })
    }
  }

  const removedIds = leaving.map(r => r.id)
  const matchedIds = result.matched.map(r => r.id)
  if (removedIds.length > 0) {
    const { error: e } = await supabase.from('binder_cards').update({ in_binder: false, flagged_for_removal: false }).eq('user_id', user.id).in('id', removedIds)
    if (e) return NextResponse.json({ error: e.message }, { status: 500 })
  }
  if (matchedIds.length > 0) {
    const { error: e } = await supabase.from('binder_cards').update({ in_binder: true }).eq('user_id', user.id).in('id', matchedIds)
    if (e) return NextResponse.json({ error: e.message }, { status: 500 })
  }
  if (toAdd.length > 0) {
    const today = new Date().toISOString().slice(0, 10)
    const newRows = toAdd.map(c => ({
      user_id: user.id,
      display_name: c.displayName,
      base_name: c.name,
      set_code: c.setCode,
      scryfall_id: c.scryfallId,
      foil_type: c.foilType,
      count: 1,
      snapshot_price: c.price ?? 0,
      added_price: c.price,
      date_added: today,
      in_binder: true,
    }))
    const { error: e } = await supabase.from('binder_cards').insert(newRows)
    if (e) return NextResponse.json({ error: e.message }, { status: 500 })
  }

  console.log(`[binder/paste] applied (${replace ? 'replace' : 'add'}): ${matchedIds.length} marked, ${removedIds.length} unmarked, ${toAdd.length} added to collection`)
  return NextResponse.json({ ...preview, applied: true, added: toAdd.length })
}
