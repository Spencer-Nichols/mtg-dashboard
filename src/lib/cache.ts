import { Redis } from '@upstash/redis'

const redis = new Redis({
  url: process.env.KV_REST_API_URL!,
  token: process.env.KV_REST_API_TOKEN!,
})

const TTL_SECONDS = 24 * 60 * 60

export interface CacheEntry {
  price: number | null
  foilPrice: number | null
  etchedPrice: number | null
  imageUrl: string | null
  backImageUrl?: string | null
  timestamp: number
  setName?: string
  setCode?: string
  rarity?: string
  typeLine?: string
  manapoolPrice?: number | null
  manapoolUrl?: string | null
}

export async function getCached(key: string): Promise<CacheEntry | null> {
  return redis.get<CacheEntry>(key)
}

export async function getCachedMany(keys: string[]): Promise<(CacheEntry | null)[]> {
  if (keys.length === 0) return []
  return redis.mget<(CacheEntry | null)[]>(...keys)
}

export async function setCached(
  key: string,
  price: number | null,
  foilPrice: number | null,
  imageUrl: string | null,
  meta?: { setName?: string; setCode?: string; rarity?: string; typeLine?: string; backImageUrl?: string | null; etchedPrice?: number | null }
) {
  const { etchedPrice = null, ...rest } = meta ?? {}
  const entry: CacheEntry = { price, foilPrice, etchedPrice, imageUrl, timestamp: Date.now(), ...rest }
  await redis.set(key, entry, { ex: TTL_SECONDS })
}

export async function setManapoolPrice(key: string, price: number | null, url: string | null) {
  const existing = await redis.get<CacheEntry>(key)
  if (!existing) return
  await redis.set(key, { ...existing, manapoolPrice: price, manapoolUrl: url }, { ex: TTL_SECONDS })
}

export function getCachedPriceByFoilType(cached: CacheEntry, foilType: string): number | null {
  if (foilType === 'etched') return cached.etchedPrice ?? cached.foilPrice ?? cached.price
  if (foilType === 'foil') return cached.foilPrice ?? cached.price
  return cached.price
}

export function cacheKey(name: string, setCode: string) {
  return `price:${name.toLowerCase()}|${setCode.toLowerCase()}`
}

const SEALED_GROUPS_TTL = 24 * 60 * 60

export async function getSealedGroups(): Promise<unknown[] | null> {
  return redis.get<unknown[]>('tcgcsv:groups')
}

export async function setSealedGroups(groups: unknown[]) {
  await redis.set('tcgcsv:groups', groups, { ex: SEALED_GROUPS_TTL })
}

const CRON_TIMESTAMP_KEY = 'cron:last_run'

export async function setCronTimestamp() {
  await redis.set(CRON_TIMESTAMP_KEY, Date.now())
}

export async function getCronTimestamp(): Promise<number | null> {
  return redis.get<number>(CRON_TIMESTAMP_KEY)
}

const CRON_ALERT_KEY = 'cron:alert_sent'
// Just under a day, so the cap has expired by the same run tomorrow
const CRON_ALERT_TTL = 23 * 60 * 60

export async function cronAlertSentRecently(): Promise<boolean> {
  return (await redis.get(CRON_ALERT_KEY)) != null
}

export async function markCronAlertSent() {
  await redis.set(CRON_ALERT_KEY, Date.now(), { ex: CRON_ALERT_TTL })
}

const SEALED_CRON_TIMESTAMP_KEY = 'cron:sealed_last_run'

export async function setSealedCronTimestamp() {
  await redis.set(SEALED_CRON_TIMESTAMP_KEY, Date.now())
}

export async function getSealedCronTimestamp(): Promise<number | null> {
  return redis.get<number>(SEALED_CRON_TIMESTAMP_KEY)
}

// Curated lookups for /api/public/card — oracle text/type/mana cost don't change
// day-to-day, so caching these avoids re-hitting Scryfall for repeat queries.
const PUBLIC_CARD_TTL = 24 * 60 * 60

export function publicCardCacheKey(query: string, setCode?: string) {
  return `public-card:${query.trim().toLowerCase()}|${(setCode ?? '').toLowerCase()}`
}

export async function getCachedPublicCard<T>(key: string): Promise<T | null> {
  return redis.get<T>(key)
}

export async function setCachedPublicCard<T>(key: string, value: T) {
  await redis.set(key, value, { ex: PUBLIC_CARD_TTL })
}
