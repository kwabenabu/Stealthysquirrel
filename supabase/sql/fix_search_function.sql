-- Fix for search function data type mismatch
-- The vector distance operator returns double precision but function expects float4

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
