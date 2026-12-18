const BASE = 'https://api.scryfall.com'
const HEADERS = { 'User-Agent': 'SpencerMTGDashboard/1.0' }

export interface ScryfallCard {
  id: string
  name: string
  mana_cost?: string
  type_line: string
  oracle_text?: string
  power?: string
  toughness?: string
  loyalty?: string
  set: string
  set_name: string
  collector_number: string
  rarity: string
  released_at: string
  full_art?: boolean
  textless?: boolean
  border_color?: string
  frame_effects?: string[]
  image_uris?: { normal: string; art_crop: string; small: string }
  card_faces?: Array<{
    name: string
    mana_cost?: string
    type_line?: string
    oracle_text?: string
    image_uris?: { normal: string; art_crop: string; small: string }
  }>
  prices: {
    usd?: string | null
    usd_foil?: string | null
    usd_etched?: string | null
  }
  tcgplayer_id?: number | null
  scryfall_uri?: string
}

const SECRET_LAIR_SETS = new Set(['slp', 'sld'])

export function frameSuffix(card: ScryfallCard): string {
  if (SECRET_LAIR_SETS.has(card.set)) return ' (secret lair)'
  if (card.full_art) return ' (full art)'
  if (card.frame_effects?.includes('showcase')) return ' (showcase)'
  if (card.frame_effects?.includes('extendedart')) return ' (extended art)'
  if (card.frame_effects?.includes('poster')) return ' (poster)'
  if (card.frame_effects?.includes('inverted')) return ' (inverted)'
  if (card.border_color === 'borderless') return ' (borderless)'
  if (card.frame_effects?.includes('etched')) return ' (etched)'
  if (card.textless) return ' (textless)'
  return ''
}

export class ScryfallRateLimitError extends Error {
  constructor() {
    super('Rate limited by Scryfall')
    this.name = 'ScryfallRateLimitError'
  }
}

// Throws ScryfallRateLimitError on 429 instead of swallowing it — used where the
// caller needs to tell "rate limited" apart from "genuinely not found".
export async function fetchByNameChecked(name: string, setCode?: string): Promise<ScryfallCard | null> {
  const params: Record<string, string> = { fuzzy: name }
  if (setCode) params.set = setCode
  const url = `${BASE}/cards/named?` + new URLSearchParams(params)
  const res = await fetch(url, { headers: HEADERS })

  if (res.status === 429) throw new ScryfallRateLimitError()

  if (res.status === 404) {
    const body = await res.json().catch(() => ({}))
    // Only fall back to search for genuinely ambiguous names (no set code — set+name should be unambiguous)
    if (body?.type === 'ambiguous' && !setCode) {
      const results = await searchCardsChecked(name)
      return results[0] ?? null
    }
    return null
  }

  if (!res.ok) return null
  return res.json()
}

export async function fetchByName(name: string, setCode?: string): Promise<ScryfallCard | null> {
  try {
    return await fetchByNameChecked(name, setCode)
  } catch {
    return null
  }
}

export async function fetchBySetAndNumber(set: string, num: string): Promise<ScryfallCard | null> {
  try {
    const res = await fetch(`${BASE}/cards/${set}/${num}`, { headers: HEADERS })
    if (!res.ok) return null
    return res.json()
  } catch {
    return null
  }
}

export async function fetchById(id: string): Promise<ScryfallCard | null> {
  try {
    const res = await fetch(`${BASE}/cards/${id}`, { headers: HEADERS })
    if (!res.ok) return null
    return res.json()
  } catch {
    return null
  }
}

export async function searchCardsChecked(name: string): Promise<ScryfallCard[]> {
  const url = `${BASE}/cards/search?` + new URLSearchParams({ q: name, order: 'edhrec' })
  const res = await fetch(url, { headers: HEADERS })
  if (res.status === 429) throw new ScryfallRateLimitError()
  if (!res.ok) return []
  const data = await res.json()
  return data?.data?.slice(0, 8) ?? []
}

