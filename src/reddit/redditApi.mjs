// Lightweight Reddit API helper that supports optional OAuth (client credentials)
// Env (optional but recommended for reliability):
// - REDDIT_CLIENT_ID
// - REDDIT_CLIENT_SECRET
// - REDDIT_USER_AGENT (defaults to a generic UA if not provided)

let cachedToken = null
let tokenExpiresAt = 0

function getUA() {
  return process.env.REDDIT_USER_AGENT || 'product-feedback-intel/0.1 (by u/anonymous-bot)'
}

function hasOAuthCreds() {
  return !!(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET)
}

async function fetchToken() {
  const now = Date.now()
  if (cachedToken && tokenExpiresAt > now + 60_000) return cachedToken
  const id = process.env.REDDIT_CLIENT_ID
  const secret = process.env.REDDIT_CLIENT_SECRET
  if (!id || !secret) return null
  const basic = Buffer.from(`${id}:${secret}`).toString('base64')
  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': getUA(),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  })
  if (!res.ok) return null
  const json = await res.json()
  cachedToken = json.access_token || null
  tokenExpiresAt = Date.now() + ((json.expires_in || 3600) * 1000)
  return cachedToken
}

function toUrl(pathOrUrl) {
  if (!pathOrUrl) throw new Error('Missing Reddit URL/path')
  if (/^https?:\/\//i.test(pathOrUrl)) return new URL(pathOrUrl)
  const p = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`
  return new URL(p, 'https://www.reddit.com')
}

export async function redditFetch(pathOrUrl, init = {}) {
  const url = toUrl(pathOrUrl)
  const headers = { Accept: 'application/json', 'User-Agent': getUA(), ...(init.headers || {}) }

  // Prefer OAuth if creds available
  let token = null
  if (hasOAuthCreds()) token = await fetchToken()
  if (token) {
    // Switch host to oauth.reddit.com for OAuth requests
    if (url.hostname.endsWith('reddit.com')) url.hostname = 'oauth.reddit.com'
    headers.Authorization = `Bearer ${token}`
  }

  return fetch(url, { ...init, headers })
}

export async function redditFetchJson(pathOrUrl, init = {}) {
  const res = await redditFetch(pathOrUrl, init)
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : null
  } catch (_) {
    json = null
  }
  return { ok: res.ok, status: res.status, json, text }
}

