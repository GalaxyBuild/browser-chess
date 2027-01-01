-- ============================================================================
-- Browser Chess: share the Game Review analysis of an online game.
--
-- Run this once in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
-- It is safe to run more than once. Run it after supabase-abort-first-moves.sql.
--
-- What it does:
--   1. games gets an analysis column (jsonb) that holds the Game Review of the
--      finished game: the move labels, the accuracy of both sides and the
--      evaluation of every position.
--   2. save_game_analysis(game_id, analysis) stores the analysis of a finished
--      or aborted game. Only the two players of the game may call it, and only
--      after the game has ended.
--   3. The two players can already read their own games, so both of them get
--      the same analysis in Game History.
--
-- The Play page keeps working before this script runs: the analysis is then
-- saved in this browser only, and the other player does not see it.
-- ============================================================================

-- 1. Analysis of the game (Game Review).
alter table public.games
    add column if not exists analysis jsonb;

-- 2. Save the analysis of a finished game. p_analysis is the review stored by
-- the Game Review: move rows, labels, accuracy and evaluations.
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

-- Permits: only signed-in players may save an analysis.
revoke all on function public.save_game_analysis(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_game_analysis(uuid, jsonb) to authenticated;
