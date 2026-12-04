import { createMcpHandler } from 'mcp-handler'
import { z } from 'zod'
import { ScryfallRateLimitError, searchCardsPage, type ScryfallCard } from '@/lib/scryfall'
import { BULK_LOOKUP_MAX, compactCard, lookupManyCards, lookupPublicCard } from '@/lib/public-card'

export const dynamic = 'force-dynamic'

const DEFAULT_SEARCH_LIMIT = 25
const SCRYFALL_PAGE_SIZE = 175
const SCRYFALL_DELAY_MS = 100

function cardPrice(card: ScryfallCard) {
  return card.prices.usd ?? card.prices.usd_foil ?? card.prices.usd_etched ?? null
}

function fullResultCard(card: ScryfallCard) {
  const price = cardPrice(card)
  return price ? `${compactCard(card)}\nPrice: $${price}` : compactCard(card)
}

function listResultCard(card: ScryfallCard) {
  const manaCost = card.mana_cost || card.card_faces?.[0]?.mana_cost || null
  const price = cardPrice(card)
  return [card.name, manaCost, card.type_line, price ? `$${price}` : null].filter(Boolean).join(' | ')
}

// Results [start, start + count) in EDHREC order. A slice of up to 175 spans at most two Scryfall pages.
async function searchSlice(query: string, start: number, count: number) {
  const firstScryfallPage = Math.floor(start / SCRYFALL_PAGE_SIZE) + 1
  const lastScryfallPage = Math.floor((start + count - 1) / SCRYFALL_PAGE_SIZE) + 1
  const cards: ScryfallCard[] = []
  let total = 0
  for (let p = firstScryfallPage; p <= lastScryfallPage; p++) {
    if (p > firstScryfallPage) await new Promise(r => setTimeout(r, SCRYFALL_DELAY_MS))
    const result = await searchCardsPage(query, p)
    total = result.total
    cards.push(...result.cards)
    if (result.cards.length < SCRYFALL_PAGE_SIZE) break
  }
  const offset = start - (firstScryfallPage - 1) * SCRYFALL_PAGE_SIZE
  return { cards: cards.slice(offset, offset + count), total }
}

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function failure(message: string) {
  return { ...text(message), isError: true }
}

const handler = createMcpHandler(server => {
  server.registerTool(
    'get_card',
    {
      title: 'Get card',
      description: 'Look up one Magic: The Gathering card by name (fuzzy match). Returns exact oracle text, mana cost, type line, power/toughness or loyalty, each face of double-faced cards, set and USD price. If the name is ambiguous, returns a list of candidate names instead.',
      inputSchema: z.object({
        name: z.string().min(1).describe('Card name, e.g. "Sol Ring"'),
        set: z.string().optional().describe('Optional set code to pick a printing, e.g. "trc"'),
      }),
    },
    async ({ name, set }) => {
      console.log('[mcp] get_card', { name, set })
      try {
        const result = await lookupPublicCard(name, set)
        if (!result) return failure(`No card found for "${name}"`)
        return text(result)
      } catch (err) {
        if (err instanceof ScryfallRateLimitError) return failure('Scryfall rate limited the request. Try again in a few seconds.')
        console.error('[mcp] get_card failed', err)
        return failure('Card lookup failed')
      }
    },
  )

  server.registerTool(
    'get_cards',
    {
      title: 'Get many cards',
      description: `Look up to ${BULK_LOOKUP_MAX} Magic: The Gathering cards by exact name in one call (use this for decklists instead of calling get_card per card). Returns compact text per card: name | mana cost | type | P/T, then oracle text; double-faced cards list each face. Names that don't match exactly are listed under "Not found" so you can retry them with get_card.`,
      inputSchema: z.object({
        names: z.array(z.string().min(1)).min(1).max(BULK_LOOKUP_MAX).describe('Exact card names, one per entry'),
      }),
    },
    async ({ names }) => {
      console.log('[mcp] get_cards', { count: names.length })
      try {
        const { found, notFound } = await lookupManyCards(names)
        const blocks = found.map(compactCard)
        if (notFound.length > 0) blocks.push(`Not found (${notFound.length}): ${notFound.join('; ')}`)
        console.log('[mcp] get_cards done', { found: found.length, notFound: notFound.length })
        return text(blocks.join('\n\n'))
      } catch (err) {
        if (err instanceof ScryfallRateLimitError) return failure('Scryfall rate limited the request. Try again in a few seconds.')
        console.error('[mcp] get_cards failed', err)
        return failure('Bulk card lookup failed')
      }
    },
  )

  server.registerTool(
    'search_cards',
    {
      title: 'Search cards',
      description: `Search Magic: The Gathering cards with Scryfall search syntax (e.g. "t:creature c:g o:draw cmc<=3", "otag:sac-outlet id<=BG"), most popular in Commander first. detail "full" (default) gives name | mana cost | type | P/T, oracle text and USD price per card. detail "list" gives one line per card (name | mana cost | type | price), cheap enough to scan up to ${SCRYFALL_PAGE_SIZE} cards at once: use it to survey a broad query, then call get_cards for the full text of the ones you want. The first line gives the total match count and the next page to request.`,
      inputSchema: z.object({
        query: z.string().min(1).describe('Scryfall search query'),
        limit: z.number().int().min(1).max(SCRYFALL_PAGE_SIZE).optional().describe(`Cards to return, 1–${SCRYFALL_PAGE_SIZE}. Default ${DEFAULT_SEARCH_LIMIT}.`),
        detail: z.enum(['full', 'list']).optional().describe('"full" (default): oracle text included. "list": one line per card.'),
        page: z.number().int().min(1).optional().describe('Page of results, each page holding `limit` cards. Default 1.'),
      }),
    },
    async ({ query, limit = DEFAULT_SEARCH_LIMIT, detail = 'full', page = 1 }) => {
      console.log('[mcp] search_cards', { query, limit, detail, page })
      try {
        const start = (page - 1) * limit
        const { cards, total } = await searchSlice(query, start, limit)
        if (cards.length === 0) {
          return failure(total > 0 ? `Page ${page} is past the end: "${query}" has ${total} cards.` : `No cards match "${query}"`)
        }

        const first = start + 1
        const last = start + cards.length
        const hasMore = last < total
        const header = `Cards ${first}–${last} of ${total} for "${query}" (page ${page}, limit ${limit}).${hasMore ? ` More: call again with page ${page + 1} and the same limit.` : ' That is all of them.'}`
        const body = detail === 'list' ? cards.map(listResultCard).join('\n') : cards.map(fullResultCard).join('\n\n')
        console.log('[mcp] search_cards done', { total, page, limit, detail, returned: cards.length })
        return text(`${header}\n\n${body}`)
      } catch (err) {
        if (err instanceof ScryfallRateLimitError) return failure('Scryfall rate limited the request. Try again in a few seconds.')
        console.error('[mcp] search_cards failed', err)
        return failure('Card search failed')
      }
    },
  )
}, { serverInfo: { name: 'tapntrack-cards', version: '1.0.0' } })

export { handler as GET, handler as POST, handler as DELETE }
