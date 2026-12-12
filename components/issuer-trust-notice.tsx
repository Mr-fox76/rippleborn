'use client'

import Image from 'next/image'
import { ExternalLink } from 'lucide-react'
import useSWR from 'swr'
import type { LatestMintedNft } from '@/lib/pack-results'
import { CardWithFrame } from '@/components/card-with-frame'

async function fetchLatestMints(url: string): Promise<{ nfts: LatestMintedNft[] }> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Latest mints unavailable')
  return response.json()
}

export function IssuerTrustNotice() {
  const { data, error, isLoading } = useSWR('/api/homepage?feed=latest-mints', fetchLatestMints, {
    refreshInterval: 60_000,
  })
  const latestNfts = data?.nfts ?? []

  return (
    <aside aria-labelledby="issuer-notice-heading" className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h2 id="issuer-notice-heading" className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Latest NFTs on-ledger
        </h2>
        {latestNfts.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4 lg:grid-cols-4">
            {latestNfts.slice(0, 4).map((nft) => {
              const rarityClass = `rarity-${nft.rarity.toLowerCase().replace(/[^a-z]+/g, '-')}`

              return (
                <li key={nft.nftId} className={rarityClass}>
                  <a
                    href={`https://bithomp.com/nft/${nft.nftId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`View ${nft.name} NFT ${nft.nftId} on Bithomp`}
                    className="group block h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <CardWithFrame rarity={nft.rarity} edition={nft.discovery ?? nft.discoveryNumber}>
                      <Image
                        src={nft.image}
                        alt={`${nft.name} NFT artwork`}
                        fill
                        unoptimized
                        loading="lazy"
                        sizes="(max-width: 639px) calc(50vw - 1.5rem), (max-width: 1023px) calc(50vw - 2rem), 320px"
                        className="latest-nft-image object-cover"
                      />
                    </CardWithFrame>
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <ExternalLink className="size-4 shrink-0 text-foreground/70" aria-hidden="true" />
                    </div>
                  </a>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            {isLoading ? 'Loading latest mints…' : error ? 'Latest mints are temporarily unavailable.' : 'No revealed mints yet.'}
          </p>
        )}
      </div>
    </aside>
  )
}
