-- Fix for browser-chess: usernames must be unique (run once in Supabase SQL Editor).
-- Safe on a live database: it replaces one function and does not touch any data.
--
-- Before: email signup with a username that is already used got a free name
-- instead (for example bob_1) and no error.
-- After: email signup fails when the username is taken, so the player picks
-- another one. Google sign-in still gets a free name.
-- The unique index profiles_username_lower_key already stops duplicates.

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
