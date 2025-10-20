import { analyzeProductFeedback } from './redditInterface.mjs'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const [k, v] = a.replace(/^--/, '').split('=')
      out[k] = v ?? argv[i + 1]
      if (!a.includes('=')) i++
    }
  }
  return out
}

async function main() {
  const { company, product } = parseArgs(process.argv.slice(2))
  if (!company || !product) {
    console.error('Usage: node src/reddit/run.mjs --company="Apple" --product="iPhone"')
    process.exit(1)
  }
  try {
    const result = await analyzeProductFeedback(company, product)
    console.log(JSON.stringify(result, null, 2))
  } catch (e) {
    console.error('Failed:', e.message)
    process.exit(1)
  }
}

main()

