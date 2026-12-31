-- Browser Chess: queue for more than one time control at a time.
--
-- Run this once in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
-- It is safe to run more than once.
--
-- What it does:
--   1. matchmaking_queue gets one row per player and time control (it was one
--      row per player before).
--   2. New function join_queue_multi(controls) joins the queue for a list of
--      time controls and makes a game as soon as any of them finds an opponent.
--   3. join_queue(base, increment) stays for older pages and calls
--      join_queue_multi with one time control.
--   4. queue_heartbeat() reads the state of all the own queue rows.
--
-- The Play page keeps working before this script runs: it then queues one
-- time control at a time.

-- 1. One queue row per player and time control.
do $$
begin
    if exists (
        select 1 from pg_constraint
         where conrelid = 'public.matchmaking_queue'::regclass
           and conname = 'matchmaking_queue_pkey'
    ) then
        alter table public.matchmaking_queue drop constraint matchmaking_queue_pkey;
    end if;
    if not exists (
        select 1 from pg_constraint
         where conrelid = 'public.matchmaking_queue'::regclass
           and conname = 'matchmaking_queue_player_tc_key'
    ) then
        alter table public.matchmaking_queue
            add constraint matchmaking_queue_player_tc_key
            unique (player_id, base_seconds, increment_seconds);
    end if;
end;
$$;

-- 2. Join the queue for one or more time controls (in seconds). p_controls is
-- a JSON array of { "base": seconds, "inc": seconds } objects. For each time
-- control the function looks for the closest waiting opponent with the same
-- category and the same base + increment, then makes a game right away. The
-- rating window is 100 points plus 25 points for each 10 seconds the waiting
-- opponent has waited, up to 600 points.
-- Returns { matched: false, waiting } while waiting, or
-- { matched: true, game_id, category, color } when a game starts.
create or replace function public.join_queue_multi(p_controls jsonb)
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
    v_opp public.matchmaking_queue%rowtype;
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

        select q.* into v_opp
          from public.matchmaking_queue q
         where q.player_id <> v_uid
           and q.status = 'waiting'
           and q.category = v_category
           and q.base_seconds = v_base
           and q.increment_seconds = v_inc
           and abs(q.rating - v_rating) <= least(
                   600,
                   100 + 25 * greatest(0, floor(extract(epoch from (now() - q.joined_at)) / 10)::integer)
               )
         order by abs(q.rating - v_rating), q.joined_at
         limit 1
         for update of q skip locked;

        if found then
            if random() < 0.5 then
                v_white := v_uid;
                v_black := v_opp.player_id;
            else
                v_white := v_opp.player_id;
                v_black := v_uid;
            end if;

            insert into public.games (
                white_id, black_id, category, base_seconds, increment_seconds,
                white_time_ms, black_time_ms
            ) values (
                v_white, v_black, v_category, v_base, v_inc,
                v_base::bigint * 1000, v_base::bigint * 1000
            )
            returning id into v_game_id;

            -- The opponent is matched now: remove their other waiting rows,
            -- then mark their row for this time control.
            delete from public.matchmaking_queue
             where player_id = v_opp.player_id
               and status = 'waiting'
               and not (base_seconds = v_base and increment_seconds = v_inc);
            update public.matchmaking_queue
               set status = 'matched', game_id = v_game_id, last_seen_at = now()
             where player_id = v_opp.player_id
               and base_seconds = v_base
               and increment_seconds = v_inc;

            -- I am matched too: remove my waiting rows and add my matched row.
            delete from public.matchmaking_queue
             where player_id = v_uid and status = 'waiting';
            insert into public.matchmaking_queue (
                player_id, category, base_seconds, increment_seconds, rating, status, game_id
            ) values (
                v_uid, v_category, v_base, v_inc, v_rating, 'matched', v_game_id
            );

            return jsonb_build_object(
                'matched', true,
                'game_id', v_game_id,
                'category', v_category,
                'color', case when v_white = v_uid then 'w' else 'b' end
            );
        end if;

        insert into public.matchmaking_queue (
            player_id, category, base_seconds, increment_seconds, rating
        ) values (
            v_uid, v_category, v_base, v_inc, v_rating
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
create or replace function public.join_queue(p_base_seconds integer, p_increment_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_res jsonb;
begin
    v_res := public.join_queue_multi(
        jsonb_build_array(jsonb_build_object('base', p_base_seconds, 'inc', p_increment_seconds))
    );
    return jsonb_build_object(
        'matched', v_res -> 'matched',
        'game_id', v_res -> 'game_id',
        'category', v_res -> 'category',
        'color', v_res -> 'color'
    );
end;
$$;

-- 4. Keep the queue rows fresh while searching (call it about every 20
-- seconds) and read the queue state:
-- { status: 'none' | 'waiting' | 'matched', game_id }.
create or replace function public.queue_heartbeat()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    q public.matchmaking_queue%rowtype;
    v_waiting integer;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into q
      from public.matchmaking_queue
     where player_id = v_uid and status = 'matched'
     order by joined_at desc
     limit 1;
    if found then
        update public.matchmaking_queue
           set last_seen_at = now()
         where player_id = v_uid and status = 'waiting';
        return jsonb_build_object('status', 'matched', 'game_id', q.game_id, 'category', q.category);
    end if;
    update public.matchmaking_queue
       set last_seen_at = now()
     where player_id = v_uid and status = 'waiting';
    select count(*) into v_waiting
      from public.matchmaking_queue
     where player_id = v_uid and status = 'waiting';
    if v_waiting > 0 then
        return jsonb_build_object('status', 'waiting', 'game_id', null);
    end if;
    return jsonb_build_object('status', 'none', 'game_id', null);
end;
$$;

-- Permits: only signed-in players may call the new function.
revoke all on function public.join_queue_multi(jsonb) from public, anon, authenticated;
grant execute on function public.join_queue_multi(jsonb) to authenticated;
revoke all on function public.join_queue(integer, integer) from public, anon, authenticated;
grant execute on function public.join_queue(integer, integer) to authenticated;
revoke all on function public.queue_heartbeat() from public, anon, authenticated;
grant execute on function public.queue_heartbeat() to authenticated;
