-- Supabase setup for Product Platform
-- Extensions, schema adjustments, indexes, triggers, and RPCs

-- 1) Extensions
create extension if not exists vector;
create extension if not exists pg_trgm;

-- 2) Ensure embeddings.embedding is vector(1536)
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_name='embeddings' and column_name='embedding' and udt_name <> 'vector'
  ) then
    alter table embeddings add column if not exists embedding_vec vector(1536);
    alter table embeddings drop column embedding;
    alter table embeddings rename column embedding_vec to embedding;
  end if;
end$$;

-- 3) Helpful defaults
alter table embeddings
  alter column content_type set default 'post',
  alter column created_at set default now(),
  alter column updated_at set default now();

-- 4) updated_at trigger
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end$$ language plpgsql;

drop trigger if exists trg_embeddings_updated_at on embeddings;
create trigger trg_embeddings_updated_at
before update on embeddings
for each row execute function set_updated_at();

-- 5) Vector and filter indexes
-- For low-memory environments: skip ivfflat initially, add it later when you have more data
-- IVFFlat works better with more vectors anyway (recommendation: 1000+ vectors per list)
do $$
begin
  -- Check if we have enough vectors to make ivfflat worthwhile
  if (select count(*) from embeddings where embedding is not null) > 1000 then
    begin
      -- Only create ivfflat if we have sufficient data and try with minimal lists
      create index if not exists idx_embeddings_embedding_ivfflat
        on embeddings using ivfflat (embedding vector_cosine_ops) with (lists = 4);
    exception when others then
      raise notice 'IVFFlat index creation failed (not enough memory): %', sqlerrm;
    end;
  else
    -- For small datasets or memory constraints, rely on brute-force search
    -- This actually performs well for small to medium datasets
    raise notice 'Skipping IVFFlat index - will use brute-force vector search (efficient for <10k vectors)';
  end if;
end$$;
create index if not exists idx_embeddings_content_id on embeddings (content_id);
create index if not exists idx_embeddings_content_type on embeddings (content_type);
create index if not exists idx_embeddings_created_at on embeddings (created_at);
-- Ensure upsert works on (content_id, content_type)
do $$ begin
  perform 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_embeddings_content';
  if not found then
    execute 'create unique index uq_embeddings_content on embeddings (content_id, content_type)';
  end if;
end $$;
-- Avoid full JSONB GIN (can exceed maintenance_work_mem on creation).
-- Add targeted expression indexes for fields you query in views/filters.
create index if not exists idx_embeddings_metadata_cluster on embeddings ((metadata->>'cluster_id'));
create index if not exists idx_embeddings_metadata_sentiment on embeddings ((metadata->>'sentiment'));
create index if not exists idx_embeddings_metadata_status on embeddings ((metadata->>'status'));

create index if not exists idx_reddit_reddit_id on reddit_data(reddit_id);
create index if not exists idx_reddit_subreddit on reddit_data(subreddit);
create index if not exists idx_reddit_created_at on reddit_data(created_at);

create index if not exists idx_twitter_tweet_id on twitter_data(tweet_id);
create index if not exists idx_twitter_created_at on twitter_data(created_at);

-- 6) Upsert helpers
create or replace function fn_upsert_reddit(
  p_reddit_id text,
  p_title text,
  p_content text,
  p_author text,
  p_score int,
  p_subreddit text,
  p_url text
) returns reddit_data as $$
declare r reddit_data;
begin
  insert into reddit_data(reddit_id, title, content, author, score, subreddit, url)
  values (p_reddit_id, p_title, p_content, p_author, coalesce(p_score,0), p_subreddit, p_url)
  on conflict (reddit_id) do update set
    title = excluded.title,
    content = excluded.content,
    author = excluded.author,
    score = excluded.score,
    subreddit = excluded.subreddit,
    url = excluded.url
  returning * into r;
  return r;
end$$ language plpgsql;

