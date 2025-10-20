-- Core tables required by current API routes and Edge Functions
-- Safe to run multiple times (IF NOT EXISTS guards)

create extension if not exists vector;

create table if not exists embeddings (
  id bigserial primary key,
  content_id text not null,
  content_type text not null,
  content_text text,
  embedding vector(1536),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists reddit_data (
  reddit_id text primary key,
  title text,
  content text,
  author text,
  score int,
  subreddit text,
  url text,
  created_at timestamptz not null default now()
);

create table if not exists twitter_data (
  tweet_id text primary key,
  title text,
  content text,
  author text,
  score int,
  url text,
  created_at timestamptz not null default now()
);

