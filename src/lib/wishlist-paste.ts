import { normalizeCardName } from '@/lib/deck-idea-parse'

export interface PastedCard {
  line: string
  name: string
  setCode: string | null
  collectorNumber: string | null
}

// ready: found; suggested: name not found, closest match offered; duplicate: already on the wishlist
export type ResolvedStatus = 'ready' | 'duplicate' | 'suggested' | 'not_found'

export interface ResolvedRow {
  line: string
  status: ResolvedStatus
  name: string
  scryfallId: string | null
  setCode: string | null
  setName: string | null
  collectorNumber: string | null
  price: number | null
  imageUrl: string | null
}

export const MAX_PASTE_LINES = 150

// "4x Lightning Bolt", "1 Sol Ring (CMM) 410 *F*", "Smothering Tithe (RNA)", "Rhystic Study"
const LINE_RE = /^(?:\d+x?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★-]+))?)?(?:\s+\*[FE]\*)?$/
const HEADER_RE = /^(commanders?|sideboard|maybeboard|considering|companion|deck|main(?:board)?|tokens?)\s*:?$/i

// Unlike parseDecklist this keeps every board (a pasted maybeboard is still a wishlist) and allows lines with no quantity
export function parseWishlistPaste(text: string): PastedCard[] {
  const seen = new Set<string>()
  const cards: PastedCard[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('//') || line.startsWith('#') || HEADER_RE.test(line)) continue
    const m = line.match(LINE_RE)
    if (!m) continue
    const name = normalizeCardName(m[1])
    const setCode = m[2]?.toLowerCase() ?? null
    const collectorNumber = m[3] ?? null
    const key = [name.toLowerCase(), setCode, collectorNumber].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    cards.push({ line, name, setCode, collectorNumber })
    if (cards.length >= MAX_PASTE_LINES) break
  }
  return cards
}
