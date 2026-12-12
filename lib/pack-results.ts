import { createHash } from 'node:crypto'
import { desc, eq, inArray } from 'drizzle-orm'
import { revalidateTag, unstable_cache } from 'next/cache'
import { addDiscoveryNumbers } from '@/lib/card-discoveries'
import { getCardSetLine } from '@/lib/collection-catalog'
import { CHROMATIC_ABYSS_POOL } from '@/lib/chromatic-abyss'
import { CYBORG_COWBOY_POOL } from '@/lib/cyborg-cowboy'
import { MR_SLACK_POOL } from '@/lib/mr-slack'
import { db } from '@/lib/db'
import { packResults, revealedNfts } from '@/lib/db/schema'
import { CARD_POOL, getDisplayCardName, type Card, type PackSetId } from '@/lib/rippleborn'

export type MintedPackCard = Card & {
  mintStatus: 'minted' | 'skipped' | 'failed'
  nftId?: string
  offerId?: string
  mintedAt?: string
  claimExpiresAt?: string
  discoveryNumber?: number
  discoveredTotal?: number
  // Edition line frozen at fulfill time (never recounted): "{discovery} / {discoveredAtPull}".
  discovery?: number
  discoveredAtPull?: number
  // Quieter set line frozen at fulfill time: "{setCode} {cardNumber}/{setSize}" (e.g. "CYB 07/22").
  setCode?: string
  cardNumber?: number
  setSize?: number
  reason?: string
}

export type PackResultRecord = {
  cards: Card[]
  mintResults: MintedPackCard[] | null
  commitment: string
  status: string
}

export type CollectionStats = {
  packsOpened: number
  rareFound: number
  epicFound: number
  legendaryFound: number
  mythicFound: number
  limitedFound: number
  phoenixFound: number
  ultimateFound: number
}

export const EMPTY_COLLECTION_STATS: CollectionStats = {
  packsOpened: 0,
  rareFound: 0,
  epicFound: 0,
  legendaryFound: 0,
  mythicFound: 0,
  limitedFound: 0,
  phoenixFound: 0,
  ultimateFound: 0,
}

function canonicalCards(cards: Card[]) {
  return JSON.stringify(
    cards.map((card) => ({
      id: card.id,
      name: card.name,
      rarity: card.rarity,
      slot: card.slot,
      image: card.image,
      uri: card.uri ?? null,
      edition: card.edition ?? null,
      maxSupply: card.maxSupply ?? null,
      limited: card.limited ?? false,
    })),
  )
}

export function createPackCommitment(paymentTxHash: string, cards: Card[]) {
  return createHash('sha256')
    .update(`${paymentTxHash}:${canonicalCards(cards)}`)
    .digest('hex')
}

async function queryCollectionStats(setId?: PackSetId): Promise<CollectionStats> {
  const fulfilledPacks = await db
    .select({ cards: packResults.cardsJson })
    .from(packResults)
    .where(eq(packResults.status, 'fulfilled'))
  const setCardNames: Record<PackSetId, Set<string>> = {
    ledgerborn: new Set(Object.values(CARD_POOL).flat().map((card) => card.name)),
    'cyborg-cowboy': new Set(Object.values(CYBORG_COWBOY_POOL).flat().map((card) => card.name)),
    'chromatic-abyss': new Set(Object.values(CHROMATIC_ABYSS_POOL).flat().map((card) => card.name)),
    'mr-slack': new Set(Object.values(MR_SLACK_POOL).flat().map((card) => card.name)),
  }

  return fulfilledPacks.reduce<CollectionStats>(
    (stats, record) => {
      const cards = record.cards as Card[]
      if (setId) {
        let possibleSets = Object.keys(setCardNames) as PackSetId[]
        let recognizedCard = false
        for (const card of cards) {
          const matchingSets = (Object.keys(setCardNames) as PackSetId[]).filter((id) => setCardNames[id].has(card.name))
          if (matchingSets.length === 0) continue
          recognizedCard = true
          possibleSets = possibleSets.filter((id) => matchingSets.includes(id))
        }
        if (!recognizedCard || possibleSets.length !== 1 || possibleSets[0] !== setId) return stats
      }

      stats.packsOpened += 1

      for (const card of cards) {
        if (card.limited) stats.limitedFound += 1
        if (card.name === 'The Phoenix' || card.rarity === 'Phoenix') {
          stats.phoenixFound += 1
          continue
        }
        if (card.rarity === 'Ultimate') {
          stats.ultimateFound += 1
          continue
        }

        if (card.rarity === 'Rare') {
          stats.rareFound += 1
        } else if (card.rarity === 'Epic') {
          stats.epicFound += 1
        } else if (card.rarity === 'Legendary') {
          stats.legendaryFound += 1
        } else if (card.rarity === 'Mythic') {
          stats.mythicFound += 1
        }
      }

      return stats
    },
    { ...EMPTY_COLLECTION_STATS },
  )
}

export const getCollectionStats = unstable_cache(
  queryCollectionStats,
  ['collection-stats-v2'],
  { revalidate: 300, tags: ['pack-results'] },
)

