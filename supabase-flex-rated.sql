-- ============================================================================
-- Browser Chess: rated / unrated queue, similar time controls, custom time.
--
-- Run this once in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
-- It is safe to run more than once. Run it after supabase-multi-queue.sql.
--
-- What it does:
--   1. matchmaking_queue gets a rated column (true = rated, false = unrated).
--      A waiting row only matches another row with the same rated value.
--   2. join_queue_multi(controls, rated, flexible) joins the queue for one or
--      more time controls (preset or custom), for a rated or unrated game.
--      With flexible = true it also looks for a waiting player in a similar
--      time control: same speed category, base time within 2 times, increment
--      within 5 seconds. For example 3+0 and 3+2 are similar; 10+0 and 15+10
--      are not. The game then uses the time control of the waiting player.
--      Rated searches use the rating window; unrated searches match any rating.
--   3. join_queue(base, increment, rated, flexible) stays for older pages.
--
-- The Play page keeps working before this script runs: the rated and similar
-- options then show a note, and the search uses rated games with the exact
-- picked time controls.
-- ============================================================================

-- 1. Rated or unrated for each queue row.
alter table public.matchmaking_queue
    add column if not exists rated boolean not null default true;

-- Old signatures (before the rated and similar options).
drop function if exists public.join_queue_multi(jsonb) cascade;
drop function if exists public.join_queue(integer, integer) cascade;

