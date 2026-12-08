create table public.user_auction_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  auction_room_id uuid not null,
  room_name text not null,
  auction_date timestamptz not null,
  match_format text not null,
  team_name text,
  players jsonb not null default '[]'::jsonb check (jsonb_typeof(players) = 'array'),
  created_at timestamptz not null default now(),
  constraint user_auction_history_unique_room unique (user_id, auction_room_id)
);

create index user_auction_history_user_date_idx
  on public.user_auction_history (user_id, auction_date desc);

alter table public.user_auction_history enable row level security;
revoke all on public.user_auction_history from public, anon, authenticated;
grant select, delete on public.user_auction_history to authenticated;

create policy "Users can view their own auction history"
  on public.user_auction_history for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can delete their own auction history"
  on public.user_auction_history for delete to authenticated
  using (user_id = (select auth.uid()));

create function public.archive_completed_auction_history_for_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  completed_room public.auction_rooms%rowtype;
begin
  select * into completed_room
  from public.auction_rooms
  where id = p_room_id and status = 'completed';
  if not found then return; end if;

  insert into public.user_auction_history (
    user_id, auction_room_id, room_name, auction_date, match_format, team_name, players
  )
  select participant.user_id,
    completed_room.id,
    completed_room.room_name,
    completed_room.updated_at,
    completed_room.match_format,
    team.team_name,
    coalesce(roster.players, '[]'::jsonb)
  from public.room_participants participant
  left join public.teams team
    on team.room_id = completed_room.id
    and team.owner_id = participant.user_id
  left join lateral (
    select jsonb_agg(
      jsonb_build_object(
        'player_id', player.id,
        'name', player.name,
        'country', player.country,
        'role', player.role,
        'photo_url', player.photo_url,
        'purchase_price', purchase.purchase_price,
        'purchased_at', purchase.purchased_at
      ) order by purchase.purchased_at
    ) as players
    from public.team_purchases purchase
    join public.players player on player.id = purchase.player_id
    where purchase.room_id = completed_room.id
      and purchase.team_id = team.id
  ) roster on true
  where participant.room_id = completed_room.id
  on conflict (user_id, auction_room_id) do update set
    room_name = excluded.room_name,
    auction_date = excluded.auction_date,
    match_format = excluded.match_format,
    team_name = excluded.team_name,
    players = excluded.players;
end;
$$;

create function public.archive_completed_auction_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from new.status then
    perform public.archive_completed_auction_history_for_room(new.id);
  end if;
  return new;
end;
$$;

revoke all on function public.archive_completed_auction_history_for_room(uuid) from public, anon, authenticated;
revoke all on function public.archive_completed_auction_history() from public, anon, authenticated;
create trigger archive_completed_auction_history
  after update of status on public.auction_rooms
  for each row
  when (new.status = 'completed' and old.status is distinct from new.status)
  execute function public.archive_completed_auction_history();

do $$
declare
  completed_room_id uuid;
begin
  for completed_room_id in
    select id from public.auction_rooms where status = 'completed'
  loop
    perform public.archive_completed_auction_history_for_room(completed_room_id);
  end loop;
end;
$$;

create function public.admin_player_usage_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;

  with usage as (
    select player.id, player.name, player.country, player.role, player.photo_url,
      count(distinct lot.room_id) filter (
        where room.status = 'completed' and lot.status <> 'removed'
      ) as auction_count,
      count(distinct purchase.room_id) filter (
        where room.status = 'completed'
      ) as sold_count
    from public.players player
    left join public.auction_players lot on lot.player_id = player.id
    left join public.auction_rooms room on room.id = lot.room_id
    left join public.team_purchases purchase
      on purchase.player_id = player.id and purchase.room_id = room.id
    group by player.id
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'total_players', count(*),
      'used_players', count(*) filter (where auction_count > 0),
      'unused_players', count(*) filter (where auction_count = 0)
    ),
    'popular', coalesce((
      select jsonb_agg(to_jsonb(popular) order by popular.auction_count desc, popular.sold_count desc, popular.name)
      from (
        select id, name, country, role, photo_url, auction_count, sold_count
        from usage
        where auction_count > 0
        order by auction_count desc, sold_count desc, name
      ) popular
    ), '[]'::jsonb),
    'unused', coalesce((
      select jsonb_agg(to_jsonb(unused) order by unused.name)
      from (
        select id, name, country, role, photo_url, auction_count, sold_count
        from usage
        where auction_count = 0
        order by name
      ) unused
    ), '[]'::jsonb)
  )
  into result
  from usage;

  return coalesce(result, '{}'::jsonb);
end;
$$;

create function public.get_popular_auction_players(p_limit integer default 12)
returns table (
  player_id uuid,
  name text,
  country text,
  role text,
  photo_url text,
  base_price bigint,
  auction_count bigint,
  sold_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to get player recommendations';
  end if;

  return query
    select player.id, player.name, player.country, player.role, player.photo_url, player.base_price,
      count(distinct lot.room_id) as auction_count,
      count(distinct purchase.room_id) as sold_count
    from public.players player
    join public.auction_players lot on lot.player_id = player.id and lot.status <> 'removed'
    join public.auction_rooms room on room.id = lot.room_id and room.status = 'completed'
    left join public.team_purchases purchase
      on purchase.player_id = player.id and purchase.room_id = room.id
    group by player.id
    order by count(distinct lot.room_id) desc, count(distinct purchase.room_id) desc, player.name
    limit greatest(1, least(coalesce(p_limit, 12), 20));
end;
$$;

revoke all on function public.admin_player_usage_data() from public, anon;
revoke all on function public.get_popular_auction_players(integer) from public, anon;
grant execute on function public.admin_player_usage_data() to authenticated;
grant execute on function public.get_popular_auction_players(integer) to authenticated;