// One full Scryfall results page (up to 175 cards) plus the total match count.
export async function searchCardsPage(query: string, page: number): Promise<{ cards: ScryfallCard[]; total: number }> {
  const url = `${BASE}/cards/search?` + new URLSearchParams({ q: query, order: 'edhrec', page: String(page) })
  const res = await fetch(url, { headers: HEADERS })
  if (res.status === 429) throw new ScryfallRateLimitError()
  if (!res.ok) return { cards: [], total: 0 }
  const data = await res.json()
  return { cards: data?.data ?? [], total: data?.total_cards ?? 0 }
}

export async function searchCards(name: string): Promise<ScryfallCard[]> {
  try {
    return await searchCardsChecked(name)
  } catch {
    return []
  }
}

export async function searchPrintings(name: string): Promise<ScryfallCard[]> {
  try {
    const url = `${BASE}/cards/search?` + new URLSearchParams({
      q: `!"${name}"`,
      unique: 'prints',
      order: 'released',
      dir: 'desc',
    })
    const res = await fetch(url, { headers: HEADERS })
    if (!res.ok) return []
    const data = await res.json()
    return data?.data?.slice(0, 20) ?? []
  } catch {
    return []
  }
}

// Returns null when Scryfall fails, so callers can tell an outage from a card with no printings
export async function searchAllPrintings(name: string, order: 'released' | 'usd'): Promise<ScryfallCard[] | null> {
  const url = `${BASE}/cards/search?` + new URLSearchParams({
    q: `!"${name}"`,
    unique: 'prints',
    order,
    dir: order === 'usd' ? 'asc' : 'desc',
  })
  try {
    const res = await fetch(url, { headers: HEADERS })
    if (res.status === 404) return []
    if (!res.ok) {
      console.error(`[scryfall] printings for "${name}" (${order}) failed: ${res.status}`)
      return null
    }
    const data = await res.json()
    return data?.data ?? []
  } catch (err) {
    console.error(`[scryfall] printings for "${name}" (${order}) threw:`, err)
    return null
  }
}

export type FoilType = 'none' | 'foil' | 'etched'

export function getPrice(card: ScryfallCard, foil = false): number | null {
  if (foil && card.prices.usd_foil) return parseFloat(card.prices.usd_foil)
  if (card.prices.usd) return parseFloat(card.prices.usd)
  return null
}

export function getPriceByFoilType(card: ScryfallCard, foilType: FoilType): number | null {
  if (foilType === 'etched') {
    if (card.prices.usd_etched) return parseFloat(card.prices.usd_etched)
    if (card.prices.usd_foil) return parseFloat(card.prices.usd_foil)
    return null
  }
  if (foilType === 'foil') return card.prices.usd_foil ? parseFloat(card.prices.usd_foil) : null
  return card.prices.usd ? parseFloat(card.prices.usd) : null
}

export async function fetchCollection(scryfallIds: string[]): Promise<Map<string, ScryfallCard>> {
  const result = new Map<string, ScryfallCard>()
  if (scryfallIds.length === 0) return result

  const BATCH = 75
  for (let i = 0; i < scryfallIds.length; i += BATCH) {
    if (i > 0) await sleep(1100)
    const batch = scryfallIds.slice(i, i + BATCH)
    try {
      const res = await fetch(`${BASE}/cards/collection`, {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifiers: batch.map(id => ({ id })) }),
      })
      if (!res.ok) continue
      const data = await res.json()
      for (const card of data?.data ?? []) {
        result.set(card.id, card)
      }
    } catch {
      // non-fatal — individual fetches still available as fallback
    }
  }
  return result
}

export async function fetchBySetNumbers(identifiers: { set: string; collector_number: string }[]): Promise<ScryfallCard[]> {
  const res = await fetch(`${BASE}/cards/collection`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifiers }),
  })
  if (!res.ok) throw new Error(`Scryfall collection lookup failed (${res.status})`)
  const data = await res.json()
  return data?.data ?? []
}

export function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}
