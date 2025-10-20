import { useMemo, useState } from 'react'

// Product Resolver UI (3 steps):
// 1) User enters company + product
// 2) Show resolved entity and ask for confirmation (supports "Refresh Resolution")
// 3) Run Reddit discovery + pipeline per subreddit and show insights
//
// Notes:
// - Tailwind classes are included; if Tailwind isn't configured yet, inline styles provide a neutral gray fallback.
// - Uses Next API endpoints: /api/product/analyze and /api/pipeline/run

export default function ProductResolverPage() {
  const [company, setCompany] = useState('')
  const [product, setProduct] = useState('')

  const [step, setStep] = useState(1) // 1=input, 2=confirm, 3=results
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  const [resolved, setResolved] = useState(null)
  const [discovery, setDiscovery] = useState(null)
  const [results, setResults] = useState([])
  const [cacheHit, setCacheHit] = useState(false)

  const neutralBg = useMemo(() => ({ backgroundColor: '#f3f4f6', minHeight: '100vh' }), [])

  function showToast(msg) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function callAnalyze(payload) {
    const res = await fetch('/api/product/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(data?.error || 'Analyze failed')
    }
    return data
  }

  // Step 1: resolve entity only (no pipeline yet)
  async function onResolve(e) {
    e?.preventDefault()
    setError('')
    setLoading(true)
    try {
      console.log('UI: Resolving entity (resolveOnly=true)...')
      const data = await callAnalyze({ company, product, resolveOnly: true })
      setResolved(data.resolved || null)
      setDiscovery(data.discovery || null)
      setCacheHit(Boolean(data.cacheHit))
      setResults([])
      setStep(2)
      if (data.cacheHit) showToast('Used cached resolution')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Step 2: confirm and run full pipeline
  async function onConfirm() {
    setError('')
    setLoading(true)
    try {
      console.log('UI: Running full pipeline...')
      const data = await callAnalyze({ company, product, resolveOnly: false })
      setResolved(data.resolved || null)
      setDiscovery(data.discovery || null)
      setResults(data.results || [])
      setStep(3)
      showToast('Pipeline completed')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Refresh resolution (ignore cache) but stay in step 2
  async function onRefreshResolution() {
    setError('')
    setLoading(true)
    try {
      console.log('UI: Refreshing resolution (forceRefresh=true)...')
      const data = await callAnalyze({ company, product, resolveOnly: true, forceRefresh: true })
      setResolved(data.resolved || null)
      setDiscovery(data.discovery || null)
      setCacheHit(Boolean(data.cacheHit))
      setResults([])
      showToast('Resolution refreshed via OpenAI')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Optional: re-run pipeline for a single subreddit
  async function rerunForSubreddit(subreddit) {
    setError('')
    setLoading(true)
    try {
      console.log(`UI: Re-running pipeline for r/${subreddit}...`)
      const res = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subreddit }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Manual pipeline run failed')

      setResults((prev) => {
        const next = Array.isArray(prev) ? [...prev] : []
        const idx = next.findIndex((x) => x.subreddit === subreddit)
        if (idx >= 0) {
          next[idx] = { subreddit, insights: data.insights, status: 'completed' }
        } else {
          next.push({ subreddit, insights: data.insights, status: 'completed' })
        }
        return next
      })
      showToast(`Re-ran pipeline for r/${subreddit}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="bg-gray-100 min-h-screen" style={neutralBg}>
      <main className="max-w-3xl mx-auto p-6">
        <h1 className="text-2xl font-semibold mb-2">Product Resolver</h1>
        <p className="text-gray-600 mb-6">
          Enter a company and product. We’ll resolve the entity, discover relevant subreddits, and run analysis.
        </p>

        {toast ? (
          <div className="mb-4 p-3 rounded bg-green-100 text-green-800 border border-green-300">
            {toast}
          </div>
        ) : null}
        {error ? (
          <div className="mb-4 p-3 rounded bg-red-100 text-red-800 border border-red-300">
            Error: {error}
          </div>
        ) : null}

        {/* Step 1: Input */}
        <section className="mb-6 p-4 rounded bg-white shadow">
          <h2 className="text-lg font-medium mb-3">1) Input</h2>
          <form onSubmit={onResolve} className="grid gap-3">
            <input
              className="border rounded px-3 py-2"
              placeholder="Company (e.g., Apple)"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              required
            />
            <input
              className="border rounded px-3 py-2"
              placeholder="Product (e.g., phone)"
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              required
            />
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 bg-blue-600 text-white rounded disabled:opacity-50"
              >
                {loading && step === 1 ? 'Resolving…' : 'Resolve'}
              </button>
              <span className="text-sm text-gray-500">
                We will resolve the product but won’t run analysis yet.
              </span>
            </div>
          </form>
        </section>

        {/* Step 2: Confirmation */}
        <section className="mb-6 p-4 rounded bg-white shadow">
          <h2 className="text-lg font-medium mb-3">2) Confirm Resolution</h2>
          {!resolved ? (
            <p className="text-gray-500">Resolve first to review the entity here.</p>
          ) : (
            <div className="grid gap-2">
              <div className="text-sm text-gray-600">
                {cacheHit ? 'Cache: HIT' : 'Cache: MISS'}
              </div>
              <div className="border rounded p-3 bg-gray-50">
                <div><strong>Company:</strong> {resolved.company}</div>
                <div><strong>Product:</strong> {resolved.product}</div>
                <div><strong>Category:</strong> {resolved.category}</div>
                <div><strong>Description:</strong> {resolved.description}</div>
                <div><strong>URL:</strong> {resolved.official_url || '—'}</div>
                <div><strong>Confidence:</strong> {typeof resolved.confidence === 'number' ? resolved.confidence.toFixed(2) : resolved.confidence}</div>
              </div>
              <div className="flex items-center gap-3 mt-2">
                <button
                  onClick={onConfirm}
                  disabled={loading}
                  className="px-4 py-2 bg-green-600 text-white rounded disabled:opacity-50"
                >
                  {loading && step === 2 ? 'Running…' : 'Confirm & Run Analysis'}
                </button>
                <button
                  onClick={onRefreshResolution}
                  disabled={loading}
                  className="px-4 py-2 bg-gray-700 text-white rounded disabled:opacity-50"
                >
                  {loading && step === 2 ? 'Refreshing…' : 'Refresh Resolution'}
                </button>
              </div>
              {discovery?.subreddits?.length ? (
                <div className="mt-3">
                  <div className="font-medium mb-1">Discovered Subreddits</div>
                  <div className="flex flex-wrap gap-2">
                    {discovery.subreddits.map((s) => (
                      <span key={s} className="px-2 py-1 rounded bg-gray-200 text-gray-800 text-sm">
                        r/{s}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* Step 3: Results */}
        <section className="mb-6 p-4 rounded bg-white shadow">
          <h2 className="text-lg font-medium mb-3">3) Results</h2>
          {!results?.length ? (
            <p className="text-gray-500">Results will appear here after analysis runs.</p>
          ) : (
            <div className="grid gap-4">
              {results.map((r) => (
                <div key={r.subreddit} className="border rounded p-3 bg-gray-50">
                  <div className="flex items-center justify-between">
                    <div className="font-medium">r/{r.subreddit}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-600">Status: {r.status || (r.error ? 'error' : 'completed')}</span>
                      <button
                        onClick={() => rerunForSubreddit(r.subreddit)}
                        disabled={loading}
                        className="px-2 py-1 bg-indigo-600 text-white rounded text-sm disabled:opacity-50"
                      >
                        Re-run
                      </button>
                    </div>
                  </div>
                  {r.error ? (
                    <div className="mt-2 text-sm text-red-700">Error: {r.error}</div>
                  ) : r.insights ? (
                    <div className="mt-2 text-sm text-gray-800">
                      <div className="font-medium">Insights</div>
                      <pre className="text-xs overflow-auto bg-white border rounded p-2">
                        {JSON.stringify(r.insights, null, 2)}
                      </pre>
                    </div>
                  ) : (
                    <div className="mt-2 text-sm text-gray-600">No insights yet.</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

