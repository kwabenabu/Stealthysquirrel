import { fetchJson, getEnv } from './_utils.mjs'

const base = getEnv('WEB_BASE_URL', 'http://localhost:3000')

async function test(path) {
  const url = `${base}${path}`
  const { ok, status, json, text } = await fetchJson(url)
  if (!ok) {
    console.error(`${path} failed`, status, json || text)
    return false
  }
  const key = Object.keys(json || {})[0]
  const arr = Array.isArray(json?.[key]) ? json[key] : []
  console.log(`${path} OK -> items:`, arr.length)
  return true
}

const ok1 = await test('/api/pulse')
const ok2 = await test('/api/opportunities')

if (!ok1 || !ok2) process.exit(1)

