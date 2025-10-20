import { fetchJson, getEnv } from './_utils.mjs'

const base = getEnv('WEB_BASE_URL', 'http://localhost:3000')
const url = `${base}/api/hello`

const { ok, status, json, text } = await fetchJson(url)
if (!ok) {
  console.error('API /api/hello failed', status, json || text)
  process.exit(1)
}
console.log('API /api/hello OK ->', json)

