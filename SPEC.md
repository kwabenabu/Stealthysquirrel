# Product Feedback Intelligence — SpecMD

## Overview

End-to-end product feedback intelligence system combining a Next.js web API, Supabase (SQL + RPC + views + Edge Functions), and an optional Reddit pipeline for ingest, analysis, and insights generation. Vector semantics are powered by OpenAI embeddings and pgvector; reporting is surfaced via SQL views and API routes.

## Architecture

- Web App (Next.js)
  - API routes for search, pulse, opportunities, and Reddit ingest.
  - Uses Supabase REST/RPC (service key) and Edge Functions for embedding.
  - All routes run in `nodejs` runtime to keep secrets server-side.

- Supabase
  - SQL setup for extensions, indexes, triggers, RPCs, and reporting views.
  - Edge Functions
    - `embed`: compute and persist embeddings for a content_id.
    - `embed-text`: return an embedding vector for arbitrary text.

- Reddit Pipeline (older design, optional)
  - `/src/reddit/redditPipeline.js` combines:
    - `ingestRedditPosts` → fetch r/<subreddit> posts to `feedback_raw`.
    - `analyzeRedditPosts` → OpenAI embedding + GPT sentiment/emotions/clusters to `feedback_analysis`.
    - `generateInsights` → aggregate last day/week into `insights` (Signal Pulse, Next Best Fix, Retention Heatmap).
    - `runRedditPipeline` → orchestrates the three steps.

## Data Model

- Current (repo SQL) — `supabase/sql/setup.sql`
  - Extensions: `vector`, `pg_trgm`.
  - Tables (assumed): `embeddings`, `reddit_data`, `twitter_data`.
  - Embeddings column ensured: `embeddings.embedding vector(1536)`; defaults + `updated_at` trigger.
  - Indexes: IVFFLAT on embeddings, plus helpful btree/gin indexes.
  - RPCs:
    - `fn_upsert_reddit(...)`
    - `fn_upsert_tweet(...)`
    - `fn_queue_embedding(...)`
    - `fn_search_feedback(p_query vector(1536), p_limit, p_content_type, p_subreddit)`
  - Views:
    - `vw_pulse_daily` — daily rollups with avg sentiment.
    - `vw_opportunities` — cluster ranking by freq z-score, negativity, recency.

- Older pipeline (to reconcile)
  - Tables: `feedback_raw`, `feedback_analysis`, `insights`.
  - Stores embedding per `feedback_analysis` row alongside NLP metadata.

Reconciliation options:
- A) Keep pipeline tables; add views/RPCs to consume them; or
- B) Write pipeline outputs into `embeddings` + attach NLP metadata under `embeddings.metadata` or a linked analysis table.

## API Routes (Web)

- POST `/api/search` — `web/app/api/search/route.js`
  - Body: `{ query: string, content_type?: string, subreddit?: string, limit?: number=20 }`
  - Flow: Edge Function `embed-text` → RPC `fn_search_feedback` → results with `distance`/`similarity`.
  - Response: `{ results: Array<...> } | { error }`

- GET `/api/pulse` — `web/app/api/pulse/route.js`
  - Returns `vw_pulse_daily` via PostgREST.
  - Response: `{ pulse: Array<...> } | { error }`

- GET `/api/opportunities` — `web/app/api/opportunities/route.js`
  - Returns `vw_opportunities` via PostgREST.
  - Response: `{ opportunities: Array<...> } | { error }`

- POST `/api/ingest/reddit` — `web/app/api/ingest/reddit/route.js`
  - Body: `{ reddit_id, title?, content?, author?, score?, subreddit?, url?, metadata? }`
  - Flow: RPC `fn_upsert_reddit` → RPC `fn_queue_embedding` → fire-and-forget Edge Function `embed`.
  - Response: `{ ok: true, post, embedRow } | { error }`

## Edge Functions

- `embed` — `supabase/functions/embed/index.ts`
  - Input: `{ content_type: 'reddit'|'twitter', content_id: string, text?: string }`
  - Fetches source text if needed via PostgREST, computes OpenAI embedding, PATCHes `embeddings` with vector and sets `metadata.status='ready'`.

