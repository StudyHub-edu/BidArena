create table public.players (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  name text not null check (char_length(trim(name)) between 1 and 120),
  photo_search_name text,
  photo_url text,
  country text,
  age smallint check (age is null or age between 1 and 100),
  batting_hand text,
  bowling_style text,
  role text not null default 'Batter',
  speciality text,
  base_price bigint not null default 500000 check (base_price > 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index players_name_idx on public.players using gin (to_tsvector('simple', name));
create index players_country_role_idx on public.players(country, role);

create table public.player_format_stats (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players(id) on delete cascade,
  format text not null check (format in ('T20', 'ODI', 'Test')),
  matches integer check (matches is null or matches >= 0),
  batting_innings integer check (batting_innings is null or batting_innings >= 0),
  runs bigint check (runs is null or runs >= 0),
  fours bigint check (fours is null or fours >= 0),
  sixes bigint check (sixes is null or sixes >= 0),
  highest_score text,
  batting_average numeric(8, 2) check (batting_average is null or batting_average >= 0),
  strike_rate numeric(8, 2) check (strike_rate is null or strike_rate >= 0),
  centuries integer check (centuries is null or centuries >= 0),
  half_centuries integer check (half_centuries is null or half_centuries >= 0),
  bowling_innings integer check (bowling_innings is null or bowling_innings >= 0),
  overs numeric(8, 1) check (overs is null or overs >= 0),
  wickets integer check (wickets is null or wickets >= 0),
  bowling_average numeric(8, 2) check (bowling_average is null or bowling_average >= 0),
  economy_rate numeric(8, 2) check (economy_rate is null or economy_rate >= 0),
  best_bowling text,
  catches integer check (catches is null or catches >= 0),
  stumpings integer check (stumpings is null or stumpings >= 0),
  updated_at timestamptz not null default now(),
  constraint player_format_stats_unique unique(player_id, format)
);
create index player_format_stats_format_idx on public.player_format_stats(format, player_id);

create table public.auction_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete restrict,
  base_price bigint not null check (base_price > 0),
  auction_order integer not null check (auction_order > 0),
  status text not null default 'queued' check (status in ('queued', 'live', 'sold', 'unsold', 'removed')),
  sold_team_id uuid references public.teams(id) on delete restrict,
  sold_price bigint check (sold_price is null or sold_price > 0),
  round_number integer not null default 1 check (round_number > 0),
  created_at timestamptz not null default now(),
  constraint auction_players_unique unique(room_id, player_id)
);
create index auction_players_order_idx on public.auction_players(room_id, status, auction_order);

create table public.auction_state (
  room_id uuid primary key references public.auction_rooms(id) on delete cascade,
  current_player_id uuid references public.auction_players(id) on delete restrict,
  current_bid bigint not null default 0 check (current_bid >= 0),
  highest_bid_team_id uuid references public.teams(id) on delete restrict,
  countdown_ends_at timestamptz,
  paused_remaining_seconds integer check (paused_remaining_seconds is null or paused_remaining_seconds >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'ready', 'live', 'paused', 'completed')),
  updated_at timestamptz not null default now()
);
create index auction_state_expiry_idx on public.auction_state(countdown_ends_at)
  where status = 'live' and countdown_ends_at is not null;

create table public.auction_team_budgets (
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  initial_purse bigint not null check (initial_purse > 0),
  spent bigint not null default 0 check (spent >= 0 and spent <= initial_purse),
  updated_at timestamptz not null default now(),
  primary key(room_id, team_id)
);

create table public.bids (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  auction_player_id uuid not null references public.auction_players(id) on delete restrict,
  player_id uuid not null references public.players(id) on delete restrict,
  team_id uuid not null references public.teams(id) on delete restrict,
  bidder_id uuid not null references public.profiles(id) on delete restrict,
  amount bigint not null check (amount > 0),
  accepted boolean not null default true,
  request_id uuid not null unique,
  created_at timestamptz not null default clock_timestamp()
);
create index bids_room_recent_idx on public.bids(room_id, created_at desc);
create index bids_player_recent_idx on public.bids(auction_player_id, created_at desc);

