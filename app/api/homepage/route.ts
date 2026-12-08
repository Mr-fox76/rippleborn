import { PACK_CATALOG } from '@/lib/pack-catalog'
import { getCollectionStats } from '@/lib/pack-results'
import { incrementHomepageVisits } from '@/lib/site-counter'

export async function GET(request: Request) {
  const setId = new URL(request.url).searchParams.get('set')
  const pack = PACK_CATALOG.find((entry) => entry.id === setId)
  if (!pack) return Response.json({ error: 'Invalid set' }, { status: 400 })

  try {
    const stats = await getCollectionStats(pack.id)
    return Response.json(stats, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return Response.json({ error: 'Collection statistics unavailable' }, { status: 503 })
  }
}

export async function POST() {
  const visits = await incrementHomepageVisits()
  if (visits === null) {
    return Response.json({ error: 'Visit count unavailable' }, { status: 503 })
  }
  return Response.json({ visits: visits.toString() }, { headers: { 'Cache-Control': 'no-store' } })
}
