create function public.admin_users_data(p_search text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
  search_term text := '%' || lower(trim(coalesce(p_search, ''))) || '%';
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
  into result
  from (
    select profile.id, profile.full_name, profile.username, profile.email,
      profile.avatar_url, profile.created_at, auth_user.banned_until,
      case
        when auth_user.banned_until > statement_timestamp() then
          case when auth_user.banned_until > statement_timestamp() + interval '90 years' then 'banned' else 'suspended' end
        else 'active'
      end as account_status,
      (select count(*) from public.room_participants participant where participant.user_id = profile.id) as room_count,
      (select count(*) from public.teams team where team.owner_id = profile.id) as team_count
    from public.profiles profile
    join auth.users auth_user on auth_user.id = profile.id
    where p_search is null or trim(p_search) = ''
      or lower(profile.full_name) like search_term
      or lower(profile.email) like search_term
      or lower(coalesce(profile.username, '')) like search_term
    order by profile.created_at desc
    limit 250
  ) row_data;
  return coalesce(result, '[]'::jsonb);
end;
$$;

create function public.admin_save_player(
  p_player_id uuid,
  p_name text,
  p_country text,
  p_role text,
  p_speciality text,
  p_base_price bigint,
  p_photo_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  player_id uuid := p_player_id;
  cleaned_name text := trim(coalesce(p_name, ''));
  cleaned_country text := nullif(trim(coalesce(p_country, '')), '');
  cleaned_role text := trim(coalesce(p_role, ''));
  cleaned_speciality text := nullif(trim(coalesce(p_speciality, '')), '');
  cleaned_photo_url text := nullif(trim(coalesce(p_photo_url, '')), '');
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  if char_length(cleaned_name) not between 1 and 120
    or char_length(coalesce(cleaned_country, '')) > 80
    or char_length(cleaned_role) not between 1 and 80
    or char_length(coalesce(cleaned_speciality, '')) > 120
    or p_base_price is null or p_base_price <= 0
    or char_length(coalesce(cleaned_photo_url, '')) > 1000
    or (cleaned_photo_url is not null
      and cleaned_photo_url !~ '^https://'
      and cleaned_photo_url !~ '^/player-photos/[A-Za-z0-9._-]+$') then
    raise exception 'Enter valid player details, a positive base price, and an HTTPS or local player-photo URL';
  end if;

  if player_id is null then
    insert into public.players(name, country, role, speciality, base_price, photo_url, created_by)
      values (cleaned_name, cleaned_country, cleaned_role, cleaned_speciality, p_base_price, cleaned_photo_url, auth.uid())
      returning id into player_id;
  else
    update public.players
      set name = cleaned_name,
          country = cleaned_country,
          role = cleaned_role,
          speciality = cleaned_speciality,
          base_price = p_base_price,
          photo_url = cleaned_photo_url,
          updated_at = statement_timestamp()
      where id = player_id;
    if not found then raise exception 'Player not found'; end if;
  end if;

  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id, details)
    values (
      auth.uid(),
      case when p_player_id is null then 'player_created' else 'player_updated' end,
      'player',
      player_id,
      jsonb_build_object('name', cleaned_name)
    );
  return player_id;
end;
$$;

create function public.admin_delete_player(p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare player_name text;
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  select name into player_name from public.players where id = p_player_id for update;
  if not found then raise exception 'Player not found'; end if;
  if exists (select 1 from public.auction_players where player_id = p_player_id)
    or exists (select 1 from public.team_purchases where player_id = p_player_id)
    or exists (select 1 from public.playing_xi_players where player_id = p_player_id) then
    raise exception 'This player is referenced by auction or team history and cannot be deleted';
  end if;

  delete from public.players where id = p_player_id;
  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'player_deleted', 'player', p_player_id, jsonb_build_object('name', player_name));
end;
$$;

create function public.admin_record_user_action(p_user_id uuid, p_action text, p_details jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_action not in ('user_created', 'user_suspended', 'user_banned', 'user_restored') then
    raise exception 'Unknown user management action';
  end if;

  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id, details)
    values (
      auth.uid(),
      p_action,
      'user',
      p_user_id,
      case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end
    );
end;
$$;

revoke all on function public.admin_save_player(uuid, text, text, text, text, bigint, text) from public, anon;
revoke all on function public.admin_delete_player(uuid) from public, anon;
revoke all on function public.admin_record_user_action(uuid, text, jsonb) from public, anon;
revoke all on function public.admin_users_data(text) from public, anon;
grant execute on function public.admin_save_player(uuid, text, text, text, text, bigint, text) to authenticated;
grant execute on function public.admin_delete_player(uuid) to authenticated;
grant execute on function public.admin_record_user_action(uuid, text, jsonb) to authenticated;
grant execute on function public.admin_users_data(text) to authenticated;
