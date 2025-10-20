import { useEffect, useState } from 'react'

export default function PulsePage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    fetch('/api/pulse')
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok) throw new Error(j?.error || 'Failed to load pulse')
        return j
      })
      .then((j) => mounted && setData(j.pulse || []))
      .catch((e) => mounted && setError(e.message))
    return () => {
      mounted = false
    }
  }, [])

  return (
    <main style={{ padding: 20, fontFamily: 'Inter, system-ui, sans-serif', maxWidth: 900, margin: '0 auto' }}>
      <h1>Signal Pulse</h1>
      <p>Daily rollup of content with average sentiment.</p>
      {error && <p style={{ color: 'crimson' }}>Error: {error}</p>}
      {!data && !error && <p>Loading…</p>}
      {Array.isArray(data) && (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Day</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Type</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Subreddit</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #ddd', padding: 8 }}>Items</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #ddd', padding: 8 }}>Avg Sentiment</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row, i) => (
              <tr key={i}>
                <td style={{ padding: 8 }}>{row.day}</td>
                <td style={{ padding: 8 }}>{row.content_type}</td>
                <td style={{ padding: 8 }}>{row.subreddit}</td>
                <td style={{ padding: 8, textAlign: 'right' }}>{row.items}</td>
                <td style={{ padding: 8, textAlign: 'right' }}>{row.avg_sentiment ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  )
}

