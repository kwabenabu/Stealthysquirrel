// Subreddit discovery for a company/product.
// Uses Reddit's public subreddit search API with a heuristic fallback.

function normalize(str = '') {
  return String(str).toLowerCase().replace(/[^a-z0-9]+/g, '')
}

async function searchSubreddits(term, { limit = 10 } = {}) {
  if (!term) return []
  const url = `/subreddits/search.json?q=${encodeURIComponent(term)}&limit=${limit}`
  try {
    const { ok, json } = await redditFetchJson(url)
    if (!ok) return []
    const items = json?.data?.children?.map((c) => c?.data).filter(Boolean) || []
    // Rank by subscribers, then active accounts
    items.sort((a, b) => (b.subscribers || 0) - (a.subscribers || 0))
    return items.map((i) => i.display_name).filter(Boolean)
  } catch (_) {
    return []
  }
}

export async function discoverRedditSources(company, product) {
  const subs = new Set()
  const c = normalize(company)
  const p = normalize(product)

  // Query Reddit for likely subs using combined and separate terms
  const queries = [
    [company, product].filter(Boolean).join(' '),
    company,
    product,
  ].filter(Boolean)

  for (const q of queries) {
    const found = await searchSubreddits(q, { limit: 10 })
    for (const name of found) subs.add(name)
  }

  // Heuristic fallbacks
  if (p) subs.add(p)
  if (c) subs.add(c)
  if (p && c && p !== c) subs.add(`${p}${c}`)

  // Common tech/product feedback communities
  ;['ProductManagement', 'technology', 'software', 'programming', 'sysadmin', 'startup'].forEach((s) => subs.add(s))

  // Ensure strings and filter too-short names
  const subreddits = Array.from(subs).filter((s) => s && s.length >= 3)

  return {
    company,
    product,
    subreddits,
  }
}
import { redditFetchJson } from './redditApi.mjs'