create table public.team_purchases (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete restrict,
  auction_player_id uuid not null references public.auction_players(id) on delete restrict,
  player_id uuid not null references public.players(id) on delete restrict,
  purchase_price bigint not null check (purchase_price > 0),
  purchased_at timestamptz not null default clock_timestamp(),
  constraint team_purchases_one_sale_per_player unique(room_id, player_id),
  constraint team_purchases_one_sale_per_lot unique(auction_player_id)
);
create index team_purchases_team_idx on public.team_purchases(room_id, team_id, purchased_at);

create or replace function public.join_auction_room(p_room_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  target public.auction_rooms%rowtype;
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in to join a room'; end if;
  select * into target from public.auction_rooms
  where room_code = upper(trim(p_room_code))
  for update;
  if not found then raise exception 'No room found with that code'; end if;
  if exists(select 1 from public.room_participants where room_id = target.id and user_id = current_user_id) then
    return target.id;
  end if;
  if target.status <> 'waiting' then raise exception 'This room is no longer accepting participants'; end if;
  if (select count(*) from public.room_participants where room_id = target.id) >= target.max_teams then
    raise exception 'This room has reached its participant capacity';
  end if;
  insert into public.room_participants(room_id, user_id) values(target.id, current_user_id);
  return target.id;
end;
$$;

insert into public.auction_team_budgets(room_id, team_id, initial_purse)
select t.room_id, t.id, r.team_purse
from public.teams t
join public.auction_rooms r on r.id = t.room_id
on conflict(room_id, team_id) do nothing;

create function public.ensure_auction_team_budget()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auction_team_budgets(room_id, team_id, initial_purse)
  select new.room_id, new.id, r.team_purse
  from public.auction_rooms r
  where r.id = new.room_id
  on conflict(room_id, team_id) do nothing;
  return new;
end;
$$;
create trigger teams_create_auction_budget
after insert on public.teams
for each row execute function public.ensure_auction_team_budget();

create function public.sync_auction_team_purses()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.team_purse <> old.team_purse then
    update public.auction_team_budgets
    set initial_purse = new.team_purse, updated_at = now()
    where room_id = new.id and spent = 0;
  end if;
  return new;
end;
$$;
create trigger rooms_sync_auction_team_purses
after update of team_purse on public.auction_rooms
for each row execute function public.sync_auction_team_purses();

create function public._upsert_player_format_stats(p_player_id uuid, p_format text, p_stats jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  batting jsonb := coalesce(p_stats->'batting', '{}'::jsonb);
  bowling jsonb := coalesce(p_stats->'bowling', '{}'::jsonb);
begin
  if p_format not in ('T20', 'ODI', 'Test') then
    raise exception 'Unsupported player format';
  end if;

  insert into public.player_format_stats(
    player_id, format, matches, batting_innings, runs, fours, sixes, highest_score, batting_average,
    strike_rate, centuries, half_centuries, bowling_innings, overs, wickets,
    bowling_average, economy_rate, best_bowling, catches, stumpings
  )
  values (
    p_player_id, p_format,
    nullif(p_stats->>'matches', '')::integer,
    nullif(p_stats->>'batting_innings', '')::integer,
    nullif(batting->>'runs', '')::bigint,
    nullif(batting->>'fours', '')::bigint,
    nullif(batting->>'sixes', '')::bigint,
    nullif(p_stats->>'highest_score', ''),
    nullif(batting->>'average', '')::numeric,
    nullif(batting->>'strike_rate', '')::numeric,
    coalesce(nullif(batting->>'hundreds', '')::integer, nullif(p_stats->>'centuries', '')::integer),
    coalesce(nullif(batting->>'fifties', '')::integer, nullif(p_stats->>'half_centuries', '')::integer),
    nullif(p_stats->>'bowling_innings', '')::integer,
    nullif(p_stats->>'overs', '')::numeric,
    nullif(bowling->>'wickets', '')::integer,
    nullif(bowling->>'average', '')::numeric,
    nullif(bowling->>'economy', '')::numeric,
    nullif(bowling->>'best', ''),
    nullif(p_stats->>'catches', '')::integer,
    nullif(p_stats->>'stumpings', '')::integer
  )
  on conflict(player_id, format) do update set
    matches = excluded.matches,
    batting_innings = excluded.batting_innings,
    runs = excluded.runs,
    fours = excluded.fours,
    sixes = excluded.sixes,
    highest_score = excluded.highest_score,
    batting_average = excluded.batting_average,
    strike_rate = excluded.strike_rate,
    centuries = excluded.centuries,
    half_centuries = excluded.half_centuries,
    bowling_innings = excluded.bowling_innings,
    overs = excluded.overs,
    wickets = excluded.wickets,
    bowling_average = excluded.bowling_average,
    economy_rate = excluded.economy_rate,
    best_bowling = excluded.best_bowling,
    catches = excluded.catches,
    stumpings = excluded.stumpings,
    updated_at = now();
end;
$$;

create function public.import_player_catalog(p_room_id uuid, p_players jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  player_id uuid;
  imported integer := 0;
  format_name text;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only this room host can import players';
  end if;
  if not exists(select 1 from public.auction_rooms where id = p_room_id and status = 'waiting') then
    raise exception 'Players can only be imported before the auction starts';
  end if;
  if coalesce(jsonb_typeof(p_players), '') <> 'array' then
    raise exception 'Player import must be a JSON array';
  end if;
  if jsonb_array_length(p_players) < 1 or jsonb_array_length(p_players) > 250 then
    raise exception 'Import between 1 and 250 players per request';
  end if;

  for item in select value from jsonb_array_elements(p_players)
  loop
    if nullif(trim(item->>'external_id'), '') is null or nullif(trim(item->>'name'), '') is null then
      raise exception 'Every imported player needs an external id and name';
    end if;
    insert into public.players(external_id, name, photo_search_name, photo_url, country, age, batting_hand, bowling_style, role, speciality, base_price)
    values(
      trim(item->>'external_id'), trim(item->>'name'), nullif(item->>'photo_search_name', ''), nullif(item->>'photo_url', ''),
      nullif(item->>'country', ''), nullif(item->>'age', '')::smallint,
      nullif(item->>'batting_hand', ''), nullif(item->>'bowling_style', ''),
      coalesce(nullif(item->>'role', ''), 'Batter'), nullif(item->>'speciality', ''),
      coalesce(nullif(item->>'base_price', '')::bigint, 500000)
    )
    on conflict(external_id) do update set
      name = excluded.name,
      photo_search_name = coalesce(excluded.photo_search_name, public.players.photo_search_name),
      photo_url = coalesce(excluded.photo_url, public.players.photo_url),
      country = excluded.country,
      age = coalesce(excluded.age, public.players.age),
      batting_hand = excluded.batting_hand,
      bowling_style = excluded.bowling_style,
      role = excluded.role,
      speciality = excluded.speciality,
      base_price = excluded.base_price,
      updated_at = now()
    returning id into player_id;

    if jsonb_typeof(item->'stats') = 'object' then
      for format_name in select jsonb_object_keys(item->'stats')
      loop
        perform public._upsert_player_format_stats(player_id, format_name, item->'stats'->format_name);
      end loop;
    end if;
    imported := imported + 1;
  end loop;
  return imported;
end;
$$;

create function public.save_custom_auction_player(p_room_id uuid, p_player jsonb, p_stats jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_player_id uuid;
  pool_id uuid;
  format_name text;
  room_purse bigint;
  next_order integer;
  v_base_price bigint;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only this room host can manage players';
  end if;
  select team_purse into room_purse from public.auction_rooms where id = p_room_id and status = 'waiting';
  if not found then raise exception 'Players can only be managed before the auction starts'; end if;
  if nullif(trim(p_player->>'name'), '') is null then raise exception 'Enter a player name'; end if;
  v_base_price := coalesce(nullif(p_player->>'base_price', '')::bigint, 500000);
  if v_base_price <= 0 or v_base_price > room_purse then
    raise exception 'Base price must be positive and no greater than the team purse';
  end if;

  if nullif(p_player->>'id', '') is not null then
    select id into v_player_id from public.players
    where id = (p_player->>'id')::uuid and created_by = auth.uid()
    for update;
    if not found then raise exception 'Only the creator can edit this custom player'; end if;
    update public.players set
      name = trim(p_player->>'name'),
      photo_url = nullif(p_player->>'photo_url', ''),
      country = nullif(p_player->>'country', ''),
      age = nullif(p_player->>'age', '')::smallint,
      batting_hand = nullif(p_player->>'batting_hand', ''),
      bowling_style = nullif(p_player->>'bowling_style', ''),
      role = coalesce(nullif(p_player->>'role', ''), 'Batter'),
      speciality = nullif(p_player->>'speciality', ''),
      base_price = v_base_price,
      updated_at = now()
    where id = v_player_id;
  else
    insert into public.players(name, photo_url, country, age, batting_hand, bowling_style, role, speciality, base_price, created_by)
    values(
      trim(p_player->>'name'), nullif(p_player->>'photo_url', ''), nullif(p_player->>'country', ''),
      nullif(p_player->>'age', '')::smallint, nullif(p_player->>'batting_hand', ''),
      nullif(p_player->>'bowling_style', ''), coalesce(nullif(p_player->>'role', ''), 'Batter'),
      nullif(p_player->>'speciality', ''), v_base_price,
      auth.uid()
    )
    returning id into v_player_id;
  end if;

  if jsonb_typeof(p_stats) = 'object' then
    for format_name in select jsonb_object_keys(p_stats)
    loop
      perform public._upsert_player_format_stats(v_player_id, format_name, p_stats->format_name);
    end loop;
  end if;

  select id into pool_id from public.auction_players
  where room_id = p_room_id and public.auction_players.player_id = v_player_id
  for update;
  if found then
    if (select status from public.auction_players where id = pool_id) = 'removed' then
      update public.auction_players set status = 'queued', base_price = v_base_price
      where id = pool_id;
    elsif (select status from public.auction_players where id = pool_id) <> 'queued' then
      raise exception 'A player cannot be edited after their auction begins';
    else
      update public.auction_players set base_price = v_base_price where id = pool_id;
    end if;
  else
    select coalesce(max(auction_order), 0) + 1 into next_order
    from public.auction_players where room_id = p_room_id;
    insert into public.auction_players(room_id, player_id, base_price, auction_order)
    values(p_room_id, v_player_id, v_base_price, next_order);
  end if;
  return v_player_id;
end;
$$;

create function public.add_auction_player(p_room_id uuid, p_player_id uuid, p_base_price bigint, p_auction_order integer default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  room_purse bigint;
  next_order integer;
  lot_id uuid;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only this room host can manage the auction list'; end if;
  select team_purse into room_purse from public.auction_rooms where id = p_room_id and status = 'waiting';
  if not found then raise exception 'The auction list is locked after the auction starts'; end if;
  if p_base_price <= 0 or p_base_price > room_purse then raise exception 'Base price must be positive and no greater than the team purse'; end if;
  select coalesce(max(auction_order), 0) + 1 into next_order from public.auction_players where room_id = p_room_id;
  insert into public.auction_players(room_id, player_id, base_price, auction_order)
  values(p_room_id, p_player_id, p_base_price, coalesce(p_auction_order, next_order))
  on conflict(room_id, player_id) do update set
    base_price = excluded.base_price,
    auction_order = excluded.auction_order,
    status = 'queued',
    sold_team_id = null,
    sold_price = null
  where public.auction_players.status = 'removed'
  returning id into lot_id;
  if not found then raise exception 'This player is already in the auction list'; end if;
  return lot_id;
end;
$$;

create function public.remove_auction_player(p_room_id uuid, p_auction_player_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only this room host can manage the auction list'; end if;
  if not exists(select 1 from public.auction_rooms where id = p_room_id and status = 'waiting') then raise exception 'The auction list is locked after the auction starts'; end if;
  update public.auction_players set status = 'removed'
  where id = p_auction_player_id and room_id = p_room_id and status = 'queued';
  if not found then raise exception 'Only queued players can be removed'; end if;
end;
$$;

create function public.reorder_auction_player(p_room_id uuid, p_auction_player_id uuid, p_new_order integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  old_order integer;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only this room host can manage the auction list'; end if;
  if not exists(select 1 from public.auction_rooms where id = p_room_id and status = 'waiting') then raise exception 'The auction list is locked after the auction starts'; end if;
  if p_new_order < 1 then raise exception 'Order must be at least one'; end if;
  select auction_order into old_order from public.auction_players
  where id = p_auction_player_id and room_id = p_room_id and status = 'queued' for update;
  if not found then raise exception 'Only queued players can be reordered'; end if;
  if p_new_order < old_order then
    update public.auction_players set auction_order = auction_order + 1
    where room_id = p_room_id and status = 'queued' and auction_order >= p_new_order and auction_order < old_order;
  elsif p_new_order > old_order then
    update public.auction_players set auction_order = auction_order - 1
    where room_id = p_room_id and status = 'queued' and auction_order > old_order and auction_order <= p_new_order;
  end if;
  update public.auction_players set auction_order = p_new_order
  where id = p_auction_player_id and room_id = p_room_id;
end;
$$;

create function public.start_auction(p_room_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  room_row public.auction_rooms%rowtype;
  first_lot public.auction_players%rowtype;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only the room host can start the auction'; end if;
  select * into room_row from public.auction_rooms where id = p_room_id for update;
  if not found or room_row.status <> 'waiting' then raise exception 'This room is not waiting to start'; end if;
  if not exists(select 1 from public.teams where room_id = p_room_id) then raise exception 'Create at least one team before starting'; end if;
  select * into first_lot from public.auction_players
  where room_id = p_room_id and status = 'queued'
  order by auction_order, created_at, id limit 1 for update;
  if not found then raise exception 'Add at least one player to the auction list before starting'; end if;

  update public.auction_players set status = 'live' where id = first_lot.id;
  insert into public.auction_state(room_id, current_player_id, current_bid, countdown_ends_at, status)
  values(p_room_id, first_lot.id, first_lot.base_price, clock_timestamp() + make_interval(secs => room_row.countdown_seconds), 'live')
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

create function public.place_auction_bid(p_room_id uuid, p_team_id uuid, p_expected_amount bigint, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  state_row public.auction_state%rowtype;
  room_row public.auction_rooms%rowtype;
  lot_row public.auction_players%rowtype;
  team_budget public.auction_team_budgets%rowtype;
  required_amount bigint;
  purchased_count integer;
  bid_id uuid;
begin
  if current_user_id is null or not public.is_room_member(p_room_id) then raise exception 'Join this room before bidding'; end if;
  if p_request_id is null then raise exception 'A bid request id is required'; end if;
  select * into state_row from public.auction_state where room_id = p_room_id for update;
  select id into bid_id from public.bids where request_id = p_request_id;
  if found then return bid_id; end if;
  if not found or state_row.status <> 'live' then raise exception 'Bidding is not open'; end if;
  if state_row.countdown_ends_at is null or state_row.countdown_ends_at <= clock_timestamp() then raise exception 'The bidding timer has expired'; end if;
  select * into room_row from public.auction_rooms where id = p_room_id;
  if room_row.status <> 'live' then raise exception 'This auction is not live'; end if;
  select * into lot_row from public.auction_players
  where id = state_row.current_player_id and room_id = p_room_id and status = 'live' for update;
  if not found then raise exception 'There is no active player'; end if;
  if not exists(select 1 from public.teams where id = p_team_id and room_id = p_room_id and owner_id = current_user_id) then
    raise exception 'You can only bid for your own team in this room';
  end if;
  if state_row.highest_bid_team_id = p_team_id then raise exception 'Your team already has the highest bid'; end if;

  required_amount := case
    when state_row.highest_bid_team_id is null then lot_row.base_price
    else state_row.current_bid + room_row.bid_increment
  end;
  if p_expected_amount is distinct from required_amount then
    raise exception 'The current bid changed. Refresh and try the updated amount';
  end if;

  select * into team_budget from public.auction_team_budgets
  where room_id = p_room_id and team_id = p_team_id for update;
  if not found then raise exception 'The team budget is unavailable'; end if;
  select count(*) into purchased_count from public.team_purchases where room_id = p_room_id and team_id = p_team_id;
  if purchased_count >= room_row.max_squad_size then raise exception 'Your squad is full'; end if;
  if team_budget.initial_purse - team_budget.spent < required_amount then raise exception 'Your team does not have enough budget for this bid'; end if;
  if team_budget.initial_purse - team_budget.spent - required_amount
    < greatest(0, room_row.min_squad_size - purchased_count - 1) * room_row.min_base_price then
    raise exception 'Keep enough budget to fill the minimum squad size';
  end if;

  insert into public.bids(room_id, auction_player_id, player_id, team_id, bidder_id, amount, request_id)
  values(p_room_id, lot_row.id, lot_row.player_id, p_team_id, current_user_id, required_amount, p_request_id)
  returning id into bid_id;
  update public.auction_state set
    current_bid = required_amount,
    highest_bid_team_id = p_team_id,
    countdown_ends_at = clock_timestamp() + make_interval(secs => room_row.countdown_seconds),
    updated_at = now()
  where room_id = p_room_id;
  return bid_id;
end;
$$;

create function public._settle_expired_auction(p_room_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  state_row public.auction_state%rowtype;
  lot_row public.auction_players%rowtype;
  budget_row public.auction_team_budgets%rowtype;
begin
  select * into state_row from public.auction_state where room_id = p_room_id for update;
  if not found or state_row.status <> 'live' or state_row.countdown_ends_at is null
    or state_row.countdown_ends_at > clock_timestamp() then
    return false;
  end if;
  select * into lot_row from public.auction_players
  where id = state_row.current_player_id and room_id = p_room_id and status = 'live' for update;
  if not found then return false; end if;

  if state_row.highest_bid_team_id is null then
    update public.auction_players set status = 'unsold' where id = lot_row.id;
  else
    select * into budget_row from public.auction_team_budgets
    where room_id = p_room_id and team_id = state_row.highest_bid_team_id for update;
    if not found or budget_row.initial_purse - budget_row.spent < state_row.current_bid then
      raise exception 'The winning team budget failed final validation';
    end if;
    update public.auction_team_budgets
    set spent = spent + state_row.current_bid, updated_at = now()
    where room_id = p_room_id and team_id = state_row.highest_bid_team_id;
    insert into public.team_purchases(room_id, team_id, auction_player_id, player_id, purchase_price)
    values(p_room_id, state_row.highest_bid_team_id, lot_row.id, lot_row.player_id, state_row.current_bid);
    update public.auction_players set
      status = 'sold', sold_team_id = state_row.highest_bid_team_id, sold_price = state_row.current_bid
    where id = lot_row.id;
  end if;

  update public.auction_state set
    status = 'ready', countdown_ends_at = null, paused_remaining_seconds = null, updated_at = now()
  where room_id = p_room_id;
  return true;
end;
$$;

create function public.settle_expired_auction(p_room_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then raise exception 'Join this room before settling an auction'; end if;
  return public._settle_expired_auction(p_room_id);
end;
$$;

create function public.settle_expired_auctions()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  room_row record;
  settled integer := 0;
begin
  for room_row in
    select room_id from public.auction_state
    where status = 'live' and countdown_ends_at <= clock_timestamp()
    order by countdown_ends_at
    for update skip locked
  loop
    if public._settle_expired_auction(room_row.room_id) then settled := settled + 1; end if;
  end loop;
  return settled;
end;
$$;

create function public.control_auction(p_room_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  room_row public.auction_rooms%rowtype;
  state_row public.auction_state%rowtype;
  next_lot public.auction_players%rowtype;
  has_queued boolean;
  has_unsold boolean;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only the room host can control the auction'; end if;
  select * into room_row from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Room not found'; end if;
  select * into state_row from public.auction_state where room_id = p_room_id for update;
  if not found then raise exception 'The auction has not started'; end if;

  if p_action = 'pause' then
    if state_row.status <> 'live' then raise exception 'Only a live auction can be paused'; end if;
    update public.auction_state set
      status = 'paused',
      paused_remaining_seconds = greatest(0, ceil(extract(epoch from (countdown_ends_at - clock_timestamp())))::integer),
      countdown_ends_at = null,
      updated_at = now()
    where room_id = p_room_id;
  elsif p_action = 'resume' then
    if state_row.status <> 'paused' then raise exception 'This auction is not paused'; end if;
    update public.auction_state set
      status = 'live',
      countdown_ends_at = clock_timestamp() + make_interval(secs => greatest(1, coalesce(paused_remaining_seconds, room_row.countdown_seconds))),
      paused_remaining_seconds = null,
      updated_at = now()
    where room_id = p_room_id;
  elsif p_action = 'mark_unsold' then
    if state_row.status <> 'live' or state_row.highest_bid_team_id is not null then
      raise exception 'A player can only be marked unsold when no team has bid';
    end if;
    update public.auction_players set status = 'unsold'
    where id = state_row.current_player_id and room_id = p_room_id and status = 'live';
    if not found then raise exception 'There is no active player to mark unsold'; end if;
    update public.auction_state set status = 'ready', countdown_ends_at = null, updated_at = now()
    where room_id = p_room_id;
  elsif p_action = 'next' or p_action = 'unsold_round' then
    if state_row.status <> 'ready' then raise exception 'Wait for the current player to finish before advancing'; end if;
    if state_row.current_player_id is not null and exists(
      select 1 from public.auction_players where id = state_row.current_player_id and status = 'live'
    ) then raise exception 'Settle the current player before advancing'; end if;
    if p_action = 'next' then
      select * into next_lot from public.auction_players
      where room_id = p_room_id and status = 'queued'
      order by auction_order, created_at, id limit 1 for update;
    else
      select * into next_lot from public.auction_players
      where room_id = p_room_id and status = 'unsold'
      order by auction_order, created_at, id limit 1 for update;
    end if;
    if not found and p_action = 'next' and exists(
      select 1 from public.auction_players where room_id = p_room_id and status = 'unsold'
    ) then
      update public.auction_state set current_player_id = null, current_bid = 0,
        highest_bid_team_id = null, countdown_ends_at = null, status = 'ready', updated_at = now()
      where room_id = p_room_id;
      return;
    end if;
    if not found then
      select exists(select 1 from public.auction_players where room_id = p_room_id and status = 'queued'),
             exists(select 1 from public.auction_players where room_id = p_room_id and status = 'unsold')
      into has_queued, has_unsold;
      if has_queued or has_unsold then raise exception 'Use the appropriate next or unsold-round action'; end if;
      update public.auction_state set current_player_id = null, current_bid = 0,
        highest_bid_team_id = null, countdown_ends_at = null, status = 'completed', updated_at = now()
      where room_id = p_room_id;
      update public.auction_rooms set status = 'completed' where id = p_room_id;
      return;
    end if;
    update public.auction_players set status = 'live', round_number = round_number + case when p_action = 'unsold_round' then 1 else 0 end
    where id = next_lot.id;
    update public.auction_state set current_player_id = next_lot.id, current_bid = next_lot.base_price,
      highest_bid_team_id = null, countdown_ends_at = clock_timestamp() + make_interval(secs => room_row.countdown_seconds),
      status = 'live', paused_remaining_seconds = null, updated_at = now()
    where room_id = p_room_id;
  elsif p_action = 'end' then
    update public.auction_players set status = 'unsold'
    where room_id = p_room_id and status in ('queued', 'live');
    update public.auction_state set status = 'completed', current_player_id = null, countdown_ends_at = null,
      paused_remaining_seconds = null, updated_at = now() where room_id = p_room_id;
    update public.auction_rooms set status = 'completed' where id = p_room_id;
  else
    raise exception 'Unknown auction action';
  end if;
end;
$$;

create function public.get_auction_server_time(p_room_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then raise exception 'Join this room to view auction time'; end if;
  return clock_timestamp();
end;
$$;

alter table public.players enable row level security;
alter table public.player_format_stats enable row level security;
alter table public.auction_players enable row level security;
alter table public.auction_state enable row level security;
alter table public.auction_team_budgets enable row level security;
alter table public.bids enable row level security;
alter table public.team_purchases enable row level security;

revoke all on public.players, public.player_format_stats, public.auction_players, public.auction_state,
  public.auction_team_budgets, public.bids, public.team_purchases from anon, authenticated;
grant select on public.players, public.player_format_stats, public.auction_players, public.auction_state,
  public.auction_team_budgets, public.bids, public.team_purchases to authenticated;

create policy "Authenticated users can browse player records" on public.players
for select to authenticated using (true);
create policy "Authenticated users can browse player format statistics" on public.player_format_stats
for select to authenticated using (true);
create policy "Room participants can view auction players" on public.auction_players
for select to authenticated using (public.is_room_member(room_id));
create policy "Room participants can view auction state" on public.auction_state
for select to authenticated using (public.is_room_member(room_id));
create policy "Room participants can view auction budgets" on public.auction_team_budgets
for select to authenticated using (public.is_room_member(room_id));
create policy "Room participants can view bids" on public.bids
for select to authenticated using (public.is_room_member(room_id));
create policy "Room participants can view purchases" on public.team_purchases
for select to authenticated using (public.is_room_member(room_id));

revoke all on function public._upsert_player_format_stats(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ensure_auction_team_budget() from public, anon, authenticated;
revoke all on function public.sync_auction_team_purses() from public, anon, authenticated;
revoke all on function public.import_player_catalog(uuid, jsonb) from public, anon;
revoke all on function public.save_custom_auction_player(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.add_auction_player(uuid, uuid, bigint, integer) from public, anon;
revoke all on function public.remove_auction_player(uuid, uuid) from public, anon;
revoke all on function public.reorder_auction_player(uuid, uuid, integer) from public, anon;
revoke all on function public.start_auction(uuid) from public, anon;
revoke all on function public.place_auction_bid(uuid, uuid, bigint, uuid) from public, anon;
revoke all on function public._settle_expired_auction(uuid) from public, anon, authenticated;
revoke all on function public.settle_expired_auction(uuid) from public, anon;
revoke all on function public.settle_expired_auctions() from public, anon, authenticated;
revoke all on function public.control_auction(uuid, text) from public, anon;
revoke all on function public.get_auction_server_time(uuid) from public, anon;
grant execute on function public.import_player_catalog(uuid, jsonb) to authenticated;
grant execute on function public.save_custom_auction_player(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.add_auction_player(uuid, uuid, bigint, integer) to authenticated;
grant execute on function public.remove_auction_player(uuid, uuid) to authenticated;
grant execute on function public.reorder_auction_player(uuid, uuid, integer) to authenticated;
grant execute on function public.start_auction(uuid) to authenticated;
grant execute on function public.place_auction_bid(uuid, uuid, bigint, uuid) to authenticated;
grant execute on function public.settle_expired_auction(uuid) to authenticated;
grant execute on function public.control_auction(uuid, text) to authenticated;
grant execute on function public.get_auction_server_time(uuid) to authenticated;
grant execute on function public.settle_expired_auctions() to service_role;

alter publication supabase_realtime add table public.players;
alter publication supabase_realtime add table public.player_format_stats;
alter publication supabase_realtime add table public.auction_players;
alter publication supabase_realtime add table public.auction_state;
alter publication supabase_realtime add table public.auction_team_budgets;
alter publication supabase_realtime add table public.bids;
alter publication supabase_realtime add table public.team_purchases;
