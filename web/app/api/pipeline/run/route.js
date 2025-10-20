export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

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

// POST { subreddit } -> triggers the Reddit pipeline manually for a single subreddit
export async function POST(req) {
  try {
    const body = await req.json()
    const { subreddit } = body || {}
    if (!subreddit) return NextResponse.json({ error: 'subreddit required' }, { status: 400 })

    console.log('[pipeline/run] starting for', subreddit)
    const { runRedditPipeline } = await importFromRepo('src/reddit/redditPipeline.mjs')
    const insights = await runRedditPipeline(subreddit)
    console.log('[pipeline/run] completed for', subreddit)

    return NextResponse.json({ subreddit, status: 'completed', insights })
  } catch (e) {
    console.error('[pipeline/run] error', e)
    return NextResponse.json({ error: e.message || 'Unexpected error' }, { status: 500 })
  }
}
