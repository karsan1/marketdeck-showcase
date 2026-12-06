-- MarketDeck Showcase — Example 03: Distributed Quote Cache, Token-Fenced Leases & Rolling Budgets
--
-- Origin: Sanitized excerpt from `supabase/provider-migrations/20261024153039_finnhub_rate_limiting.sql`.
--
-- Demonstrates:
-- - Zero-Redis distributed rate limiting and caching across serverless instances using PostgreSQL.
-- - Token-fenced 15-second fetch leases (`market_claim_quote` / `market_finish_quote`) so stalled
--   or late workers can never overwrite fresh quotes.
-- - Atomic rolling 60-second provider budgets (40 quotes / 10 details out of 50/min) + 30/sec burst
--   ceiling + shared provider 429 cooldowns using authoritative `clock_timestamp()`.
-- - Hashed trusted-IP ingress throttling (120 req/min) with bounded idle cleanup.
-- - Defense-in-depth: `private` schema, RLS enabled with zero public policies, `REVOKE ALL` from
--   `public`/`anon`/`authenticated`, and `SECURITY INVOKER SET search_path = ''`.
--
-- Omitted Dependencies:
-- - Migration manifest tracking and operator preflight verification scripts.

create schema if not exists private;
grant usage on schema private to service_role;

create table private.market_provider_budget (
  scope text primary key,
  quote_starts bigint[] not null default '{}',
  detail_starts bigint[] not null default '{}',
  blocked_until bigint not null default 0
);

create table private.market_quote_cache (
  scope text not null references private.market_provider_budget(scope),
  symbol text not null check (symbol ~ '^[A-Z][A-Z0-9.-]{0,9}$'),
  quote jsonb,
  fresh_until bigint not null default 0,
  retain_until bigint not null default 0,
  lease_token uuid,
  lease_until bigint not null default 0,
  primary key (scope, symbol)
);
create index market_quote_retention on private.market_quote_cache (scope, retain_until);

create table private.market_request_limit (
  scope text not null,
  client_hash text not null,
  starts bigint[] not null default '{}',
  touched_at bigint not null,
  primary key (scope, client_hash)
);
create index market_request_expiry on private.market_request_limit (touched_at);

alter table private.market_provider_budget enable row level security;
alter table private.market_quote_cache enable row level security;
alter table private.market_request_limit enable row level security;

revoke all on private.market_provider_budget, private.market_quote_cache, private.market_request_limit
  from public, anon, authenticated;
grant select, insert, update, delete on private.market_provider_budget, private.market_quote_cache, private.market_request_limit
  to service_role;

-- Returns seconds until admission; 0 means a provider permit was atomically consumed.
create function private.market_reserve(
  p_scope text,
  p_kind text,
  p_limit integer,
  p_symbol text default null,
  p_token uuid default null
) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  b private.market_provider_budget;
  n bigint;
  q bigint[];
  d bigint[];
  all_starts bigint[];
  relevant bigint[];
  retry integer;
  cap integer;
begin
  insert into private.market_provider_budget(scope) values (p_scope) on conflict do nothing;
  select * into b from private.market_provider_budget where scope = p_scope for update;

  n := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  q := array(select t from unnest(b.quote_starts) t where t > n - 60000);
  d := array(select t from unnest(b.detail_starts) t where t > n - 60000);
  all_starts := q || d;
  relevant := case when p_kind = 'quote' then q else d end;
  cap := case when p_kind = 'quote' then least(40, greatest(0, p_limit - 10)) else least(10, p_limit) end;

  retry := greatest(0, ceil((b.blocked_until - n) / 1000.0)::integer);
  if p_limit <= 0 or p_limit > 60 or cap <= 0 then return greatest(60, retry); end if;

  if cardinality(all_starts) >= p_limit then
    retry := greatest(retry, ceil(((select min(t) from unnest(all_starts) t) + 60000 - n) / 1000.0)::integer);
  end if;
  if cardinality(relevant) >= cap then
    retry := greatest(retry, ceil(((select min(t) from unnest(relevant) t) + 60000 - n) / 1000.0)::integer);
  end if;
  if (select count(*) from unnest(all_starts) t where t > n - 1000) >= 30 then
    retry := greatest(retry, 1);
  end if;
  if retry > 0 then return retry; end if;

  if p_symbol is not null then
    -- Revalidate and renew lease after any lock wait, immediately before HTTP dispatch.
    update private.market_quote_cache
       set lease_until = n + 15000
     where scope = p_scope and symbol = p_symbol and lease_token = p_token and lease_until > n;
    if not found then return 15; end if;
  end if;

  update private.market_provider_budget
     set quote_starts  = case when p_kind = 'quote' then q || n else q end,
         detail_starts = case when p_kind = 'quote' then d else d || n end
   where scope = p_scope;
  return 0;
