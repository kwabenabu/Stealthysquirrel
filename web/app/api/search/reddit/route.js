export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { Buffer } from 'node:buffer'
import { createClient } from '@supabase/supabase-js'
import OpenAI from 'openai'

// Lazy client creators to avoid requiring env at build time
function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url) throw new Error('SUPABASE_URL is required')
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required')
  return createClient(url, key)
}

function getOpenAI() {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY is required')
  return new OpenAI({ apiKey: key })
}

// Helper: create an embedding for text
async function embedText(text) {
  const openai = getOpenAI()
  const res = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: text,
  })
  return res.data?.[0]?.embedding
}

export async function POST(req) {
  try {
    const { query, user_id, limit = 10, subreddit, sort = 'relevance', time = undefined } = await req.json()
    if (!query) return NextResponse.json({ error: 'Missing query' }, { status: 400 })

    console.log('[reddit-search] query:', query)

    const supabase = getSupabase()

    // 1) Search Reddit (OAuth if creds available, fallback to public)
    async function getOAuthToken() {
      const id = process.env.REDDIT_CLIENT_ID
      const secret = process.env.REDDIT_CLIENT_SECRET
      if (!id || !secret) return null
      try {
        const basic = Buffer.from(`${id}:${secret}`).toString('base64')
        const res = await fetch('https://www.reddit.com/api/v1/access_token', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': process.env.REDDIT_USER_AGENT || 'product-feedback-intel/0.1 (by u/anonymous-bot)',
          },
          body: new URLSearchParams({ grant_type: 'client_credentials' }),
        })
        if (!res.ok) return null
        const j = await res.json()
        return j.access_token || null
      } catch (_) {
        return null
      }
    }

    let posts = []
    const token = await getOAuthToken()
    const q = encodeURIComponent(query)
    const lim = Number(limit) || 10
    const sr = subreddit && typeof subreddit === 'string' ? subreddit.trim() : ''
    const sortParam = sort && ['relevance', 'new', 'top', 'comments'].includes(sort) ? sort : 'relevance'
    const timeParam = time && ['hour', 'day', 'week', 'month', 'year', 'all'].includes(time) ? time : undefined

    if (token) {
      const url = sr
        ? `https://oauth.reddit.com/r/${encodeURIComponent(sr)}/search.json?q=${q}&restrict_sr=on&limit=${lim}&sort=${sortParam}${timeParam ? `&t=${timeParam}` : ''}`
        : `https://oauth.reddit.com/search.json?q=${q}&limit=${lim}&sort=${sortParam}${timeParam ? `&t=${timeParam}` : ''}`
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': process.env.REDDIT_USER_AGENT || 'product-feedback-intel/0.1 (by u/anonymous-bot)',
        },
      })
      if (!resp.ok) {
        const t = await resp.text()
        return NextResponse.json({ error: `Reddit OAuth API failed: ${t}` }, { status: 502 })
      }
      const j = await resp.json()
      posts = j?.data?.children?.map((p) => p?.data).filter(Boolean) || []
    } else {
      const url = sr
        ? `https://www.reddit.com/r/${encodeURIComponent(sr)}/search.json?q=${q}&restrict_sr=on&limit=${lim}&sort=${sortParam}${timeParam ? `&t=${timeParam}` : ''}`
        : `https://www.reddit.com/search.json?q=${q}&limit=${lim}&sort=${sortParam}${timeParam ? `&t=${timeParam}` : ''}`
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': process.env.REDDIT_USER_AGENT || 'product-feedback-intel/0.1 (by u/anonymous-bot)',
        },
      })
      if (!resp.ok) {
        const t = await resp.text()
        return NextResponse.json({ error: `Reddit API failed: ${t}` }, { status: 502 })
      }
      const j = await resp.json()
      posts = j?.data?.children?.map((p) => p?.data).filter(Boolean) || []
    }
    if (!posts.length) return NextResponse.json({ message: 'No results found', count: 0 })

    // 2) Store search history (best-effort)
    try {
      await supabase.from('search_history').insert({
        user_id: user_id ?? null,
        query,
        created_at: new Date().toISOString(),
      })
    } catch (e) {
      console.warn('[reddit-search] search_history insert failed (non-fatal):', e.message)
    }

    // 3) Upsert Reddit posts via RPC helper (consistent with schema)
    for (const post of posts) {
      try {
        await supabase.rpc('fn_upsert_reddit', {
          p_reddit_id: post.id,
          p_title: post.title,
          p_content: post.selftext || null,
          p_author: post.author || null,
          p_score: post.score ?? 0,
          p_subreddit: post.subreddit || null,
          p_url: post.permalink ? `https://reddit.com${post.permalink}` : null,
        })
      } catch (e) {
        console.warn('[reddit-search] upsert reddit_data failed (non-fatal):', e.message)
      }
    }

    // 4) Create embeddings for each result and upsert into embeddings table
    //    Keep content_type aligned with existing search RPC ('reddit')
    let embedded = 0
    for (const post of posts) {
      try {
        const text = [post.title, post.selftext].filter(Boolean).join('\n')
        if (!text) continue
        const embedding = await embedText(text)
        if (!embedding) continue
        const payload = {
          content_id: post.id,
          content_type: 'reddit',
          content_text: text,
          embedding,
          metadata: {
            subreddit: post.subreddit,
            score: post.score,
            num_comments: post.num_comments,
            source: 'reddit-search',
          },
          created_at: new Date().toISOString(),
        }
        const { error } = await supabase.from('embeddings').upsert(payload, { onConflict: 'content_id,content_type' })
        if (!error) embedded += 1
        else console.warn('[reddit-search] embeddings upsert error:', error.message)
      } catch (e) {
        console.warn('[reddit-search] embed/upsert failed (non-fatal):', e.message)
      }
    }

    // 5) Return confirmation + small preview
    return NextResponse.json({
      message: 'Search stored',
      count: posts.length,
      embedded,
      preview: posts.slice(0, 3).map((p) => ({ id: p.id, title: p.title })),
    })
  } catch (error) {
    console.error('[reddit-search] error:', error)
    return NextResponse.json({ error: error.message || 'Unexpected error' }, { status: 500 })
  }
}
