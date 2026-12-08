insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'player-photos',
  'player-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Public can view player portraits"
  on storage.objects for select to public
  using (bucket_id = 'player-photos');

create policy "Administrators can upload player portraits"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'player-photos' and public.is_bidarena_admin());

create policy "Administrators can update player portraits"
  on storage.objects for update to authenticated
  using (bucket_id = 'player-photos' and public.is_bidarena_admin())
  with check (bucket_id = 'player-photos' and public.is_bidarena_admin());

create policy "Administrators can delete player portraits"
  on storage.objects for delete to authenticated
  using (bucket_id = 'player-photos' and public.is_bidarena_admin());

create function public.admin_save_player(
  p_player_id uuid,
  p_name text,
  p_country text,
  p_age smallint,
  p_batting_hand text,
  p_bowling_style text,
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
  cleaned_batting_hand text := nullif(trim(coalesce(p_batting_hand, '')), '');
  cleaned_bowling_style text := nullif(trim(coalesce(p_bowling_style, '')), '');
  cleaned_role text := trim(coalesce(p_role, ''));
  cleaned_speciality text := nullif(trim(coalesce(p_speciality, '')), '');
  cleaned_photo_url text := nullif(trim(coalesce(p_photo_url, '')), '');
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  if char_length(cleaned_name) not between 1 and 120
    or char_length(coalesce(cleaned_country, '')) > 80
    or (p_age is not null and p_age not between 1 and 100)
    or char_length(coalesce(cleaned_batting_hand, '')) > 80
    or char_length(coalesce(cleaned_bowling_style, '')) > 120
    or char_length(cleaned_role) not between 1 and 80
    or char_length(coalesce(cleaned_speciality, '')) > 120
    or p_base_price is null or p_base_price <= 0
    or char_length(coalesce(cleaned_photo_url, '')) > 1000
    or (cleaned_photo_url is not null
      and cleaned_photo_url !~ '^https://'
      and cleaned_photo_url !~ '^/player-photos/[A-Za-z0-9._-]+$') then
    raise exception 'Enter valid player details, an age from 1 to 100, a positive base price, and an HTTPS or local player-photo URL';
  end if;

  if player_id is null then
    insert into public.players(
      name, country, age, batting_hand, bowling_style, role, speciality, base_price, photo_url, created_by
    )
    values (
      cleaned_name, cleaned_country, p_age, cleaned_batting_hand, cleaned_bowling_style,
      cleaned_role, cleaned_speciality, p_base_price, cleaned_photo_url, auth.uid()
    )
    returning id into player_id;
  else
    update public.players
    set name = cleaned_name,
        country = cleaned_country,
        age = p_age,
        batting_hand = cleaned_batting_hand,
        bowling_style = cleaned_bowling_style,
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
    jsonb_build_object(
      'name', cleaned_name,
      'country', cleaned_country,
      'role', cleaned_role,
      'photo_updated', cleaned_photo_url is not null
    )
  );
  return player_id;
end;
$$;

create function public.admin_players_data(
  p_search text default '',
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
  total_count bigint;
  search_term text := '%' || lower(trim(coalesce(p_search, ''))) || '%';
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception 'Invalid player page';
  end if;

  select count(*) into total_count
  from public.players player
  where p_search is null or trim(p_search) = ''
    or lower(player.name) like search_term
    or lower(coalesce(player.country, '')) like search_term
    or lower(coalesce(player.batting_hand, '')) like search_term
    or lower(coalesce(player.bowling_style, '')) like search_term
    or lower(player.role) like search_term
    or lower(coalesce(player.speciality, '')) like search_term;

  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.name), '[]'::jsonb)
  into result
  from (
    select player.id, player.name, player.country, player.age, player.batting_hand,
      player.bowling_style, player.role, player.speciality, player.base_price,
      player.photo_url, player.created_at,
      (select count(*) from public.player_format_stats stats where stats.player_id = player.id) as formats_count
    from public.players player
    where p_search is null or trim(p_search) = ''
      or lower(player.name) like search_term
      or lower(coalesce(player.country, '')) like search_term
      or lower(coalesce(player.batting_hand, '')) like search_term
      or lower(coalesce(player.bowling_style, '')) like search_term
      or lower(player.role) like search_term
      or lower(coalesce(player.speciality, '')) like search_term
    order by player.name
    limit p_limit
    offset p_offset
  ) row_data;

  return jsonb_build_object(
    'items', coalesce(result, '[]'::jsonb),
    'total', total_count
  );
end;
$$;

revoke all on function public.admin_save_player(uuid, text, text, smallint, text, text, text, text, bigint, text) from public, anon;
revoke all on function public.admin_players_data(text, integer, integer) from public, anon;
grant execute on function public.admin_save_player(uuid, text, text, smallint, text, text, text, text, bigint, text) to authenticated;
grant execute on function public.admin_players_data(text, integer, integer) to authenticated;