-- 2. Join the queue for one or more time controls (in seconds). p_controls is
-- a JSON array of { "base": seconds, "inc": seconds } objects.
-- p_rated: true for a rated game, false for an unrated game.
-- p_flexible: true also matches a waiting player in a similar time control of
-- the same category (base within 2 times, increment within 5 seconds).
-- Returns { matched: false, waiting } while waiting, or
-- { matched: true, game_id, category, base, inc, rated, flexible, color }
-- when a game starts. "base" and "inc" are the time control of the game, and
-- "flexible" is true when it differs from the picked one.
create or replace function public.join_queue_multi(
    p_controls jsonb,
    p_rated boolean default true,
    p_flexible boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    v_confirmed timestamptz;
    v_ctrl jsonb;
    v_base integer;
    v_inc integer;
    v_seen text[] := '{}';
    v_category text;
    v_rating integer;
    v_rated boolean := coalesce(p_rated, true);
    v_flexible boolean := coalesce(p_flexible, false);
    v_opp public.matchmaking_queue%rowtype;
    v_found boolean;
    v_game_base integer;
    v_game_inc integer;
    v_game_id uuid;
    v_white uuid;
    v_black uuid;
    v_count integer := 0;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select email_confirmed_at into v_confirmed from auth.users where id = v_uid;
    if v_confirmed is null then
        raise exception 'email not verified';
    end if;
    if p_controls is null or jsonb_typeof(p_controls) <> 'array'
       or jsonb_array_length(p_controls) < 1 or jsonb_array_length(p_controls) > 20 then
        raise exception 'bad time control';
    end if;

    perform public.ensure_profile(v_uid);

    -- Old rows: waiting players whose heartbeat stopped, and matched rows that
    -- have been sitting around for a while.
    delete from public.matchmaking_queue
     where (status = 'waiting' and last_seen_at < now() - interval '60 seconds')
        or (status = 'matched' and joined_at < now() - interval '10 minutes');

    -- Drop my own old rows.
    delete from public.matchmaking_queue where player_id = v_uid;

    -- The time controls are locked in a fixed order, so two players who join
    -- the same pools at the same time cannot deadlock.
    for v_ctrl in
        select c from jsonb_array_elements(p_controls) as c
         order by (c ->> 'base')::integer nulls last, (c ->> 'inc')::integer nulls last
    loop
        v_base := (v_ctrl ->> 'base')::integer;
        v_inc := (v_ctrl ->> 'inc')::integer;
        if v_base is null or v_inc is null
           or v_base not between 30 and 10800
           or v_inc not between 0 and 180 then
            continue;
        end if;
        if v_base || ':' || v_inc = any(v_seen) then
            continue;
        end if;
        v_seen := array_append(v_seen, v_base || ':' || v_inc);
        v_category := public.time_category(v_base, v_inc);

        -- One pairing at a time per pool (category + exact time control).
        perform pg_advisory_xact_lock(hashtext('mm:' || v_category || ':' || v_base || ':' || v_inc));

        select rating into v_rating
          from public.player_ratings
         where player_id = v_uid and category = v_category;

        v_found := false;
        v_game_base := v_base;
        v_game_inc := v_inc;

        -- Same time control and same rated setting.
        select q.* into v_opp
          from public.matchmaking_queue q
         where q.player_id <> v_uid
           and q.status = 'waiting'
           and q.rated = v_rated
           and q.category = v_category
           and q.base_seconds = v_base
           and q.increment_seconds = v_inc
           and (not v_rated or abs(q.rating - v_rating) <= least(
                   600,
                   100 + 25 * greatest(0, floor(extract(epoch from (now() - q.joined_at)) / 10)::integer)
               ))
         order by abs(q.rating - v_rating), q.joined_at
         limit 1
         for update of q skip locked;

        if found then
            v_found := true;
        elsif v_flexible then
            -- Similar time control: same category, base within 2 times, and
            -- increment within 5 seconds. The game uses the waiting player's
            -- time control, because that is the one they picked.
            select q.* into v_opp
              from public.matchmaking_queue q
             where q.player_id <> v_uid
               and q.status = 'waiting'
               and q.rated = v_rated
               and q.category = v_category
               and abs(q.increment_seconds - v_inc) <= 5
               and greatest(q.base_seconds, v_base) <= 2 * least(q.base_seconds, v_base)
               and (not v_rated or abs(q.rating - v_rating) <= least(
                       600,
                       100 + 25 * greatest(0, floor(extract(epoch from (now() - q.joined_at)) / 10)::integer)
                   ))
             order by abs(q.base_seconds - v_base) + 10 * abs(q.increment_seconds - v_inc),
                      abs(q.rating - v_rating),
                      q.joined_at
             limit 1
             for update of q skip locked;

            if found then
                v_found := true;
                v_game_base := v_opp.base_seconds;
                v_game_inc := v_opp.increment_seconds;
            end if;
        end if;

        if v_found then
            if random() < 0.5 then
                v_white := v_uid;
                v_black := v_opp.player_id;
            else
                v_white := v_opp.player_id;
                v_black := v_uid;
            end if;

            insert into public.games (
                white_id, black_id, category, base_seconds, increment_seconds,
                rated, white_time_ms, black_time_ms
            ) values (
                v_white, v_black, v_category, v_game_base, v_game_inc,
                v_rated, v_game_base::bigint * 1000, v_game_base::bigint * 1000
            )
            returning id into v_game_id;

            -- The opponent is matched now: remove their other waiting rows,
            -- then mark their row for this time control.
            delete from public.matchmaking_queue
             where player_id = v_opp.player_id
               and status = 'waiting'
               and not (base_seconds = v_game_base and increment_seconds = v_game_inc);
            update public.matchmaking_queue
               set status = 'matched', game_id = v_game_id, last_seen_at = now()
             where player_id = v_opp.player_id
               and base_seconds = v_game_base
               and increment_seconds = v_game_inc;

            -- I am matched too: remove my waiting rows and add my matched row.
            delete from public.matchmaking_queue
             where player_id = v_uid and status = 'waiting';
            insert into public.matchmaking_queue (
                player_id, category, base_seconds, increment_seconds, rating, status, game_id, rated
            ) values (
                v_uid, v_category, v_game_base, v_game_inc, v_rating, 'matched', v_game_id, v_rated
            );

            return jsonb_build_object(
                'matched', true,
                'game_id', v_game_id,
                'category', v_category,
                'base', v_game_base,
                'inc', v_game_inc,
                'rated', v_rated,
                'flexible', (v_game_base <> v_base or v_game_inc <> v_inc),
                'color', case when v_white = v_uid then 'w' else 'b' end
            );
        end if;

        insert into public.matchmaking_queue (
            player_id, category, base_seconds, increment_seconds, rating, rated
        ) values (
            v_uid, v_category, v_base, v_inc, v_rating, v_rated
        );
        v_count := v_count + 1;
    end loop;

    if v_count = 0 then
        raise exception 'bad time control';
    end if;
    return jsonb_build_object('matched', false, 'game_id', null, 'waiting', v_count);
end;
$$;

-- 3. Join the queue for one time control. Kept for older pages; it calls
-- join_queue_multi with one time control.
create or replace function public.join_queue(
    p_base_seconds integer,
    p_increment_seconds integer,
    p_rated boolean default true,
    p_flexible boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_res jsonb;
begin
    v_res := public.join_queue_multi(
        jsonb_build_array(jsonb_build_object('base', p_base_seconds, 'inc', p_increment_seconds)),
        p_rated,
        p_flexible
    );
    return jsonb_build_object(
        'matched', v_res -> 'matched',
        'game_id', v_res -> 'game_id',
        'category', v_res -> 'category',
        'base', v_res -> 'base',
        'inc', v_res -> 'inc',
        'rated', v_res -> 'rated',
        'flexible', v_res -> 'flexible',
        'color', v_res -> 'color'
    );
end;
$$;

-- Permits: only signed-in players may call the queue functions.
revoke all on function public.join_queue_multi(jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.join_queue_multi(jsonb, boolean, boolean) to authenticated;
revoke all on function public.join_queue(integer, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.join_queue(integer, integer, boolean, boolean) to authenticated;
