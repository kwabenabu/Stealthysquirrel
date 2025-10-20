import OpenAI from 'openai'
import { getSupabase } from './supabaseClient.mjs'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

export async function resolveProductEntity(company, product) {
  if (!company || !product) throw new Error('company and product are required')

  // Optional cache lookup in Supabase
  let cached
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('product_entities')
      .select('resolved')
      .eq('company', company)
      .eq('product_input', product)
      .maybeSingle()
    if (error) throw error
    cached = data?.resolved || null
  } catch (_) {
    // cache is optional; ignore errors
  }
  if (cached) return cached

  const prompt = `
  You are a company–product resolver.
  Given a company and product term, return the exact real-world product name if it exists.
  Always clarify if it's a tech product or not.
  Output JSON with:
  {
    "company": "Full legal company name",
    "product": "Resolved product name",
    "category": "category type (hardware/software/service)",
    "description": "short human-readable explanation",
    "official_url": "known product URL or null",
    "confidence": 0–1
  }

  Example:
  Input: company=Apple, product=phone
  Output:
  {
    "company": "Apple Inc.",
    "product": "iPhone",
    "category": "Smartphone",
    "description": "Apple's flagship smartphone line",
    "official_url": "https://apple.com/iphone",
    "confidence": 0.97
  }

  Now resolve:
  Company: ${company}
  Product: ${product}
  `

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: prompt }],
    response_format: { type: 'json_object' }
  })

  let parsed
  try {
    parsed = JSON.parse(res.choices?.[0]?.message?.content ?? '{}')
  } catch (e) {
    throw new Error('Failed to parse resolver JSON')
  }

  // Basic normalization and defaults
  parsed.company = parsed.company || company
  parsed.product = parsed.product || product
  parsed.confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0.0

  // Optional cache write
  try {
    const supabase = getSupabase()
    await supabase.from('product_entities').insert({
      company,
      product_input: product,
      resolved: parsed
    })
  } catch (_) {
    // ignore cache write failure
  }

  return parsed
}

