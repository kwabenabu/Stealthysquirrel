import Link from 'next/link'

export default function Home() {
  return (
    <main style={{ padding: 20, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h1>Product Feedback Intelligence</h1>
      <p style={{ marginTop: 8, marginBottom: 12 }}>
        <Link href="/product" className="text-blue-600 hover:underline">
          Try the Product Resolver →
        </Link>
      </p>
      <p>Web is running. Quick links:</p>
      <ul>
        <li><a href="/api/hello">/api/hello</a> (API test)</li>
        <li><a href="/search">/search</a> (Semantic search UI)</li>
        <li><a href="/pulse">/pulse</a> (Signal Pulse)</li>
        <li><a href="/opportunities">/opportunities</a> (Opportunities)</li>
      </ul>
      <p style={{ color: '#666' }}>
        Note: These pages call secured APIs. Ensure Supabase env vars are set and SQL/Edge
        functions are deployed, otherwise they will show errors.
      </p>
    </main>
  );
}
