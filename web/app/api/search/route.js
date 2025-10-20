export const runtime = 'nodejs';

import { NextResponse } from 'next/server';

async function embedQueryText(text) {
  // First try Supabase Edge Function embed-text
  try {
    const efUrl = `${process.env.SUPABASE_URL}/functions/v1/embed-text`;
    const embRes = await fetch(efUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (embRes.ok) {
      const emb = await embRes.json();
      if (emb?.embedding) return emb.embedding;
    }
  } catch (_) {
    // ignore and fall through to OpenAI
  }

  // Fallback: call OpenAI embeddings directly if key is present
  if (!process.env.OPENAI_API_KEY) return null;
  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input: text, model: 'text-embedding-3-small' }),
    });
    const j = await res.json();
    return j?.data?.[0]?.embedding ?? null;
  } catch (e) {
    return null;
  }
}

export async function POST(req) {
  try {
    const {
      query,
      content_type,
      subreddit,
      limit = 20,
      include_demo = false,
      ingest_if_empty = false,
      force_ingest = false,
      ingest_params = {},
    } = await req.json();
    if (!query) return NextResponse.json({ error: 'query required' }, { status: 400 });
    
    // Get query embedding via Edge Function, with OpenAI fallback
    const embedding = await embedQueryText(query);
    if (!embedding) return NextResponse.json({ error: 'Embedding failed' }, { status: 400 });

    // Optionally ingest from Reddit first (force refresh)
    if (force_ingest && query) {
      try {
        const base = process.env.WEB_BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
        await fetch(`${base}/api/search/reddit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            limit: Math.min(20, Number(limit) || 20),
            ...ingest_params,
          }),
        }).then((r) => r.text()).catch(() => {});
      } catch (_) {}
    }

    // Call RPC directly via PostgREST
    const rpcUrl = `${process.env.SUPABASE_URL}/rest/v1/rpc/fn_search_feedback`;
    const rpcRes = await fetch(rpcUrl, {
      method: 'POST',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_query: embedding,
        p_limit: limit,
        p_content_type: content_type ?? null,
        p_subreddit: subreddit ?? null,
      }),
    });
    if (!rpcRes.ok) {
      const text = await rpcRes.text();
      return NextResponse.json({ error: text }, { status: 400 });
    }
    let data = await rpcRes.json();

    // Hide seeded demo rows by default (e.g., content_id starting with 'demo-')
    if (!include_demo && Array.isArray(data)) {
      data = data.filter((r) => typeof r?.content_id === 'string' && !r.content_id.startsWith('demo-'));
    }

    // Optional: if no results and caller allows, try ingesting from Reddit search
    if (Array.isArray(data) && data.length === 0 && ingest_if_empty && query) {
      try {
        const base = process.env.WEB_BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
        const res = await fetch(`${base}/api/search/reddit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, limit: Math.min(20, Number(limit) || 20) }),
        });
        // best-effort; ignore response body
        await res.text();
      } catch (_) {}

      // Re-run search once after ingestion
      const retry = await fetch(rpcUrl, {
        method: 'POST',
        headers: {
          apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_query: embedding,
          p_limit: limit,
          p_content_type: content_type ?? null,
          p_subreddit: subreddit ?? null,
        }),
      });
      if (retry.ok) {
        data = await retry.json();
        if (!include_demo && Array.isArray(data)) {
          data = data.filter((r) => typeof r?.content_id === 'string' && !r.content_id.startsWith('demo-'));
        }
      }
    }

    return NextResponse.json({ results: data });
  } catch (e) {
    return NextResponse.json({ error: e.message || 'Unexpected error' }, { status: 500 });
  }
}