create or replace function fn_upsert_tweet(
  p_tweet_id text,
  p_title text,
  p_content text,
  p_author text,
  p_score int,
  p_url text
) returns twitter_data as $$
declare t twitter_data;
begin
  insert into twitter_data(tweet_id, title, content, author, score, url)
  values (p_tweet_id, p_title, p_content, p_author, coalesce(p_score,0), p_url)
  on conflict (tweet_id) do update set
    title = excluded.title,
    content = excluded.content,
    author = excluded.author,
    score = excluded.score,
    url = excluded.url
  returning * into t;
  return t;
end$$ language plpgsql;

-- 7) Queue an embedding (status in metadata)
create or replace function fn_queue_embedding(
  p_content_id text,
  p_content_type text,
  p_content_text text,
  p_metadata jsonb default '{}'::jsonb
) returns embeddings as $$
declare e embeddings;
begin
  insert into embeddings(content_id, content_type, content_text, embedding, metadata)
  values (p_content_id, p_content_type, p_content_text, null, coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('status','pending'))
  returning * into e;
  return e;
end$$ language plpgsql;

-- 8) Vector search RPC
create or replace function fn_search_feedback(
  p_query vector(1536),
  p_limit int default 50,
  p_content_type text default null,
  p_subreddit text default null
)
returns table (
  content_type text,
  content_id text,
  content_text text,
  distance float4,
  similarity float4,
  metadata jsonb
) as $$
begin
  return query
  with cte as (
    select e.*, (e.embedding <=> p_query) as dist
    from embeddings e
    where e.embedding is not null
      and (p_content_type is null or e.content_type = p_content_type)
      and (
        p_subreddit is null
        or (e.content_type = 'reddit' and exists (
            select 1 from reddit_data r
            where r.reddit_id = e.content_id and r.subreddit = p_subreddit
        ))
      )
    order by e.embedding <=> p_query
    limit p_limit
  )
  select cte.content_type, cte.content_id, cte.content_text,
         cte.dist::float4 as distance,
         (1 - cte.dist)::float4 as similarity,
         cte.metadata
  from cte;
end$$ language plpgsql stable;

-- 9) Pulse view
create or replace view vw_pulse_daily as
select
  date_trunc('day', coalesce(r.created_at, t.created_at, e.created_at))::date as day,
  e.content_type,
  coalesce(r.subreddit, 'n/a') as subreddit,
  count(*) as items,
  avg(nullif((e.metadata->>'sentiment')::numeric, null)) as avg_sentiment
from embeddings e
left join reddit_data r on (e.content_type='reddit' and e.content_id=r.reddit_id)
left join twitter_data t on (e.content_type='twitter' and e.content_id=t.tweet_id)
group by 1,2,3
order by 1 desc;

-- 10) Opportunity rank view
create or replace view vw_opportunities as
with base as (
  select
    (e.metadata->>'cluster_id') as cluster_id,
    e.content_type,
    count(*) as freq,
    avg(nullif((e.metadata->>'sentiment')::numeric, null)) as avg_sent,
    max(coalesce(r.created_at, t.created_at, e.created_at)) as last_seen
  from embeddings e
  left join reddit_data r on (e.content_type='reddit' and e.content_id=r.reddit_id)
  left join twitter_data t on (e.content_type='twitter' and e.content_id=t.tweet_id)
  where (e.metadata->>'cluster_id') is not null
  group by 1,2
),
norm as (
  select *,
         (freq - avg(freq) over ()) / nullif(stddev_pop(freq) over (),0) as freq_z,
         greatest(0, -coalesce(avg_sent,0)) as negativity,
         exp(-extract(epoch from (now() - last_seen)) / 604800.0) as recency
  from base
)
select
  cluster_id,
  content_type,
  freq,
  avg_sent,
  last_seen,
  round((coalesce(freq_z,0)*0.5 + negativity*0.4 + recency*0.1)::numeric, 4) as score
from norm
order by score desc, freq desc, last_seen desc;
