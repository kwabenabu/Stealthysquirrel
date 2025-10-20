-- Search history and supporting extensions
create extension if not exists pgcrypto; -- gen_random_uuid()

create table if not exists search_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  query text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_search_history_user on search_history(user_id);
create index if not exists idx_search_history_created_at on search_history(created_at);