- `embed-text` — `supabase/functions/embed-text/index.ts`
  - Input: `{ text: string }`
  - Returns: `{ embedding: number[] }`.

## Reddit Pipeline (`/src/reddit`)

Single combined file: `redditPipeline.mjs` with functions:

- `ingestRedditPosts(subreddit, limit)`
  - Fetches latest posts from `https://www.reddit.com/r/${subreddit}/new.json?limit=${limit}`.
  - Inserts normalized rows into `feedback_raw`.

- `analyzeRedditPosts()`
  - Loads recent posts from `feedback_raw`.
  - Embeds text with `text-embedding-3-small`.
  - GPT (`gpt-4o-mini`) extracts `sentiment`, `emotions[]`, `clusters[]`, `summary`.
  - Inserts into `feedback_analysis` with `embedding`.

- `generateInsights(timeframe)`
  - Aggregates `feedback_analysis` over daily/weekly window.
  - GPT summarizes into Signal Pulse, Next Best Fix, Retention Heatmap.
  - Writes into `insights`.

- `runRedditPipeline(subreddit, opts)`
  - Convenience orchestrator: ingest → analyze → generate; returns computed `insights` for the timeframe.

Dependencies required (for local pipeline runs): `@supabase/supabase-js`, `openai`, and `node-fetch` (or rely on Node 18+/20 global `fetch`).

### Product Resolver + Interface

- `src/utils/resolveProductEntity.mjs`
  - Uses OpenAI (`gpt-4o-mini`) to normalize a company/product pair into a canonical product with metadata and confidence.
  - Optional caching to Supabase table `product_entities` when available.

- `src/reddit/redditDiscovery.mjs`
  - Heuristic subreddit discovery for a company/product. Can be upgraded to search Reddit or use a curated table.

- `src/reddit/redditInterface.mjs`
  - `analyzeProductFeedback(company, product)`
    - Resolves product entity → discovers subreddits → runs pipeline per subreddit → returns `{ resolved, discovery, results }`.

## Data Flow

1) Ingest (Reddit)
- Client/cron → POST `/api/ingest/reddit` → upsert + queue
- Edge function `embed` computes and writes the vector to `embeddings`.

2) Search
- Client → POST `/api/search` → Edge `embed-text` to embed query → RPC `fn_search_feedback` returns nearest neighbors.

3) Reporting
- Client → GET `/api/pulse` or `/api/opportunities` → PostgREST views.

4) Pipeline (optional)
- Job/cron → `runRedditPipeline()` → writes to `feedback_*` tables and `insights`.

## Environment & Secrets

Required server-side variables:
- `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL` for client creation in controlled server contexts)
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `SUPABASE_ANON_KEY` (server → Edge Function calls)
- `OPENAI_API_KEY`

Other present but not yet used in code: `PINECONE_API_KEY`, `TWITTER_BEARER_TOKEN`, `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT`.

Security note: Do not expose the service-role key to clients. Treat the committed `.env` as sensitive; rotate keys if any real secrets were committed.

## Build & Run

- Docker Compose: `docker compose up --build`
  - Web at `http://localhost:3000` (Next.js standalone)
  - API at `http://localhost:4000` (Node hello server)

- Web dev: `cd web && npm install && npm run dev`

- Edge Functions: deploy `embed` and `embed-text` with `OPENAI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` configured in the function environment.

- Pipeline local run:
  - Ensure deps installed (`@supabase/supabase-js`, `openai`, `node-fetch` if needed).
  - Run via Node with env loaded (e.g., `node src/reddit/redditPipeline.mjs` or import and call `runRedditPipeline`).

## Optional SQL (Caching)

To cache product resolution (saves tokens):

```
create table if not exists product_entities (
  id uuid primary key default uuid_generate_v4(),
  company text,
  product_input text,
  resolved jsonb,
  created_at timestamp default now()
);
```

## Future Work / Decisions

- Decide schema reconciliation (use `feedback_*` vs. `embeddings` + `reddit_data`) and wire reporting accordingly.
- Add input validation/rate limits on API routes.
- Add minimal UI to query search and show pulse/opportunities.
- Consider moving from service-role RPC calls to server-side Supabase client with RLS policies where possible.
