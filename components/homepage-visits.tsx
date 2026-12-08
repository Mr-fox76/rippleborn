'use client'

import useSWR from 'swr'

async function recordVisit(url: string): Promise<{ visits: string }> {
  const response = await fetch(url, { method: 'POST' })
  if (!response.ok) throw new Error('Visit count unavailable')
  return response.json()
}

export function HomepageVisits() {
  const { data } = useSWR('/api/homepage', recordVisit, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  })

  return (
    <dl
      aria-label="Total site visits"
      className="mx-auto flex items-center justify-center gap-4 rounded-xl border border-gold/40 bg-gold/[0.06] px-6 py-4 shadow-[0_0_28px_color-mix(in_oklch,var(--gold)_16%,transparent)]"
    >
      <dt className="font-mono text-xs uppercase tracking-[0.25em] text-gold">Site visits</dt>
      <dd className="font-mono text-3xl font-bold tabular-nums text-gold sm:text-4xl">
        {data ? BigInt(data.visits).toLocaleString() : <><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></>}
      </dd>
    </dl>
  )
}
