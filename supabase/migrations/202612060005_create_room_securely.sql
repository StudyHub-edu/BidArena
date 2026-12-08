create or replace function public.create_auction_room(
  p_room_name text,
  p_match_format text,
  p_max_teams integer,
  p_team_purse bigint,
  p_min_squad_size integer,
  p_max_squad_size integer,
  p_min_base_price bigint,
  p_bid_increment bigint,
  p_countdown_seconds integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  created_room_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in to create a room'
      using errcode = '28000';
  end if;

  insert into public.auction_rooms (
    room_name,
    host_id,
    match_format,
    max_teams,
    team_purse,
    min_squad_size,
    max_squad_size,
    min_base_price,
    bid_increment,
    countdown_seconds
  )
  values (
    trim(p_room_name),
    current_user_id,
    p_match_format,
    p_max_teams,
    p_team_purse,
    p_min_squad_size,
    p_max_squad_size,
    p_min_base_price,
    p_bid_increment,
    p_countdown_seconds
  )
  returning id into created_room_id;

  return created_room_id;
end;
$$;

revoke all on function public.create_auction_room(
  text, text, integer, bigint, integer, integer, bigint, bigint, integer
) from public, anon;
grant execute on function public.create_auction_room(
  text, text, integer, bigint, integer, integer, bigint, bigint, integer
) to authenticated;
