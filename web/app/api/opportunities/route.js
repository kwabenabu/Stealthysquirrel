export const runtime = 'nodejs';

import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const url = `${process.env.SUPABASE_URL}/rest/v1/vw_opportunities?select=*`;
    const res = await fetch(url, {
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });
    if (!res.ok) return NextResponse.json({ error: await res.text() }, { status: 400 });
    const data = await res.json();
    return NextResponse.json({ opportunities: data });
  } catch (e) {
    return NextResponse.json({ error: e.message || 'Unexpected error' }, { status: 500 });
  }
}

