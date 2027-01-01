-- ============================================================================
-- Online chess backend for browser-chess (Supabase / PostgreSQL)
--
-- Run this whole file once in the Supabase Dashboard:
--   SQL Editor -> New query -> paste this file -> Run.
--
-- What is in here:
--   1. Tables: profiles, player_ratings, games, moves, matchmaking_queue
--   2. Speed categories and time controls (Bullet, Blitz, Rapid, Classical)
--   3. Elo rating function and game finish function
--   4. Matchmaking functions (join_queue_multi, join_queue, queue_heartbeat, leave_queue),
--      with rated / unrated games and similar time control matching
--   5. Game functions (submit_move, resign_game, abort_game, claim_timeout,
--      declare_result, offer_draw, respond_draw)
--   6. Leaderboard and stats views
--   7. Row Level Security (RLS) rules and grants
--   8. Realtime publication for games, moves and the matchmaking queue
--
-- WARNING: running this file again drops the five tables in section 1 and
-- creates them empty. Online games, queue entries and online ratings are lost.
-- Profiles are rebuilt from auth.users (with usernames from the account data),
-- and every rating starts again at 1200.
--
-- Not in here: move legality. The browser checks the moves with the existing
-- chess rules. The server checks who may move, the move number, the clocks and
-- the result rules, but it does not check that a move is legal chess.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Remove old objects, so this script can be run again
-- ----------------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;

drop view if exists public.leaderboards;
drop view if exists public.player_stats;

drop table if exists public.moves cascade;
drop table if exists public.matchmaking_queue cascade;
drop table if exists public.games cascade;
drop table if exists public.player_ratings cascade;
drop table if exists public.profiles cascade;

drop function if exists public.join_queue_multi(jsonb, boolean, boolean) cascade;
drop function if exists public.join_queue_multi(jsonb) cascade;
drop function if exists public.join_queue(integer, integer, boolean, boolean) cascade;
drop function if exists public.join_queue(integer, integer) cascade;
drop function if exists public.queue_heartbeat() cascade;
drop function if exists public.leave_queue() cascade;
drop function if exists public.submit_move(uuid, text, text, text) cascade;
drop function if exists public.resign_game(uuid) cascade;
drop function if exists public.abort_game(uuid) cascade;
drop function if exists public.claim_timeout(uuid) cascade;
drop function if exists public.declare_result(uuid, text, text) cascade;
drop function if exists public.offer_draw(uuid) cascade;
drop function if exists public.respond_draw(uuid, boolean) cascade;
drop function if exists public.finish_game(uuid, text, text) cascade;
drop function if exists public.handle_new_user() cascade;
drop function if exists public.ensure_profile(uuid) cascade;
drop function if exists public.elo_new_rating(integer, integer, numeric, integer) cascade;
drop function if exists public.time_category(integer, integer) cascade;
drop function if exists public.set_updated_at() cascade;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

-- One row per account. The row is created by a trigger when an account is made
-- (email signup or Google sign-in). Only the username can be changed by the
-- player; ratings and stats live in player_ratings and change only through the
-- server functions below.
create table public.profiles (
    id          uuid primary key references auth.users (id) on delete cascade,
    username    text not null,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    constraint profiles_username_format check (username ~ '^[A-Za-z0-9_]{3,20}$')
);

-- Usernames are unique without caring about upper and lower case.
create unique index profiles_username_lower_key on public.profiles (lower(username));

-- Four ratings for each player: one for each speed category.
create table public.player_ratings (
    player_id   uuid not null references public.profiles (id) on delete cascade,
    category    text not null check (category in ('bullet', 'blitz', 'rapid', 'classical')),
    rating      integer not null default 1200 check (rating between 100 and 4000),
    games       integer not null default 0 check (games >= 0),
    wins        integer not null default 0 check (wins >= 0),
    losses      integer not null default 0 check (losses >= 0),
    draws       integer not null default 0 check (draws >= 0),
    updated_at  timestamptz not null default now(),
    primary key (player_id, category),
    constraint player_ratings_totals check (wins + losses + draws = games)
);

