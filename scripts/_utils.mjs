import fetchPkg from 'node-fetch'
import { config } from 'dotenv'

// Load environment variables from .env file
config()

export const fetch = globalThis.fetch || fetchPkg

export function getEnv(name, fallback = undefined) {
  const v = process.env[name]
  return v == null || v === '' ? fallback : v
}

export function requireEnv(names = []) {
  const missing = names.filter((n) => !getEnv(n))
  if (missing.length) {
    const msg = `Missing required env: ${missing.join(', ')}`
    throw new Error(msg)
  }
  return true
}

export async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts)
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : null
  } catch (_) {
    json = null
  }
  return { ok: res.ok, status: res.status, headers: res.headers, json, text }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