export type LatestMintedNft = {
  nftId: string
  name: string
  image: string
  rarity: Card['rarity']
  discoveryNumber?: number
  discoveredTotal?: number
  cardIdentifier?: string
  discovery?: number
  discoveredAtPull?: number
  setCode?: string
  cardNumber?: number
  setSize?: number
}

// Marks a minted NFT as revealed (buyer flipped it in the pack-opening UI). Idempotent —
// only the first flip inserts. Bogus ids are harmless: the feed only surfaces ids that also
// exist in a fulfilled pack's mint results.
export async function markNftRevealed(nftId: string) {
  await db.insert(revealedNfts).values({ nftId }).onConflictDoNothing()
  revalidateTag('pack-results', 'max')
}

async function queryLatestMintedNfts(limit = 5): Promise<LatestMintedNft[]> {
  // Pull a wide window of recent packs since only flipped cards qualify for the feed.
  const recentPacks = await db
    .select({ mintResults: packResults.mintResultsJson })
    .from(packResults)
    .where(eq(packResults.status, 'fulfilled'))
    .orderBy(desc(packResults.updatedAt))
    .limit(Math.max(limit * 8, 64))

  const candidates = recentPacks
    .flatMap((record) => (record.mintResults ?? []) as MintedPackCard[])
    .filter((card): card is MintedPackCard & { nftId: string } => card.mintStatus === 'minted' && Boolean(card.nftId))
    .sort((a, b) => Date.parse(b.mintedAt ?? '0') - Date.parse(a.mintedAt ?? '0'))

  if (candidates.length === 0) return []

  // Only surface cards the buyer has actually flipped/revealed.
  const revealedRows = await db
    .select({ nftId: revealedNfts.nftId })
    .from(revealedNfts)
    .where(inArray(revealedNfts.nftId, candidates.map((card) => card.nftId)))
  const revealedSet = new Set(revealedRows.map((row) => row.nftId))

  const latest = candidates
    .filter((card) => revealedSet.has(card.nftId))
    .slice(0, limit)
    .map(({ nftId, name, image, rarity, discovery, discoveredAtPull, setCode, cardNumber, setSize }) => ({
      nftId,
      name: getDisplayCardName(name),
      image,
      rarity,
      discovery,
      discoveredAtPull,
      setCode,
      cardNumber,
      setSize,
    }))

  // Attach cardIdentifier (on-art code) and, for cards minted before edition fields were
  // frozen, fall back to the stable ordinal (shown as N / N) and an inferred set line so
  // no card ever renders a growing denominator.
  const withIdentifiers = await addDiscoveryNumbers(latest)
  return withIdentifiers.map((entry) => {
    const nft = entry as typeof entry & { discoveryNumber?: number }
    const discovery = nft.discovery ?? nft.discoveryNumber
    const discoveredAtPull = nft.discoveredAtPull ?? nft.discoveryNumber
    if (nft.setCode) return { ...nft, discovery, discoveredAtPull }
    const setLine = getCardSetLine(nft.name)
    return {
      ...nft,
      discovery,
      discoveredAtPull,
      setCode: setLine?.code,
      cardNumber: setLine?.cardNumber,
      setSize: setLine?.setSize,
    }
  })
}

export const getLatestMintedNfts = unstable_cache(
  queryLatestMintedNfts,
  ['latest-minted-nfts'],
  { revalidate: 300, tags: ['pack-results'] },
)

export async function getPackResult(orderId: number): Promise<PackResultRecord | null> {
  const [record] = await db
    .select({
      cards: packResults.cardsJson,
      mintResults: packResults.mintResultsJson,
      commitment: packResults.commitment,
      status: packResults.status,
    })
    .from(packResults)
    .where(eq(packResults.orderId, orderId))
    .limit(1)

  if (!record) return null

  return {
    cards: record.cards as Card[],
    mintResults: record.mintResults as MintedPackCard[] | null,
    commitment: record.commitment,
    status: record.status,
  }
}

export async function commitPackResult(input: {
  orderId: number
  buyer: string
  paymentTxHash: string
  cards: Card[]
}) {
  const commitment = createPackCommitment(input.paymentTxHash, input.cards)
  const inserted = await db
    .insert(packResults)
    .values({
      orderId: input.orderId,
      buyer: input.buyer,
      paymentTxHash: input.paymentTxHash,
      cardsJson: input.cards,
      commitment,
    })
    .onConflictDoNothing()
    .returning({ commitment: packResults.commitment })

  if (inserted.length > 0) return { cards: input.cards, commitment }

  const existing = await getPackResult(input.orderId)
  if (!existing) throw new Error('This payment is already tied to another pack order.')
  return { cards: existing.cards, commitment: existing.commitment }
}

export async function saveMintResults(orderId: number, cards: MintedPackCard[]) {
  await db
    .update(packResults)
    .set({ status: 'fulfilled', mintResultsJson: cards, errorMessage: null, updatedAt: new Date() })
    .where(eq(packResults.orderId, orderId))
  revalidateTag('pack-results', 'max')
}

export async function markPackFailed(orderId: number, message: string) {
  await db
    .update(packResults)
    .set({ status: 'failed', errorMessage: message, updatedAt: new Date() })
    .where(eq(packResults.orderId, orderId))
}