-- One row per online game. white_id and black_id are the players. The clocks
-- are the time left in milliseconds at the moment the side to move started
-- its turn (games.turn_started_at). The server updates all of this in
-- submit_move and finish_game; players cannot change these columns directly.
create table public.games (
    id                  uuid primary key default gen_random_uuid(),
    white_id            uuid not null references public.profiles (id) on delete cascade,
    black_id            uuid not null references public.profiles (id) on delete cascade,
    category            text not null check (category in ('bullet', 'blitz', 'rapid', 'classical')),
    base_seconds        integer not null check (base_seconds between 30 and 10800),
    increment_seconds   integer not null check (increment_seconds between 0 and 180),
    rated               boolean not null default true,
    status              text not null default 'active' check (status in ('active', 'finished', 'aborted')),
    result              text check (result in ('white', 'black', 'draw')),
    reason              text check (reason in (
                            'checkmate', 'resign', 'timeout', 'stalemate',
                            'insufficient_material', 'fifty_moves',
                            'threefold_repetition', 'agreement', 'abandonment', 'abort'
                        )),
    turn                char(1) not null default 'w' check (turn in ('w', 'b')),
    turn_started_at     timestamptz not null default now(),
    white_time_ms       bigint not null check (white_time_ms >= 0),
    black_time_ms       bigint not null check (black_time_ms >= 0),
    white_rating_before integer,
    black_rating_before integer,
    white_rating_after  integer,
    black_rating_after  integer,
    draw_offered_by     uuid references public.profiles (id) on delete set null,
    draw_offered_at     timestamptz,
    pgn                 text,
    analysis            jsonb,
    started_at          timestamptz not null default now(),
    last_move_at        timestamptz,
    finished_at         timestamptz,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    constraint games_players_differ check (white_id <> black_id),
    constraint games_status_consistency check (
        (status = 'active'   and result is null     and finished_at is null)
        or (status = 'aborted'  and result is null     and finished_at is not null)
        or (status = 'finished' and result is not null and finished_at is not null)
    )
);

create index games_white_id_idx on public.games (white_id);
create index games_black_id_idx on public.games (black_id);
create index games_active_idx on public.games (created_at desc) where status = 'active';
create index games_created_at_idx on public.games (created_at desc);

-- One row per move. ply 1 is White's first move, ply 2 is Black's first move,
-- and so on. Moves are only inserted by submit_move.
create table public.moves (
    id          bigint generated always as identity primary key,
    game_id     uuid not null references public.games (id) on delete cascade,
    ply         integer not null check (ply between 1 and 1000),
    color       char(1) not null check (color in ('w', 'b')),
    uci         text not null check (uci ~ '^[a-h][1-8][a-h][1-8][qrbn]?$'),
    san         text not null check (length(san) between 1 and 16),
    fen_after   text not null,
    created_at  timestamptz not null default now(),
    constraint moves_game_ply_key unique (game_id, ply),
    constraint moves_color_matches_ply check (
        (color = 'w' and ply % 2 = 1) or (color = 'b' and ply % 2 = 0)
    )
);

create index moves_game_id_idx on public.moves (game_id, ply);

-- Players who are waiting for an opponent. One row per player and time
-- control. join_queue_multi puts the rows in with status 'waiting'. When an
-- opponent is found, the rows of that time control get status 'matched' and
-- the new game id. Clients listen to their own rows (or call
-- queue_heartbeat) to learn the game id.
create table public.matchmaking_queue (
    player_id           uuid not null references public.profiles (id) on delete cascade,
    category            text not null check (category in ('bullet', 'blitz', 'rapid', 'classical')),
    base_seconds        integer not null check (base_seconds between 30 and 10800),
    increment_seconds   integer not null check (increment_seconds between 0 and 180),
    rating              integer not null,
    status              text not null default 'waiting' check (status in ('waiting', 'matched')),
    rated               boolean not null default true,
    game_id             uuid references public.games (id) on delete cascade,
    joined_at           timestamptz not null default now(),
    last_seen_at        timestamptz not null default now(),
    constraint matchmaking_status_consistency check (
        (status = 'waiting' and game_id is null)
        or (status = 'matched' and game_id is not null)
    ),
    primary key (player_id, base_seconds, increment_seconds)
);

