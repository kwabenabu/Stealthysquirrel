// Supabase Edge Function: embed
// Computes embeddings for a specific content_id and updates the embeddings table.
// Env: OPENAI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY')!;
// Supabase Edge Functions do not allow secrets starting with SUPABASE_.
// Support multiple names so projects can set allowed ones (PROJECT_URL/SB_URL, SERVICE_ROLE_KEY).
const SUPABASE_URL =
  Deno.env.get('PROJECT_URL') ||
  Deno.env.get('SB_URL') ||
  Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY =
  Deno.env.get('SERVICE_ROLE_KEY') ||
  Deno.env.get('SB_SERVICE_ROLE_KEY') ||
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

type QueuePayload = { content_type: 'reddit' | 'twitter'; content_id: string; text?: string };

async function getEmbedding(text: string) {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: text, model: 'text-embedding-3-small' }),
  });
  const j = await res.json();
  return j.data?.[0]?.embedding as number[] | undefined;
}

Deno.serve(async (req) => {
  try {
    const payload = (await req.json()) as QueuePayload;
    if (!payload?.content_id) return new Response(JSON.stringify({ error: 'Bad payload' }), { status: 400 });

    // Fetch content text if not provided
    if (!payload.text) {
      const table = payload.content_type === 'reddit' ? 'reddit_data' : 'twitter_data';
      const key = payload.content_type === 'reddit' ? 'reddit_id' : 'tweet_id';
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${key}=eq.${payload.content_id}&select=title,content`, {
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      });
      const rows = await resp.json();
      const t = rows?.[0];
      payload.text = [t?.title, t?.content].filter(Boolean).join(' - ');
    }

    const embedding = await getEmbedding(payload.text!);
    if (!embedding) return new Response(JSON.stringify({ error: 'No embedding' }), { status: 500 });

    // Read existing metadata to merge (preserve keys and set status='ready')
    const existing = await fetch(
      `${SUPABASE_URL}/rest/v1/embeddings?content_id=eq.${payload.content_id}&content_type=eq.${payload.content_type}&select=metadata`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
    );
    let currentMeta: Record<string, unknown> = {};
    if (existing.ok) {
      const arr = await existing.json();
      if (Array.isArray(arr) && arr.length && typeof arr[0]?.metadata === 'object') {
        currentMeta = arr[0].metadata || {};
      }
    }
    const mergedMeta = { ...(currentMeta || {}), status: 'ready' };

    // Update embeddings row with merged metadata
    const patch = await fetch(
      `${SUPABASE_URL}/rest/v1/embeddings?content_id=eq.${payload.content_id}&content_type=eq.${payload.content_type}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
        body: JSON.stringify({ embedding, metadata: mergedMeta }),
      }
    );
    if (!patch.ok) return new Response(await patch.text(), { status: 400 });

    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message || 'Unexpected error' }), { status: 500 });
  }
});
