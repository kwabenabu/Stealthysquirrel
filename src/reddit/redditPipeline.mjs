import OpenAI from 'openai'
import { getSupabase } from '../utils/supabaseClient.mjs'
import { redditFetchJson } from './redditApi.mjs'

// Reddit pipeline with batched inserts to reduce DB load and avoid maintenance_work_mem issues.
// Functions:
// - ingestRedditPosts(subreddit, limit)
// - analyzeRedditPosts({ batchSize })
// - generateInsights(timeframe)
// - runRedditPipeline(subreddit, opts)

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
const supabase = getSupabase()

// Helper to batch an array into chunks
function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

// 1) Ingest Reddit posts (batched inserts)
export async function ingestRedditPosts(subreddit, limit = 50) {
  if (!subreddit) throw new Error('subreddit is required')
  console.log(`[pipeline] Fetching latest ${limit} posts from r/${subreddit}...`)
  const url = `/r/${subreddit}/new.json?limit=${limit}`
  const { ok, json, text, status } = await redditFetchJson(url)
  if (!ok) {
    throw new Error(`Reddit fetch failed (${status}): ${text || 'no body'}`)
  }

  const posts = (json?.data?.children || []).map((p) => ({
    source: 'reddit',
    post_id: p?.data?.id,
    subreddit,
    author: p?.data?.author,
    title: p?.data?.title,
    body: p?.data?.selftext || '',
    created_at: new Date((p?.data?.created_utc || 0) * 1000).toISOString(),
    url: `https://reddit.com${p?.data?.permalink}`,
  }))

  if (!posts.length) {
    console.warn('[pipeline] No posts fetched from Reddit API')
    return { inserted: 0, batches: 0 }
  }

  const BATCH_SIZE = 20
  const chunks = chunk(posts, BATCH_SIZE)
  let totalInserted = 0
  for (let i = 0; i < chunks.length; i++) {
    const batch = chunks[i]
    const { error } = await supabase.from('feedback_raw').insert(batch)
    if (error) {
      console.error(`[pipeline] Error inserting batch ${i + 1}/${chunks.length}:`, error.message)
      throw error
    }
    totalInserted += batch.length
    console.log(`[pipeline] Inserted batch ${i + 1}/${chunks.length} size=${batch.length}`)
  }

  console.log(`[pipeline] Inserted ${totalInserted} posts into feedback_raw`)
  return { inserted: totalInserted, batches: chunks.length }
}

