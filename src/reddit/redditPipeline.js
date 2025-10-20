import { createClient } from '@supabase/supabase-js'
import OpenAI from 'openai'
import fetch from 'node-fetch'

// --- ENV SETUP ---
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

// --- 1. INGEST REDDIT POSTS ---
export async function ingestRedditPosts(subreddit, limit = 50) {
  console.log(`Fetching latest ${limit} posts from r/${subreddit}...`)
  const url = `https://www.reddit.com/r/${subreddit}/new.json?limit=${limit}`
  const res = await fetch(url)
  const json = await res.json()

  const posts = json.data.children.map(p => ({
    source: 'reddit',
    post_id: p.data.id,
    subreddit,
    author: p.data.author,
    title: p.data.title,
    body: p.data.selftext || '',
    created_at: new Date(p.data.created_utc * 1000).toISOString(),
    url: `https://reddit.com${p.data.permalink}`
  }))

  const { error } = await supabase.from('feedback_raw').insert(posts)
  if (error) console.error('Error inserting Reddit posts:', error)
  else console.log(`Inserted ${posts.length} posts into feedback_raw.`)
}

// --- 2. ANALYZE POSTS WITH OPENAI ---
export async function analyzeRedditPosts() {
  console.log('Analyzing unprocessed Reddit posts...')
  const { data: unprocessed, error: fetchError } = await supabase
    .from('feedback_raw')
    .select('*')
    .limit(20)

  if (fetchError) throw fetchError

  for (const post of unprocessed) {
    try {
      const text = `${post.title}\n\n${post.body}`

      // Create embedding
      const embeddingRes = await openai.embeddings.create({
        model: 'text-embedding-3-small',
        input: text
      })
      const embedding = embeddingRes.data[0].embedding

      // Sentiment + Emotion + Clusters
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
        response_format: { type: 'json_object' }
      })

      const parsed = JSON.parse(analysisRes.choices[0].message.content)

      await supabase.from('feedback_analysis').insert({
        feedback_id: post.id,
        sentiment: parsed.sentiment,
        emotions: parsed.emotions,
        clusters: parsed.clusters,
        summary: parsed.summary,
        embedding
      })

      console.log(`✅ Processed post: ${post.post_id}`)
    } catch (err) {
      console.error(`❌ Failed processing post ${post.post_id}`, err.message)
    }
  }
}

// --- 3. GENERATE INSIGHTS DASHBOARD DATA ---
export async function generateInsights(timeframe = 'weekly') {
  console.log(`Generating ${timeframe} insights...`)

  const since =
    timeframe === 'daily'
      ? new Date(Date.now() - 24 * 60 * 60 * 1000)
      : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const { data: feedback, error } = await supabase
    .from('feedback_analysis')
    .select('*')
    .gte('created_at', since.toISOString())

  if (error) throw error

  // Summarize signal pulse
  const summaryPrompt = `
  Based on this JSON feedback analysis data, summarize the key trends:
  1. Daily/weekly sentiment trend (Signal Pulse)
  2. Top negative clusters + suggested fixes (Next Best Fix)
  3. Emotion × feature correlation (Retention Heatmap)
  Output a JSON with these 3 keys.
  Data: ${JSON.stringify(feedback.slice(0, 50))}
  `

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: summaryPrompt }],
    response_format: { type: 'json_object' }
  })

  const insights = JSON.parse(res.choices[0].message.content)

  const { error: insertError } = await supabase.from('insights').insert({
    timeframe,
    signal_pulse: insights['Signal Pulse'] || insights.signal_pulse,
    next_best_fix: insights['Next Best Fix'] || insights.next_best_fix,
    retention_heatmap: insights['Retention Heatmap'] || insights.retention_heatmap
  })

  if (insertError) throw insertError
  console.log(`✅ ${timeframe} insights generated and saved.`)
}

// --- EXAMPLE PIPELINE RUNNER ---
export async function runRedditPipeline() {
  await ingestRedditPosts('ProductManagement', 20)
  await analyzeRedditPosts()
  await generateInsights('weekly')
}

// If you want to test locally:
// runRedditPipeline()