end $$;

-- Per-client hashed-IP ingress limit (120 req/min) with bounded idle eviction.
create function private.market_ingress(p_scope text, p_hash text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  n bigint;
  s bigint[];
begin
  n := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  delete from private.market_request_limit
   where (scope, client_hash) in (
     select scope, client_hash
       from private.market_request_limit
      where touched_at < n - 600000
      order by touched_at
      limit 128
   );

  insert into private.market_request_limit(scope, client_hash, touched_at)
  values (p_scope, p_hash, n) on conflict do nothing;

  select starts into s
    from private.market_request_limit
   where scope = p_scope and client_hash = p_hash
     for update;

  n := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  s := array(select t from unnest(s) t where t > n - 60000);
  if cardinality(s) >= 120 then
    return greatest(1, ceil((s[1] + 60000 - n) / 1000.0)::integer);
  end if;

  update private.market_request_limit
     set starts = s || n, touched_at = n
   where scope = p_scope and client_hash = p_hash;
  return 0;
end $$;

-- Claims a 15-second fetch lease if stale, enforcing a strict 2,000-symbol per-scope cap.
create function private.market_claim_quote(p_scope text, p_symbol text, p_token uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  c private.market_quote_cache;
  n bigint;
begin
  insert into private.market_provider_budget(scope) values (p_scope) on conflict do nothing;
  perform 1 from private.market_provider_budget where scope = p_scope for update;

  n := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  delete from private.market_quote_cache
   where scope = p_scope and symbol in (
     select symbol from private.market_quote_cache
      where scope = p_scope and retain_until < n and lease_until <= n
      order by retain_until limit 64
   );

  if not exists (select 1 from private.market_quote_cache where scope = p_scope and symbol = p_symbol) then
    if (select count(*) from private.market_quote_cache where scope = p_scope) >= 2000 then
      delete from private.market_quote_cache
       where scope = p_scope and symbol = (
         select symbol from private.market_quote_cache
          where scope = p_scope and lease_until <= n
          order by retain_until limit 1
       );
    end if;
    if (select count(*) from private.market_quote_cache where scope = p_scope) >= 2000 then
      return jsonb_build_object('busy', true);
    end if;
    insert into private.market_quote_cache(scope, symbol, retain_until)
    values (p_scope, p_symbol, n + 86400000);
  end if;

  select * into c from private.market_quote_cache where scope = p_scope and symbol = p_symbol for update;
  if c.fresh_until <= n and c.lease_until <= n then
    update private.market_quote_cache
       set lease_token = p_token, lease_until = n + 15000
     where scope = p_scope and symbol = p_symbol;
    c.lease_token := p_token;
    c.lease_until := n + 15000;
  end if;

  return jsonb_build_object(
    'quote', case when c.retain_until > n then c.quote else null end,
    'freshUntil', c.fresh_until,
    'fresh', c.fresh_until > n,
    'owned', coalesce(c.lease_token = p_token, false),
    'leaseUntil', c.lease_until
  );
end $$;

-- Completion is fenced by both UUID token and lease expiry; late owners cannot overwrite.
create function private.market_finish_quote(p_scope text, p_symbol text, p_token uuid, p_quote jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  n bigint;
  changed integer;
begin
  n := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  update private.market_quote_cache
     set quote = p_quote,
         fresh_until = n + 60000,
         retain_until = n + 86400000,
         lease_token = null,
         lease_until = 0
   where scope = p_scope and symbol = p_symbol and lease_token = p_token and lease_until > n;
  get diagnostics changed = row_count;
  return changed = 1;
end $$;

revoke all on function
  private.market_reserve(text, text, integer, text, uuid),
  private.market_ingress(text, text),
  private.market_claim_quote(text, text, uuid),
  private.market_finish_quote(text, text, uuid, jsonb)
from public, anon, authenticated;

grant execute on function
  private.market_reserve(text, text, integer, text, uuid),
  private.market_ingress(text, text),
  private.market_claim_quote(text, text, uuid),
  private.market_finish_quote(text, text, uuid, jsonb)
to service_role;
