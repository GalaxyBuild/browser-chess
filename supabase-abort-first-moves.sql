-- ============================================================================
-- Browser Chess: abort button for the first two moves and 15-second auto-abort.
--
-- Run this once in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
-- It is safe to run more than once. Run it after supabase-flex-rated.sql.
--
-- What it does:
--   1. abort_game(game_id) also works with one move played (the first two
--      moves), not only with no moves. No rating change. After the second
--      move the game can only be resigned.
--   2. claim_timeout(game_id): in the first two moves, 15 seconds without a
--      move aborts the game instead of a timeout loss.
--   3. submit_move(...): a move that comes 15 seconds or more after the turn
--      started in the first two moves aborts the game; the move is not saved.
--
-- The Play page keeps working before this script runs: the Abort button then
-- works only with no moves, and the old server rules still apply.
-- ============================================================================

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

-- Permits: only signed-in players may call the game functions.
revoke all on function public.submit_move(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_move(uuid, text, text, text) to authenticated;
revoke all on function public.abort_game(uuid) from public, anon, authenticated;
grant execute on function public.abort_game(uuid) to authenticated;
revoke all on function public.claim_timeout(uuid) from public, anon, authenticated;
grant execute on function public.claim_timeout(uuid) to authenticated;