// 2) Analyze posts with OpenAI (batched inserts into feedback_analysis)
export async function analyzeRedditPosts({ batchSize = 20 } = {}) {
  console.log('[pipeline] Analyzing latest Reddit posts...')
  const { data: items, error: fetchError } = await supabase
    .from('feedback_raw')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(batchSize)

  if (fetchError) throw fetchError
  if (!items?.length) return { processed: 0, batches: 0 }

  const BATCH_SIZE = 10
  let processed = 0
  let pendingRows = [] // for feedback_analysis
  let pendingEmbeds = [] // for embeddings table

  for (const post of items) {
    try {
      const text = `${post.title || ''}\n\n${post.body || ''}`.trim()
      if (!text) continue

      // Embedding
      const embeddingRes = await openai.embeddings.create({
        model: 'text-embedding-3-small',
        input: text,
      })
      const embedding = embeddingRes.data[0].embedding

      // Sentiment / Emotion / Clusters
      const analysisPrompt = `
      Analyze this Reddit feedback and return JSON:
      {
        "sentiment": "positive | neutral | negative",
        "emotions": ["frustration", "delight", ...],
        "clusters": ["pricing confusion", "UI friction", "feature request", ...],
        "summary": "short 1-sentence summary"
      }
      Text: """${text}"""
      `
      const analysisRes = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: analysisPrompt }],
        response_format: { type: 'json_object' },
      })
      const parsed = JSON.parse(analysisRes.choices[0].message.content)

      // Queue analysis row for feedback_analysis
      pendingRows.push({
        feedback_id: post.id,
        sentiment: parsed.sentiment,
        emotions: parsed.emotions,
        clusters: parsed.clusters,
        summary: parsed.summary,
        embedding,
      })

      // Queue mirror row for embeddings search table
      pendingEmbeds.push({
        content_id: post.post_id,
        content_type: 'reddit',
        content_text: text,
        embedding,
        metadata: {
          sentiment: parsed.sentiment,
          emotions: parsed.emotions,
          clusters: parsed.clusters,
          source: 'pipeline',
        },
      })

      // Insert in batches to reduce overhead
      if (pendingRows.length >= BATCH_SIZE) {
        // Flush analysis rows
        const rows = pendingRows.splice(0, pendingRows.length)
        const { error: insertErr } = await supabase.from('feedback_analysis').insert(rows)
        if (insertErr) throw insertErr

        // Flush embeddings rows (upsert on content_id+content_type)
        const emb = pendingEmbeds.splice(0, pendingEmbeds.length)
        if (emb.length) {
          const { error: upsertErr } = await supabase.from('embeddings').upsert(emb, { onConflict: 'content_id,content_type' })
          if (upsertErr) throw upsertErr
          console.log(`[pipeline] Upserted embeddings batch size=${emb.length}`)
        }

        processed += rows.length
        console.log(`[pipeline] Inserted analysis batch size=${rows.length}`)
      }
    } catch (err) {
      console.error(`[pipeline] Failed processing post ${post.post_id}`, err.message)
    }
  }

  // Flush any remaining rows
  if (pendingRows.length) {
    const rows = pendingRows.splice(0, pendingRows.length)
    const { error: insertErr } = await supabase.from('feedback_analysis').insert(rows)
    if (insertErr) throw insertErr
    processed += rows.length
    console.log(`[pipeline] Inserted final analysis batch size=${rows.length}`)
  }
  if (pendingEmbeds.length) {
    const emb = pendingEmbeds.splice(0, pendingEmbeds.length)
    const { error: upsertErr } = await supabase.from('embeddings').upsert(emb, { onConflict: 'content_id,content_type' })
    if (upsertErr) throw upsertErr
    console.log(`[pipeline] Upserted final embeddings batch size=${emb.length}`)
  }

  return { processed }
}

// 3) Generate insights and save
export async function generateInsights(timeframe = 'weekly') {
  console.log(`[pipeline] Generating ${timeframe} insights...`)

  const since =
    timeframe === 'daily'
      ? new Date(Date.now() - 24 * 60 * 60 * 1000)
      : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const { data: feedback, error } = await supabase
    .from('feedback_analysis')
    .select('*')
    .gte('created_at', since.toISOString())

  if (error) throw error

  const summaryPrompt = `
  Based on this JSON feedback analysis data, summarize the key trends:
  1. Daily/weekly sentiment trend (Signal Pulse)
  2. Top negative clusters + suggested fixes (Next Best Fix)
  3. Emotion × feature correlation (Retention Heatmap)
  Output a JSON with these 3 keys.
  Data: ${JSON.stringify((feedback || []).slice(0, 50))}
  `

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: summaryPrompt }],
    response_format: { type: 'json_object' },
  })

  const insights = JSON.parse(res.choices[0].message.content)

  const payload = {
    timeframe,
    signal_pulse: insights['Signal Pulse'] || insights.signal_pulse,
    next_best_fix: insights['Next Best Fix'] || insights.next_best_fix,
    retention_heatmap: insights['Retention Heatmap'] || insights.retention_heatmap,
  }

  const { error: insertError } = await supabase.from('insights').insert(payload)
  if (insertError) throw insertError
  console.log(`[pipeline] ${timeframe} insights generated and saved.`)
  return { insights: payload }
}

// 4) Orchestrator: ingest → analyze → insights; returns insights payload
export async function runRedditPipeline(subreddit, { limit = 20, timeframe = 'weekly' } = {}) {
  await ingestRedditPosts(subreddit, limit)
  await analyzeRedditPosts()
  const { insights } = await generateInsights(timeframe)
  return insights
}
