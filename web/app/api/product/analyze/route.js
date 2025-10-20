export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Helper to dynamically import from repo root even when running under web/
async function importFromRepo(relPath) {
  const candidates = [
    path.join(process.cwd(), relPath),
    path.join(process.cwd(), '..', relPath),
    path.join(process.cwd(), '..', '..', relPath),
  ]
  let lastErr
  for (const abs of candidates) {
    try {
      return await import(pathToFileURL(abs).href)
    } catch (e) {
      lastErr = e
    }
  }
  throw new Error(`Module not found: ${relPath}`)
}

// POST handler: Accepts { company, product, resolveOnly?, forceRefresh? }
// - resolveOnly=true: resolve + discover only (no pipeline run)
// - resolveOnly=false: resolve + discover + run pipeline per subreddit
export async function POST(req) {
  const started = Date.now()
  try {
    const body = await req.json()
    const { company, product, resolveOnly = false, forceRefresh = false } = body || {}
    if (!company || !product) {
      return NextResponse.json({ error: 'company and product required' }, { status: 400 })
    }

    console.log('[analyze] start', { company, product, resolveOnly, forceRefresh })

    const [{ getSupabase }, { resolveProductEntity }, { discoverRedditSources }, { runRedditPipeline }] =
      await Promise.all([
        importFromRepo('src/utils/supabaseClient.mjs'),
        importFromRepo('src/utils/resolveProductEntity.mjs'),
        importFromRepo('src/reddit/redditDiscovery.mjs'),
        importFromRepo('src/reddit/redditPipeline.mjs'),
      ])

    const supabase = getSupabase()

    // Try cache if not forcing refresh (best-effort)
    let cacheHit = false
    let resolved = null
    if (!forceRefresh) {
      try {
        const { data, error } = await supabase
          .from('product_entities')
          .select('resolved')
          .eq('company', company)
          .eq('product_input', product)
          .maybeSingle()
        if (!error && data?.resolved) {
          cacheHit = true
          resolved = data.resolved
          console.log('[analyze] cache hit for entity')
        }
      } catch (_) {
        // cache table might not exist — ignore
      }
    }

    // If not cached, resolve via OpenAI
    if (!resolved) {
      console.log('[analyze] resolving via OpenAI')
      resolved = await resolveProductEntity(company, product)
    }

    const discovery = await discoverRedditSources(resolved.company, resolved.product)
    console.log('[analyze] discovered subreddits:', discovery.subreddits)

    if (resolveOnly) {
      // Return early with just resolution + discovery
      const elapsed = Date.now() - started
      return NextResponse.json({ resolved, discovery, results: [], cacheHit, elapsed_ms: elapsed })
    }

    // Run pipeline per subreddit
    const results = []
    for (const subreddit of discovery.subreddits) {
      try {
        console.log('[analyze] running pipeline for', subreddit)
        const insights = await runRedditPipeline(subreddit)
        results.push({ subreddit, insights, status: 'completed' })
      } catch (e) {
        console.error('[analyze] pipeline error for', subreddit, e.message)
        results.push({ subreddit, error: e.message, status: 'error' })
      }
    }

    const elapsed = Date.now() - started
    return NextResponse.json({ resolved, discovery, results, cacheHit, elapsed_ms: elapsed })
  } catch (e) {
    console.error('[analyze] error', e)
    return NextResponse.json({ error: e.message || 'Unexpected error' }, { status: 500 })
  }
}
