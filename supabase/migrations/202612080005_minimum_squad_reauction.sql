alter table public.auction_state
  add column if not exists minimum_squad_reauction_started boolean not null default false;

alter table public.auction_players
  add column if not exists reauction_discount_percent smallint not null default 0,
  add column if not exists reauction_excluded_team_id uuid references public.teams(id) on delete set null,
  add column if not exists reauction_original_base_price bigint;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'auction_players_reauction_discount_percent_check'
      and conrelid = 'public.auction_players'::regclass
  ) then
    alter table public.auction_players
      add constraint auction_players_reauction_discount_percent_check
      check (reauction_discount_percent between 0 and 100);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'auction_players_reauction_original_base_price_check'
      and conrelid = 'public.auction_players'::regclass
  ) then
    alter table public.auction_players
      add constraint auction_players_reauction_original_base_price_check
      check (reauction_original_base_price is null or reauction_original_base_price > 0);
  end if;
end;
$$;

update public.auction_players
set reauction_original_base_price = base_price * 2
where reauction_discount_percent > 0
  and reauction_original_base_price is null;

create or replace function public._start_minimum_squad_reauction(p_room_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  returned_lot_ids uuid[];
begin
  select array_agg(ap.id order by ap.auction_order, ap.id)
  into returned_lot_ids
  from public.auction_players ap
  join public.team_purchases purchase
    on purchase.room_id = ap.room_id
    and purchase.auction_player_id = ap.id
  where ap.room_id = p_room_id
    and ap.status = 'sold'
    and ap.reauction_discount_percent = 0
    and purchase.team_id in (
      select team.id
      from public.teams team
      left join public.team_purchases team_purchase
        on team_purchase.room_id = p_room_id
        and team_purchase.team_id = team.id
      where team.room_id = p_room_id
      group by team.id
      having count(team_purchase.id) < 11
    );

  update public.auction_state
  set minimum_squad_reauction_started = true,
      current_player_id = null,
      current_bid = 0,
      highest_bid_team_id = null,
      countdown_ends_at = null,
      paused_remaining_seconds = null,
      status = 'ready',
      updated_at = now()
  where room_id = p_room_id;

  if coalesce(cardinality(returned_lot_ids), 0) = 0 then
    return false;
  end if;

  update public.auction_team_budgets budget
  set spent = budget.spent - returned.total_price,
      updated_at = now()
  from (
    select purchase.team_id, sum(purchase.purchase_price)::bigint as total_price
    from public.team_purchases purchase
    where purchase.room_id = p_room_id
      and purchase.auction_player_id = any(returned_lot_ids)
    group by purchase.team_id
  ) returned
  where budget.room_id = p_room_id
    and budget.team_id = returned.team_id;

  update public.auction_players
  set reauction_excluded_team_id = (
        select purchase.team_id
        from public.team_purchases purchase
        where purchase.room_id = p_room_id
          and purchase.auction_player_id = public.auction_players.id
      )
  where room_id = p_room_id
    and id = any(returned_lot_ids);

  delete from public.team_purchases
  where room_id = p_room_id
    and auction_player_id = any(returned_lot_ids);

  update public.auction_players
  set status = 'queued',
      reauction_original_base_price = base_price,
      base_price = greatest(1, (base_price + 1) / 2),
      sold_team_id = null,
      sold_price = null,
      round_number = round_number + 1,
      reauction_discount_percent = 50
  where room_id = p_room_id
    and id = any(returned_lot_ids);

  return true;
end;
$$;

revoke all on function public._start_minimum_squad_reauction(uuid) from public, anon, authenticated;

create or replace function public.place_auction_bid(
  p_room_id uuid,
  p_team_id uuid,
  p_expected_amount bigint,
  p_request_id uuid
)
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
  if current_user_id is null or not public.is_room_member(p_room_id) then
    raise exception 'Join this room before bidding';
  end if;
  if p_request_id is null then raise exception 'A bid request id is required'; end if;

  select * into state_row from public.auction_state where room_id = p_room_id for update;
  if not found then raise exception 'The auction has not started'; end if;

  select id into bid_id from public.bids where request_id = p_request_id;
  if found then return bid_id; end if;
  if state_row.status <> 'live' then raise exception 'Bidding is not open'; end if;
  if state_row.countdown_ends_at is null or state_row.countdown_ends_at <= clock_timestamp() then
    raise exception 'The bidding timer has expired';
  end if;

  select * into room_row from public.auction_rooms where id = p_room_id;
  if not found or room_row.status <> 'live' then raise exception 'This auction is not live'; end if;
  select * into lot_row from public.auction_players
  where id = state_row.current_player_id and room_id = p_room_id and status = 'live' for update;
  if not found then raise exception 'There is no active player'; end if;
  if not exists(
    select 1 from public.teams
    where id = p_team_id and room_id = p_room_id and owner_id = current_user_id
  ) then raise exception 'You can only bid for your own team in this room'; end if;
  if lot_row.reauction_discount_percent > 0
    and lot_row.reauction_excluded_team_id = p_team_id then
    raise exception using message = 'Your team cannot bid on this player in the 50% re-auction';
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
  select count(*) into purchased_count from public.team_purchases
  where room_id = p_room_id and team_id = p_team_id;
  if purchased_count >= room_row.max_squad_size then raise exception 'Your squad is full'; end if;
  if team_budget.initial_purse - team_budget.spent < required_amount then
    raise exception 'Your team does not have enough budget for this bid';
  end if;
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

create or replace function public.control_auction(p_room_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  room_row public.auction_rooms%rowtype;
  state_row public.auction_state%rowtype;
  next_lot public.auction_players%rowtype;
  has_queued boolean;
  has_unsold boolean;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can control the auction';
  end if;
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
      select 1 from public.auction_players
      where id = state_row.current_player_id and room_id = p_room_id and status = 'live'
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
      if not state_row.minimum_squad_reauction_started
        and public._start_minimum_squad_reauction(p_room_id) then
        return;
      end if;
      update public.auction_state set current_player_id = null, current_bid = 0,
        highest_bid_team_id = null, countdown_ends_at = null, status = 'completed', updated_at = now()
      where room_id = p_room_id;
      update public.auction_rooms set status = 'completed' where id = p_room_id;
      return;
    end if;

    if p_action = 'unsold_round' then
      update public.auction_players set status = 'queued', round_number = round_number + 1
      where id = next_lot.id and room_id = p_room_id and status = 'unsold';
    end if;
    update public.auction_state set current_player_id = next_lot.id, current_bid = next_lot.base_price,
      highest_bid_team_id = null, countdown_ends_at = null,
      status = 'ready', paused_remaining_seconds = null, updated_at = now()
    where room_id = p_room_id;
  elsif p_action = 'end' then
    update public.auction_players set status = 'unsold'
    where room_id = p_room_id and status in ('queued', 'live');
    if not state_row.minimum_squad_reauction_started
      and public._start_minimum_squad_reauction(p_room_id) then
      return;
    end if;
    update public.auction_state set status = 'completed', current_player_id = null, countdown_ends_at = null,
      paused_remaining_seconds = null, updated_at = now() where room_id = p_room_id;
    update public.auction_rooms set status = 'completed' where id = p_room_id;
  else
    raise exception 'Unknown auction action';
  end if;
end;
$$;
