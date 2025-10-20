import { useEffect, useState } from 'react'

export default function OpportunitiesPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    fetch('/api/opportunities')
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok) throw new Error(j?.error || 'Failed to load opportunities')
        return j
      })
      .then((j) => mounted && setData(j.opportunities || []))
      .catch((e) => mounted && setError(e.message))
    return () => {
      mounted = false
    }
  }, [])

  return (
    <main style={{ padding: 20, fontFamily: 'Inter, system-ui, sans-serif', maxWidth: 1000, margin: '0 auto' }}>
      <h1>Opportunities</h1>
      <p>Cluster-level ranking based on frequency, negativity, and recency.</p>
      {error && <p style={{ color: 'crimson' }}>Error: {error}</p>}
      {!data && !error && <p>Loading…</p>}
      {Array.isArray(data) && (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Cluster</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Type</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #ddd', padding: 8 }}>Freq</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #ddd', padding: 8 }}>Avg Sent</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: 8 }}>Last Seen</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #ddd', padding: 8 }}>Score</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row, i) => (
              <tr key={i}>
                <td style={{ padding: 8 }}>{row.cluster_id}</td>
                <td style={{ padding: 8 }}>{row.content_type}</td>
                <td style={{ padding: 8, textAlign: 'right' }}>{row.freq}</td>
                <td style={{ padding: 8, textAlign: 'right' }}>{row.avg_sent ?? '-'}</td>
                <td style={{ padding: 8 }}>{row.last_seen}</td>
                <td style={{ padding: 8, textAlign: 'right' }}>{row.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  )
}

