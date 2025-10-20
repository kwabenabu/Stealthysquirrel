import { getEnv } from './_utils.mjs'

const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY']

const missing = required.filter((k) => !getEnv(k))
if (missing.length) {
  console.error('Env check: missing ->', missing.join(', '))
  process.exit(1)
}

console.log('Env check: OK')