create index matchmaking_queue_pool_idx
    on public.matchmaking_queue (category, base_seconds, increment_seconds, status, joined_at);

-- Realtime sends delete events for this table (leave queue, clean-up). That
-- needs a replica identity; FULL sends the old row with the event.
alter table public.matchmaking_queue replica identity full;

-- ----------------------------------------------------------------------------
-- 2. Helper functions: updated_at, speed category, Elo
-- ----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

create trigger profiles_set_updated_at
    before update on public.profiles
    for each row execute function public.set_updated_at();

create trigger player_ratings_set_updated_at
    before update on public.player_ratings
    for each row execute function public.set_updated_at();

create trigger games_set_updated_at
    before update on public.games
    for each row execute function public.set_updated_at();

-- Speed category of a time control, for preset and custom times alike.
-- Estimated game length in seconds = base seconds + 40 moves * increment seconds.
--   bullet    : under 3 minutes   (estimated length < 180 s)
--   blitz     : 3 to under 10 min (180 s <= estimated length < 600 s)
--   rapid     : 10 to under 30 min (600 s <= estimated length < 1800 s)
--   classical : 30 minutes or more (estimated length >= 1800 s)
-- Examples: 1+0 = 60 Bullet; 2+1 = 160 Bullet; 3+0 = 180 Blitz; 3+2 = 260 Blitz;
-- 5+3 = 420 Blitz; 10+0 = 600 Rapid; 15+10 = 1300 Rapid; 30+0 = 1800 Classical.
create or replace function public.time_category(p_base_seconds integer, p_increment_seconds integer)
returns text
language sql
immutable
as $$
    select case
        when estimated < 180 then 'bullet'
        when estimated < 600 then 'blitz'
        when estimated < 1800 then 'rapid'
        else 'classical'
    end
    from (
        select greatest(coalesce(p_base_seconds, 0), 0)
             + 40 * greatest(coalesce(p_increment_seconds, 0), 0) as estimated
    ) t;
$$;

-- New Elo rating after one rated game.
-- p_score: 1 = win, 0.5 = draw, 0 = loss.
-- K factor: 40 for the first 20 games in a category, 16 when the rating is
-- 2100 or higher, 24 otherwise. Ratings stay between 100 and 4000.
create or replace function public.elo_new_rating(
    p_rating integer,
    p_opponent_rating integer,
    p_score numeric,
    p_games_played integer
)
returns integer
language plpgsql
immutable
as $$
declare
    k integer;
    expected numeric;
begin
    k := case
        when coalesce(p_games_played, 0) < 20 then 40
        when p_rating >= 2100 then 16
        else 24
    end;
    expected := 1.0 / (1.0 + power(10.0, (p_opponent_rating - p_rating) / 400.0));
    return greatest(100, least(4000, round(p_rating + k * (p_score - expected))::integer));
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Profiles: created with the account, for email signup and Google sign-in
-- ----------------------------------------------------------------------------

