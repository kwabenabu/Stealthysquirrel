import { fetchJson, getEnv, sleep } from './_utils.mjs'

const base = getEnv('WEB_BASE_URL', 'http://localhost:3000')
const SUPABASE_URL = getEnv('SUPABASE_URL')
const SRK = getEnv('SUPABASE_SERVICE_ROLE_KEY')

if (!SUPABASE_URL || !SRK) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const id = `demo-${Date.now()}`

// 1) Seed via Next API
const ingest = await fetchJson(`${base}/api/ingest/reddit`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    reddit_id: id,
    title: 'The UI is slow on mobile',
    content: 'Scrolling freezes on the settings page',
    author: 'tester',
    score: 0,
    subreddit: 'ProductManagement',
    url: 'https://reddit.com/r/ProductManagement',
    metadata: { sentiment: -0.6, cluster_id: 'ui-performance' },
  }),
})
if (!ingest.ok) {
  console.error('Ingest failed', ingest.status, ingest.json || ingest.text)
  process.exit(1)
}
console.log('Ingest OK ->', ingest.json)

// 2) Poll for embedding ready
const headers = { apikey: SRK, Authorization: `Bearer ${SRK}` }
let ready = false
for (let i = 0; i < 30; i++) {
  await sleep(2000)
  const q = await fetchJson(
    `${SUPABASE_URL}/rest/v1/embeddings?content_id=eq.${id}&content_type=eq.reddit&select=embedding,metadata`,
    { headers }
  )
  if (q.ok && Array.isArray(q.json) && q.json.length) {
    const row = q.json[0]
    if (row.embedding && (!row.metadata || row.metadata.status === 'ready')) {
      ready = true
      break
    }
  }
  process.stdout.write('.')
}
console.log('')
if (!ready) {
  console.error('Embedding not ready after timeout')
  process.exit(1)
}
console.log('Embedding ready')

// 3) Search
const search = await fetchJson(`${base}/api/search`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: 'mobile scrolling slow', content_type: 'reddit', subreddit: 'ProductManagement', limit: 5 }),
})
if (!search.ok) {
  console.error('Search failed', search.status, search.json || search.text)
  process.exit(1)
}
const results = search.json?.results || []
console.log('Search OK -> results:', results.length)
if (results.length) {
  console.log('Top result:', results[0])
}

