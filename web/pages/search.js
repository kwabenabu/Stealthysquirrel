import { useState } from 'react'

export default function SearchPage() {
  const [query, setQuery] = useState('')
  const [contentType, setContentType] = useState('')
  const [subreddit, setSubreddit] = useState('')
  const [limit, setLimit] = useState(20)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState(null)
  const [ingestIfEmpty, setIngestIfEmpty] = useState(true)
  const [forceIngest, setForceIngest] = useState(false)
  const [ingestSubreddit, setIngestSubreddit] = useState('')
  const [ingestSort, setIngestSort] = useState('relevance')
  const [ingestTime, setIngestTime] = useState('')
  const [includeDemo, setIncludeDemo] = useState(false)

  async function onSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setResults(null)
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          content_type: contentType || undefined,
          subreddit: subreddit || undefined,
          limit: Number(limit) || 20,
          ingest_if_empty: Boolean(ingestIfEmpty),
          force_ingest: Boolean(forceIngest),
          ingest_params: {
            subreddit: ingestSubreddit || undefined,
            sort: ingestSort || undefined,
            time: ingestTime || undefined,
          },
          include_demo: Boolean(includeDemo),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Search failed')
      setResults(data.results || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <main style={{ padding: 20, fontFamily: 'Inter, system-ui, sans-serif', maxWidth: 800, margin: '0 auto' }}>
      <h1>Semantic Search</h1>
      <p>Search embeddings with optional filters.</p>
      <form onSubmit={onSubmit} style={{ display: 'grid', gap: 12, marginTop: 12 }}>
        <input
          placeholder="Query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          required
          style={{ padding: 8 }}
        />
        <div style={{ display: 'flex', gap: 12 }}>
          <input
            placeholder="content_type (e.g., reddit|twitter)"
            value={contentType}
            onChange={(e) => setContentType(e.target.value)}
            style={{ padding: 8, flex: 1 }}
          />
          <input
            placeholder="subreddit (optional)"
            value={subreddit}
            onChange={(e) => setSubreddit(e.target.value)}
            style={{ padding: 8, flex: 1 }}
          />
          <input
            type="number"
            min={1}
            max={100}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            style={{ padding: 8, width: 120 }}
          />
        </div>
        <div style={{ display: 'grid', gap: 8, padding: 8, border: '1px solid #eee' }}>
          <div style={{ fontWeight: 600 }}>Ingestion options</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={ingestIfEmpty} onChange={(e) => setIngestIfEmpty(e.target.checked)} />
            Fetch from Reddit if empty
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={forceIngest} onChange={(e) => setForceIngest(e.target.checked)} />
            Always fetch from Reddit before searching
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              placeholder="Ingest subreddit (optional)"
              value={ingestSubreddit}
              onChange={(e) => setIngestSubreddit(e.target.value)}
              style={{ padding: 8, flex: 1 }}
            />
            <select value={ingestSort} onChange={(e) => setIngestSort(e.target.value)} style={{ padding: 8 }}>
              <option value="relevance">relevance</option>
              <option value="new">new</option>
              <option value="top">top</option>
              <option value="comments">comments</option>
            </select>
            <select value={ingestTime} onChange={(e) => setIngestTime(e.target.value)} style={{ padding: 8 }}>
              <option value="">any time</option>
              <option value="hour">last hour</option>
              <option value="day">past day</option>
              <option value="week">past week</option>
              <option value="month">past month</option>
              <option value="year">past year</option>
              <option value="all">all time</option>
            </select>
          </div>
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={includeDemo} onChange={(e) => setIncludeDemo(e.target.checked)} />
          Include demo rows
        </label>
        <button type="submit" disabled={loading} style={{ padding: '8px 12px' }}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      {error && (
        <p style={{ color: 'crimson', marginTop: 12 }}>Error: {error}</p>
      )}

      {Array.isArray(results) && (
        <div style={{ marginTop: 16 }}>
          <h3>Results ({results.length})</h3>
          <ul style={{ paddingLeft: 16 }}>
            {results.map((r, idx) => (
              <li key={idx} style={{ marginBottom: 8 }}>
                <div><strong>{r.content_type}</strong> · <code>{r.content_id}</code></div>
                <div style={{ color: '#555' }}>{r.content_text}</div>
                <div style={{ fontSize: 12, color: '#777' }}>
                  distance: {typeof r.distance === 'number' ? r.distance.toFixed(4) : r.distance} · similarity: {typeof r.similarity === 'number' ? r.similarity.toFixed(4) : r.similarity}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  )
}
