export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error('SUPABASE_URL is required');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required');
  return createClient(url, key);
}

export async function POST(req) {
  try {
    const body = await req.json();
    const { reddit_id, title, content, author, score, subreddit, url, metadata } = body;

    if (!reddit_id) return NextResponse.json({ error: 'reddit_id required' }, { status: 400 });

    const supabase = getSupabase();
    const { data: post, error: upsertErr } = await supabase.rpc('fn_upsert_reddit', {
      p_reddit_id: reddit_id,
      p_title: title,
      p_content: content,
      p_author: author,
      p_score: score,
      p_subreddit: subreddit,
      p_url: url,
    });
    if (upsertErr) return NextResponse.json({ error: upsertErr.message }, { status: 400 });

    const { data: embedRow, error: queueErr } = await supabase.rpc('fn_queue_embedding', {
      p_content_id: reddit_id,
      p_content_type: 'reddit',
      p_content_text: [title, content].filter(Boolean).join(' - '),
      p_metadata: metadata ?? {},
    });
    if (queueErr) return NextResponse.json({ error: queueErr.message }, { status: 400 });

    // Fire-and-forget: trigger edge function to compute embedding
    const efUrl = `${process.env.SUPABASE_URL}/functions/v1/embed`;
    fetch(efUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ content_type: 'reddit', content_id: reddit_id }),
    }).catch(() => {});

    return NextResponse.json({ ok: true, post, embedRow });
  } catch (e) {
    return NextResponse.json({ error: e.message || 'Unexpected error' }, { status: 500 });
  }
}
