-- Optional tables used by the local Reddit pipeline and resolver caching
-- Run only if you plan to use src/reddit/*.mjs and src/utils/resolveProductEntity.mjs

create extension if not exists vector;
create extension if not exists pgcrypto; -- for gen_random_uuid()

create table if not exists feedback_raw (
  id bigserial primary key,
  source text not null,          -- e.g., 'reddit'
  post_id text not null,         -- source-specific id
  subreddit text,
  author text,
  title text,
  body text,
  url text,
  created_at timestamptz not null default now(),
  unique (source, post_id)
);

create index if not exists idx_feedback_raw_subreddit on feedback_raw(subreddit);
create index if not exists idx_feedback_raw_created_at on feedback_raw(created_at);

create table if not exists feedback_analysis (
  id bigserial primary key,
  feedback_id bigint not null references feedback_raw(id) on delete cascade,
  sentiment text,
  emotions jsonb,
  clusters jsonb,
  summary text,
  embedding vector(1536),
  created_at timestamptz not null default now()
);

create index if not exists idx_feedback_analysis_created_at on feedback_analysis(created_at);

create table if not exists insights (
  id bigserial primary key,
  timeframe text not null, -- 'daily' | 'weekly'
  signal_pulse jsonb,
  next_best_fix jsonb,
  retention_heatmap jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_insights_timeframe on insights(timeframe);
create index if not exists idx_insights_created_at on insights(created_at);

create table if not exists product_entities (
  id uuid primary key default gen_random_uuid(),
  company text,
  product_input text,
  resolved jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_product_entities_lookup on product_entities(company, product_input);

