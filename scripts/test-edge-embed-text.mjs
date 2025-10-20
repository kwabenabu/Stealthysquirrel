import { fetchJson, getEnv } from './_utils.mjs'

const SUPABASE_URL = getEnv('SUPABASE_URL')
const SUPABASE_ANON_KEY = getEnv('SUPABASE_ANON_KEY')
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_ANON_KEY')
  process.exit(1)
}

const url = `${SUPABASE_URL}/functions/v1/embed-text`
const { ok, status, json, text } = await fetchJson(url, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ text: 'hello world' }),
})

if (!ok || !json?.embedding) {
  console.error('Edge embed-text failed', status, json || text)
  process.exit(1)
}

console.log('Edge embed-text OK -> dim', json.embedding.length)