-- Make sure an account has a profile and four rating rows (1200 each).
-- The username comes from the signup data (options.data.username for email
-- signup, or the Google name / email name).
-- Email signup: the account is NOT made when the requested username is
-- already used (any upper or lower case), so the player picks another one.
-- Google sign-in and usernames that are not usable get a free name instead:
-- "name_1", "name_2", ... The unique index profiles_username_lower_key stops
-- two accounts from ever having the same username.
create or replace function public.ensure_profile(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_email text;
    v_meta jsonb;
    v_raw text;
    v_base text;
    v_candidate text;
    v_n integer := 0;
    v_requested boolean := false;
begin
    select email, raw_user_meta_data into v_email, v_meta
      from auth.users where id = p_user_id;
    if not found then
        return;
    end if;

    if not exists (select 1 from public.profiles where id = p_user_id) then
        v_raw := coalesce(
            v_meta ->> 'username',
            v_meta ->> 'preferred_username',
            v_meta ->> 'name',
            split_part(coalesce(v_email, ''), '@', 1)
        );
        -- Email signup with a valid username chosen by the player.
        v_requested := coalesce(v_meta ->> 'username', '') ~ '^[A-Za-z0-9_]{3,20}$';
        v_base := regexp_replace(coalesce(v_raw, ''), '[^A-Za-z0-9_]', '', 'g');
        if length(v_base) < 3 then
            v_base := 'player_' || substr(replace(p_user_id::text, '-', ''), 1, 8);
        end if;
        v_base := substr(v_base, 1, 20);
        v_candidate := v_base;

        loop
            begin
                insert into public.profiles (id, username) values (p_user_id, v_candidate);
                exit;
            exception when unique_violation then
                if exists (select 1 from public.profiles where id = p_user_id) then
                    exit;
                end if;
                if v_requested then
                    -- The player asked for this username and it is in use.
                    raise exception 'username taken' using errcode = 'unique_violation';
                end if;
                v_n := v_n + 1;
                v_candidate := substr(v_base, 1, greatest(3, 20 - length(v_n::text) - 1))
                             || '_' || v_n;
            end;
        end loop;
    end if;

    insert into public.player_ratings (player_id, category)
    values
        (p_user_id, 'bullet'),
        (p_user_id, 'blitz'),
        (p_user_id, 'rapid'),
        (p_user_id, 'classical')
    on conflict (player_id, category) do nothing;
end;
$$;

-- Trigger: run ensure_profile for every new account. This works for email
-- signup (before the email code is verified) and for Google sign-in.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    perform public.ensure_profile(new.id);
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- Give profiles to accounts that already exist (for example after a rerun).
select public.ensure_profile(id) from auth.users;

-- ----------------------------------------------------------------------------
-- 4. Game finish: result, Elo rating change, stats. Server only.
-- ----------------------------------------------------------------------------

-- Finish an active game once. Updates the four rating rows for the category
-- (rating, games, wins, losses, draws) when the game is rated, and stores the
-- result, the reason, the finish time and the before/after ratings.
-- Only the functions in this file call it; clients cannot call it directly.
create or replace function public.finish_game(p_game_id uuid, p_result text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    g public.games%rowtype;
    v_wr integer;
    v_wg integer;
    v_br integer;
    v_bg integer;
    v_score_w numeric;
    v_new_w integer;
    v_new_b integer;
begin
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if g.status <> 'active' then
        return;  -- already finished: no second rating change
    end if;
    if p_result is null or p_result not in ('white', 'black', 'draw') then
        raise exception 'bad result';
    end if;

    if g.rated then
        perform public.ensure_profile(g.white_id);
        perform public.ensure_profile(g.black_id);
        select rating, games into v_wr, v_wg
          from public.player_ratings
         where player_id = g.white_id and category = g.category;
        select rating, games into v_br, v_bg
          from public.player_ratings
         where player_id = g.black_id and category = g.category;

        v_score_w := case p_result when 'white' then 1.0 when 'black' then 0.0 else 0.5 end;
        v_new_w := public.elo_new_rating(v_wr, v_br, v_score_w, v_wg);
        v_new_b := public.elo_new_rating(v_br, v_wr, 1.0 - v_score_w, v_bg);

        update public.player_ratings
           set rating = v_new_w,
               games  = games + 1,
               wins   = wins + (case when p_result = 'white' then 1 else 0 end),
               losses = losses + (case when p_result = 'black' then 1 else 0 end),
               draws  = draws + (case when p_result = 'draw' then 1 else 0 end)
         where player_id = g.white_id and category = g.category;

        update public.player_ratings
           set rating = v_new_b,
               games  = games + 1,
               wins   = wins + (case when p_result = 'black' then 1 else 0 end),
               losses = losses + (case when p_result = 'white' then 1 else 0 end),
               draws  = draws + (case when p_result = 'draw' then 1 else 0 end)
         where player_id = g.black_id and category = g.category;
    end if;

    update public.games
       set status              = 'finished',
           result              = p_result,
           reason              = p_reason,
           finished_at         = now(),
           draw_offered_by     = null,
           draw_offered_at     = null,
           white_rating_before = case when g.rated then v_wr else null end,
           black_rating_before = case when g.rated then v_br else null end,
           white_rating_after  = case when g.rated then v_new_w else null end,
           black_rating_after  = case when g.rated then v_new_b else null end
     where id = p_game_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Matchmaking
-- ----------------------------------------------------------------------------

-- Join the queue for one or more time controls (in seconds). p_controls is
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

-- Join the queue for one time control. Kept for older pages; it calls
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

-- Leave the queue and drop the queue row.
create or replace function public.leave_queue()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    delete from public.matchmaking_queue where player_id = v_uid;
    return jsonb_build_object('left', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Playing a game: moves, results, draw offers
-- ----------------------------------------------------------------------------

-- Play a move. Caller must be the side to move. The server sets the ply and
-- color, so moves cannot be skipped or played out of turn. The mover's clock
-- runs: if it is already at zero the game ends as a timeout loss and the move
-- is not recorded. Otherwise the increment is added and the turn changes.
-- The move itself (from, to, promotion, legality, SAN, FEN) comes from the
-- browser chess rules.
-- Returns { accepted: true, ply, next_turn } or { accepted: false, reason }.
create or replace function public.submit_move(
    p_game_id uuid,
    p_uci text,
    p_san text,
    p_fen_after text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
    v_ply integer;
    v_color char(1);
    v_elapsed_ms bigint;
    v_remaining_ms bigint;
    v_next_turn char(1);
    v_result text;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('accepted', false, 'reason', 'game is not active');
    end if;

    v_color := g.turn;
    if (case when v_color = 'w' then g.white_id else g.black_id end) <> v_uid then
        raise exception 'not your turn';
    end if;

    -- Mover's clock.
    v_elapsed_ms := greatest(0, (extract(epoch from (now() - g.turn_started_at)) * 1000)::bigint);
    select coalesce(max(ply), 0) into v_ply
      from public.moves where game_id = p_game_id;
    -- The first two moves must come within 15 seconds each. If the side to
    -- move is slower, the game is aborted and the move is not recorded.
    if v_ply < 2 and v_elapsed_ms >= 15000 then
        update public.games
           set status = 'aborted', reason = 'abort', finished_at = now(),
               draw_offered_by = null, draw_offered_at = null
         where id = p_game_id;
        return jsonb_build_object('accepted', false, 'reason', 'aborted');
    end if;
    v_remaining_ms := (case when v_color = 'w' then g.white_time_ms else g.black_time_ms end)
                      - v_elapsed_ms;
    if v_remaining_ms <= 0 then
        v_result := case when v_color = 'w' then 'black' else 'white' end;
        perform public.finish_game(p_game_id, v_result, 'timeout');
        return jsonb_build_object('accepted', false, 'reason', 'timeout', 'result', v_result);
    end if;
    v_remaining_ms := v_remaining_ms + g.increment_seconds::bigint * 1000;

    v_ply := v_ply + 1;
    if v_ply > 1000 then
        raise exception 'too many moves';
    end if;

    insert into public.moves (game_id, ply, color, uci, san, fen_after)
    values (p_game_id, v_ply, v_color, lower(p_uci), p_san, p_fen_after);

    v_next_turn := case when v_color = 'w' then 'b' else 'w' end;
    update public.games
       set turn            = v_next_turn,
           turn_started_at = now(),
           last_move_at    = now(),
           white_time_ms   = case when v_color = 'w' then v_remaining_ms else white_time_ms end,
           black_time_ms   = case when v_color = 'b' then v_remaining_ms else black_time_ms end
     where id = p_game_id;

    return jsonb_build_object('accepted', true, 'ply', v_ply, 'next_turn', v_next_turn);
end;
$$;

-- Resign: the caller loses, the opponent wins.
create or replace function public.resign_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
    v_result text;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('finished', false, 'reason', 'game is not active');
    end if;
    v_result := case when v_uid = g.white_id then 'black' else 'white' end;
    perform public.finish_game(p_game_id, v_result, 'resign');
    return jsonb_build_object('finished', true, 'result', v_result, 'reason', 'resign');
end;
$$;

-- Abort a game with fewer than two moves played (the first two moves).
-- There is no rating change. From the third move on, use resign_game.
create or replace function public.abort_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
    v_moves integer;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('aborted', false, 'reason', 'game is not active');
    end if;
    select count(*) into v_moves from public.moves where game_id = p_game_id;
    if v_moves >= 2 then
        raise exception 'too many moves to abort; resign instead';
    end if;
    update public.games
       set status = 'aborted', reason = 'abort', finished_at = now(),
           draw_offered_by = null, draw_offered_at = null
     where id = p_game_id;
    return jsonb_build_object('aborted', true);
end;
$$;

-- Claim a win because the side to move has no time left. The server checks
-- the clocks, so a player cannot claim a flag that has not fallen. If the
-- side to move has time left, nothing happens and remaining_ms is returned.
-- In the first two moves, 15 seconds without a move aborts the game instead.
create or replace function public.claim_timeout(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
    v_elapsed_ms bigint;
    v_remaining_ms bigint;
    v_ply integer;
    v_result text;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('finished', false, 'reason', 'game is not active');
    end if;
    v_elapsed_ms := greatest(0, (extract(epoch from (now() - g.turn_started_at)) * 1000)::bigint);
    select count(*) into v_ply from public.moves where game_id = p_game_id;
    if v_ply < 2 and v_elapsed_ms >= 15000 then
        update public.games
           set status = 'aborted', reason = 'abort', finished_at = now(),
               draw_offered_by = null, draw_offered_at = null
         where id = p_game_id;
        return jsonb_build_object('finished', true, 'reason', 'abort');
    end if;
    v_remaining_ms := (case when g.turn = 'w' then g.white_time_ms else g.black_time_ms end)
                      - v_elapsed_ms;
    if v_remaining_ms > 0 then
        return jsonb_build_object('finished', false, 'remaining_ms', v_remaining_ms);
    end if;
    v_result := case when g.turn = 'w' then 'black' else 'white' end;
    perform public.finish_game(p_game_id, v_result, 'timeout');
    return jsonb_build_object('finished', true, 'result', v_result, 'reason', 'timeout');
end;
$$;

-- Save the Game Review analysis of a finished (or aborted) game. Both players
-- can read it from the games row and see the same review in Game History.
create or replace function public.save_game_analysis(
    p_game_id uuid,
    p_analysis jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status = 'active' then
        raise exception 'game is still active';
    end if;
    if p_analysis is null or jsonb_typeof(p_analysis) <> 'object' then
        raise exception 'bad analysis';
    end if;
    if pg_column_size(p_analysis) > 200000 then
        raise exception 'analysis too large';
    end if;
    update public.games set analysis = p_analysis where id = p_game_id;
    return jsonb_build_object('saved', true);
end;
$$;

-- Declare a result that comes from the board position, checked by the browser
-- chess rules after the last move: checkmate (winner), or stalemate,
-- insufficient material, the fifty-move rule and threefold repetition (draw).
-- A checkmate result must be a win for the side that just moved (the side
-- that is not to move now).
create or replace function public.declare_result(
    p_game_id uuid,
    p_result text,
    p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
    v_moves integer;
    v_winner text;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('finished', false, 'reason', 'game is not active');
    end if;
    select count(*) into v_moves from public.moves where game_id = p_game_id;
    if v_moves = 0 then
        raise exception 'no moves played yet';
    end if;

    if p_reason = 'checkmate' then
        if p_result not in ('white', 'black') then
            raise exception 'checkmate must have a winner';
        end if;
        v_winner := case when g.turn = 'w' then 'black' else 'white' end;
        if p_result <> v_winner then
            raise exception 'checkmate result does not match the side to move';
        end if;
    elsif p_reason in ('stalemate', 'insufficient_material', 'fifty_moves', 'threefold_repetition') then
        if p_result <> 'draw' then
            raise exception 'this reason is a draw';
        end if;
    else
        raise exception 'reason not allowed here';
    end if;

    perform public.finish_game(p_game_id, p_result, p_reason);
    return jsonb_build_object('finished', true, 'result', p_result, 'reason', p_reason);
end;
$$;

-- Offer a draw. The offer stays open for 5 minutes.
create or replace function public.offer_draw(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('offered', false, 'reason', 'game is not active');
    end if;
    if g.draw_offered_by is not null
       and g.draw_offered_by <> v_uid
       and g.draw_offered_at > now() - interval '5 minutes' then
        -- The opponent has an open offer. Use respond_draw to accept it.
        return jsonb_build_object('offered', false, 'reason', 'opponent already offered a draw');
    end if;
    update public.games
       set draw_offered_by = v_uid, draw_offered_at = now()
     where id = p_game_id;
    return jsonb_build_object('offered', true);
end;
$$;

-- Answer the opponent's draw offer: accept = true ends the game as a draw,
-- accept = false declines and clears the offer.
create or replace function public.respond_draw(p_game_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_uid uuid := auth.uid();
    g public.games%rowtype;
begin
    if v_uid is null then
        raise exception 'not signed in';
    end if;
    select * into g from public.games where id = p_game_id for update;
    if not found then
        raise exception 'game not found';
    end if;
    if v_uid <> g.white_id and v_uid <> g.black_id then
        raise exception 'not a player of this game';
    end if;
    if g.status <> 'active' then
        return jsonb_build_object('finished', false, 'reason', 'game is not active');
    end if;
    if g.draw_offered_by is null or g.draw_offered_at is null
       or g.draw_offered_at <= now() - interval '5 minutes' then
        return jsonb_build_object('finished', false, 'reason', 'no open draw offer');
    end if;
    if g.draw_offered_by = v_uid then
        raise exception 'you made the offer';
    end if;
    if p_accept then
        perform public.finish_game(p_game_id, 'draw', 'agreement');
        return jsonb_build_object('finished', true, 'result', 'draw', 'reason', 'agreement');
    end if;
    update public.games
       set draw_offered_by = null, draw_offered_at = null
     where id = p_game_id;
    return jsonb_build_object('finished', false, 'reason', 'declined');
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Leaderboard and stats views
-- ----------------------------------------------------------------------------

-- One row per player and category: rating, games, wins, losses, draws and
-- win rate (wins / games in percent, draws count as half a win for nobody;
-- win_rate is simply wins divided by games).
create or replace view public.player_stats
with (security_invoker = true) as
select
    r.player_id,
    p.username,
    r.category,
    r.rating,
    r.games,
    r.wins,
    r.losses,
    r.draws,
    case when r.games > 0 then round(100.0 * r.wins / r.games, 1) else 0.0 end as win_rate,
    r.updated_at
from public.player_ratings r
join public.profiles p on p.id = r.player_id;

-- Leaderboard for each category: players with at least one rated game in that
-- category, best rating first. Equal ratings share a rank. ?category=blitz
-- filters the category; ?player_id=eq.<uuid> shows one player's rows.
create or replace view public.leaderboards
with (security_invoker = true) as
select
    s.category,
    rank() over (
        partition by s.category
        order by s.rating desc, s.games desc, lower(s.username)
    ) as rank,
    s.player_id,
    s.username,
    s.rating,
    s.games,
    s.wins,
    s.losses,
    s.draws,
    s.win_rate
from public.player_stats s
where s.games > 0;

-- ----------------------------------------------------------------------------
-- 8. Security rules (RLS) and grants
-- ----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.player_ratings enable row level security;
alter table public.games enable row level security;
alter table public.moves enable row level security;
alter table public.matchmaking_queue enable row level security;

-- Profiles and ratings are public (they hold no email or other private data).
create policy "profiles are public"
    on public.profiles for select
    to anon, authenticated
    using (true);

-- A player may change only the username of the own profile. The column grant
-- below allows only the username column.
create policy "players can change their own username"
    on public.profiles for update
    to authenticated
    using (auth.uid() = id)
    with check (auth.uid() = id);

create policy "ratings are public"
    on public.player_ratings for select
    to anon, authenticated
    using (true);

-- Games and moves are visible only to the two players of that game.
create policy "players can see their own games"
    on public.games for select
    to authenticated
    using (auth.uid() = white_id or auth.uid() = black_id);

create policy "players can see the moves of their own games"
    on public.moves for select
    to authenticated
    using (
        exists (
            select 1 from public.games g
             where g.id = moves.game_id
               and (g.white_id = auth.uid() or g.black_id = auth.uid())
        )
    );

-- A player can see the own queue rows (for realtime updates) and leave the
-- queue. Joining and pairing go through join_queue_multi.
create policy "players can see their own queue row"
    on public.matchmaking_queue for select
    to authenticated
    using (player_id = auth.uid());

create policy "players can leave the queue"
    on public.matchmaking_queue for delete
    to authenticated
    using (player_id = auth.uid());

-- Table privileges: clients can read what the policies allow, and change
-- nothing directly except their own username and own queue row delete.
revoke all on public.profiles, public.player_ratings, public.games,
              public.moves, public.matchmaking_queue
    from anon, authenticated;

grant select on public.profiles, public.player_ratings to anon, authenticated;
grant select on public.games, public.moves, public.matchmaking_queue to authenticated;
grant update (username) on public.profiles to authenticated;
grant delete on public.matchmaking_queue to authenticated;
grant select on public.player_stats, public.leaderboards to anon, authenticated;

-- Function privileges. Supabase lets new functions be called by anon and
-- authenticated by default, so revoke everything first.
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.time_category(integer, integer) from public, anon, authenticated;
revoke all on function public.elo_new_rating(integer, integer, numeric, integer) from public, anon, authenticated;
revoke all on function public.ensure_profile(uuid) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.finish_game(uuid, text, text) from public, anon, authenticated;

revoke all on function public.join_queue_multi(jsonb, boolean, boolean) from public, anon, authenticated;
revoke all on function public.join_queue(integer, integer, boolean, boolean) from public, anon, authenticated;
revoke all on function public.queue_heartbeat() from public, anon, authenticated;
revoke all on function public.leave_queue() from public, anon, authenticated;
revoke all on function public.submit_move(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.resign_game(uuid) from public, anon, authenticated;
revoke all on function public.abort_game(uuid) from public, anon, authenticated;
revoke all on function public.claim_timeout(uuid) from public, anon, authenticated;
revoke all on function public.save_game_analysis(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.declare_result(uuid, text, text) from public, anon, authenticated;
revoke all on function public.offer_draw(uuid) from public, anon, authenticated;
revoke all on function public.respond_draw(uuid, boolean) from public, anon, authenticated;

grant execute on function public.join_queue_multi(jsonb, boolean, boolean) to authenticated;
grant execute on function public.join_queue(integer, integer, boolean, boolean) to authenticated;
grant execute on function public.queue_heartbeat() to authenticated;
grant execute on function public.leave_queue() to authenticated;
grant execute on function public.submit_move(uuid, text, text, text) to authenticated;
grant execute on function public.resign_game(uuid) to authenticated;
grant execute on function public.abort_game(uuid) to authenticated;
grant execute on function public.claim_timeout(uuid) to authenticated;
grant execute on function public.save_game_analysis(uuid, jsonb) to authenticated;
grant execute on function public.declare_result(uuid, text, text) to authenticated;
grant execute on function public.offer_draw(uuid) to authenticated;
grant execute on function public.respond_draw(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Realtime: live updates for the game, the moves and the queue
-- ----------------------------------------------------------------------------

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        if not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime'
                          and schemaname = 'public' and tablename = 'games') then
            alter publication supabase_realtime add table public.games;
        end if;
        if not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime'
                          and schemaname = 'public' and tablename = 'moves') then
            alter publication supabase_realtime add table public.moves;
        end if;
        if not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime'
                          and schemaname = 'public' and tablename = 'matchmaking_queue') then
            alter publication supabase_realtime add table public.matchmaking_queue;
        end if;
    end if;
end;
$$;
