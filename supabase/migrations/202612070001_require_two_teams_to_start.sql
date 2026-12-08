create or replace function public.start_auction(p_room_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  room_row public.auction_rooms%rowtype;
  first_lot public.auction_players%rowtype;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can start the auction';
  end if;

  select * into room_row
  from public.auction_rooms
  where id = p_room_id
  for update;
  if not found or room_row.status <> 'waiting' then
    raise exception 'This room is not waiting to start';
  end if;
  perform 1 from public.teams where room_id = p_room_id for update;
  if (select count(*) from public.teams where room_id = p_room_id) < 2 then
    raise exception 'Create at least two teams before starting';
  end if;

  select * into first_lot
  from public.auction_players
  where room_id = p_room_id and status = 'queued'
  order by auction_order, created_at, id
  limit 1
  for update;
  if not found then
    raise exception 'Add at least one player to the auction list before starting';
  end if;

  update public.auction_players set status = 'live' where id = first_lot.id;
  insert into public.auction_state(room_id, current_player_id, current_bid, countdown_ends_at, status)
  values (
    p_room_id,
    first_lot.id,
    first_lot.base_price,
    clock_timestamp() + make_interval(secs => room_row.countdown_seconds),
    'live'
  )
  on conflict(room_id) do update set
    current_player_id = excluded.current_player_id,
    current_bid = excluded.current_bid,
    highest_bid_team_id = null,
    countdown_ends_at = excluded.countdown_ends_at,
    paused_remaining_seconds = null,
    status = 'live',
    updated_at = now();

  update public.auction_rooms set status = 'live' where id = p_room_id;
end;
$$;

revoke all on function public.start_auction(uuid) from public, anon;
grant execute on function public.start_auction(uuid) to authenticated;
