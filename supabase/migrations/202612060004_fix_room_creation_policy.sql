alter table public.auction_rooms enable row level security;

grant insert(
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
) on public.auction_rooms to authenticated;

drop policy if exists "Authenticated users can create rooms as their own host"
  on public.auction_rooms;

create policy "Authenticated users can create rooms as their own host"
  on public.auction_rooms
  for insert
  to authenticated
  with check (host_id = (select auth.uid()));
