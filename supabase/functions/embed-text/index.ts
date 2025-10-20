// Supabase Edge Function: embed-text
// Returns an embedding vector for arbitrary text.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY')!;

Deno.serve(async (req) => {
  try {
    const { text } = await req.json();
    if (!text) return new Response(JSON.stringify({ error: 'text required' }), { status: 400 });

    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text, model: 'text-embedding-3-small' }),
    });
    const j = await res.json();
    const embedding = j.data?.[0]?.embedding as number[] | undefined;
    if (!embedding) return new Response(JSON.stringify({ error: 'No embedding' }), { status: 500 });
    return new Response(JSON.stringify({ embedding }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message || 'Unexpected error' }), { status: 500 });
  }
});

