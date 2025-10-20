import { resolveProductEntity } from '../utils/resolveProductEntity.mjs'
import { discoverRedditSources } from './redditDiscovery.mjs'
import { runRedditPipeline } from './redditPipeline.mjs'

export async function analyzeProductFeedback(company, product) {
  console.log(`🔎 Resolving product entity for ${company} → ${product}...`)
  const resolved = await resolveProductEntity(company, product)

  if (!resolved || typeof resolved.confidence !== 'number' || resolved.confidence < 0.6) {
    throw new Error(`Low confidence match: ${resolved?.product || product}`)
  }

  console.log(`✅ Matched: ${resolved.company} → ${resolved.product}`)
  const discovery = await discoverRedditSources(resolved.company, resolved.product)

  const results = []
  for (const subreddit of discovery.subreddits) {
    try {
      const insights = await runRedditPipeline(subreddit)
      results.push({ subreddit, insights })
    } catch (e) {
      results.push({ subreddit, error: e.message || 'failed' })
    }
  }

  return { resolved, discovery, results }
}

