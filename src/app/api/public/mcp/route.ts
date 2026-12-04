import { createMcpHandler } from 'mcp-handler'
import { z } from 'zod'
import { ScryfallRateLimitError, searchCardsPage, type ScryfallCard } from '@/lib/scryfall'
import { BULK_LOOKUP_MAX, compactCard, lookupManyCards, lookupPublicCard } from '@/lib/public-card'

export const dynamic = 'force-dynamic'

// Scryfall serves 175 cards per page, so 25 splits each one into exactly 7 of ours
const SEARCH_PAGE_SIZE = 25
const SCRYFALL_PAGE_SIZE = 175
const OUR_PAGES_PER_SCRYFALL_PAGE = SCRYFALL_PAGE_SIZE / SEARCH_PAGE_SIZE

function searchResultCard(card: ScryfallCard) {
  const price = card.prices.usd ?? card.prices.usd_foil
  return price ? `${compactCard(card)}\nPrice: $${price}` : compactCard(card)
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
      description: `Search Magic: The Gathering cards with Scryfall search syntax (e.g. "t:creature c:g o:draw cmc<=3", "otag:sac-outlet id<=BG"). Returns ${SEARCH_PAGE_SIZE} cards per page, most popular in Commander first, as compact text: name | mana cost | type | P/T, oracle text, and USD price. The first line gives the total match count and the next page number; call again with page to get more.`,
      inputSchema: z.object({
        query: z.string().min(1).describe('Scryfall search query'),
        page: z.number().int().min(1).optional().describe(`Page of results, ${SEARCH_PAGE_SIZE} cards each. Default 1.`),
      }),
    },
    async ({ query, page = 1 }) => {
      console.log('[mcp] search_cards', { query, page })
      try {
        const scryfallPage = Math.floor((page - 1) / OUR_PAGES_PER_SCRYFALL_PAGE) + 1
        const offset = ((page - 1) % OUR_PAGES_PER_SCRYFALL_PAGE) * SEARCH_PAGE_SIZE
        const { cards, total } = await searchCardsPage(query, scryfallPage)
        const pageCards = cards.slice(offset, offset + SEARCH_PAGE_SIZE)
        if (pageCards.length === 0) {
          return failure(total > 0 ? `Page ${page} is past the end: "${query}" has ${total} cards.` : `No cards match "${query}"`)
        }

        const first = (page - 1) * SEARCH_PAGE_SIZE + 1
        const last = first + pageCards.length - 1
        const hasMore = last < total
        const header = `Cards ${first}–${last} of ${total} for "${query}" (page ${page}).${hasMore ? ` More: call again with page ${page + 1}.` : ' That is all of them.'}`
        console.log('[mcp] search_cards done', { total, page, returned: pageCards.length })
        return text([header, ...pageCards.map(searchResultCard)].join('\n\n'))
      } catch (err) {
        if (err instanceof ScryfallRateLimitError) return failure('Scryfall rate limited the request. Try again in a few seconds.')
        console.error('[mcp] search_cards failed', err)
        return failure('Card search failed')
      }
    },
  )
}, { serverInfo: { name: 'tapntrack-cards', version: '1.0.0' } })

export { handler as GET, handler as POST, handler as DELETE }
