-- Takes one request from today's quota in a single round trip (src/llm/usage.js).
-- The lock makes requests that arrive together take turns. Each statement in a
-- function reads afresh, so the count includes whatever was committed while this
-- one waited, which a single statement with a lock inside it would miss.
-- A null limit means there is none.
create function reserve_llm_request(
  p_lock_class int, p_provider text, p_model text, p_day date,
  p_visitor_prefix text, p_daily_limit int, p_visitor_limit int
) returns text language plpgsql volatile as $$
declare
  v_total int;
  v_visitors int;
begin
  perform pg_advisory_xact_lock(p_lock_class, hashtext(p_provider));
  select coalesce(sum(requests), 0), coalesce(sum(requests) filter (where starts_with(model, p_visitor_prefix)), 0)
    into v_total, v_visitors
    from llm_usage where provider = p_provider and day = p_day;
  if v_total >= p_daily_limit then return 'limit_reached'; end if;
  if v_visitors >= p_visitor_limit then return 'visitor_share_used'; end if;
  insert into llm_usage (provider, model, day, requests, failures) values (p_provider, p_model, p_day, 1, 0)
    on conflict (provider, model, day) do update set requests = llm_usage.requests + 1;
  return 'ok';
end
$$;
