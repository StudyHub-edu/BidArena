alter table public.auction_rooms
  add column trading_enabled boolean not null default true,
  add column trading_duration_minutes integer not null default 60
    check (trading_duration_minutes between 5 and 1440);

alter table public.auction_team_budgets
  add column trade_cash_balance bigint not null default 0;

create table public.trading_windows (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_by uuid not null references public.profiles(id) on delete restrict,
  opened_at timestamptz not null default clock_timestamp(),
  closes_at timestamptz not null,
  closed_at timestamptz,
  constraint trading_window_dates check (closes_at > opened_at)
);
create unique index trading_windows_one_open_per_room
  on public.trading_windows(room_id) where status = 'open';
create index trading_windows_room_history_idx on public.trading_windows(room_id, opened_at desc);

create table public.trade_proposals (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  trading_window_id uuid not null references public.trading_windows(id) on delete restrict,
  sender_team_id uuid not null references public.teams(id) on delete restrict,
  receiver_team_id uuid not null references public.teams(id) on delete restrict,
  created_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'countered', 'accepted', 'rejected', 'withdrawn', 'expired', 'cancelled')),
  cash_from_sender bigint not null default 0 check (cash_from_sender >= 0),
  cash_from_receiver bigint not null default 0 check (cash_from_receiver >= 0),
  message text not null default '' check (char_length(message) <= 500),
  parent_trade_id uuid references public.trade_proposals(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  constraint trade_proposals_distinct_teams check (sender_team_id <> receiver_team_id)
);
create index trade_proposals_sender_idx on public.trade_proposals(sender_team_id, status, created_at desc);
create index trade_proposals_receiver_idx on public.trade_proposals(receiver_team_id, status, created_at desc);
create index trade_proposals_room_idx on public.trade_proposals(room_id, created_at desc);
create index trade_proposals_parent_idx on public.trade_proposals(parent_trade_id) where parent_trade_id is not null;

create table public.trade_players (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid not null references public.trade_proposals(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete restrict,
  current_team_id uuid not null references public.teams(id) on delete restrict,
  direction text not null check (direction in ('sender_offers', 'receiver_offers')),
  original_purchase_price bigint not null check (original_purchase_price > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (trade_id, player_id)
);
create index trade_players_trade_idx on public.trade_players(trade_id, direction);
create index trade_players_player_idx on public.trade_players(player_id, trade_id);

create table public.trade_approvals (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid not null references public.trade_proposals(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete restrict,
  approved_by uuid not null references public.profiles(id) on delete restrict,
  decision text not null check (decision in ('approved', 'rejected')),
  decided_at timestamptz not null default clock_timestamp(),
  unique (trade_id, team_id)
);

create table public.trade_messages (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid not null references public.trade_proposals(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete restrict,
  message text not null check (char_length(trim(message)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);
create index trade_messages_history_idx on public.trade_messages(trade_id, created_at desc, id desc);

create table public.completed_trades (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  original_trade_id uuid not null unique references public.trade_proposals(id) on delete restrict,
  sender_team_id uuid not null references public.teams(id) on delete restrict,
  receiver_team_id uuid not null references public.teams(id) on delete restrict,
  completed_by uuid not null references public.profiles(id) on delete restrict,
  completed_at timestamptz not null default clock_timestamp(),
  final_transaction_data jsonb not null
);
create index completed_trades_room_history_idx on public.completed_trades(room_id, completed_at desc);

create table public.trade_audit_logs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  trade_id uuid references public.trade_proposals(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index trade_audit_room_history_idx on public.trade_audit_logs(room_id, created_at desc);

create table public.trade_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  trade_id uuid references public.trade_proposals(id) on delete cascade,
  kind text not null check (kind in ('proposal', 'counteroffer', 'accepted', 'rejected', 'withdrawn', 'expired', 'completed', 'window_opened', 'window_closed')),
  message text not null check (char_length(message) between 1 and 300),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz
);
create index trade_notifications_unread_idx on public.trade_notifications(user_id, created_at desc) where read_at is null;

create table public.trade_suspensions (
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  suspended_by uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  created_at timestamptz not null default clock_timestamp(),
  primary key (room_id, user_id)
);

create table public.trade_reports (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  trade_id uuid not null references public.trade_proposals(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  unique (trade_id, reporter_id)
);

create function public.is_trade_member(p_trade_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trade_proposals tp
    where tp.id = p_trade_id
      and (
        public.can_access_team(tp.sender_team_id)
        or public.can_access_team(tp.receiver_team_id)
      )
  )
$$;

create function public.notify_trade_team(p_trade_id uuid, p_team_id uuid, p_kind text, p_message text)
returns void language sql security definer set search_path = '' as $$
  insert into public.trade_notifications(user_id, room_id, trade_id, kind, message)
  select distinct team_user.user_id, tp.room_id, tp.id, p_kind, p_message
  from public.trade_proposals tp
  join public.teams t on t.id = p_team_id
  cross join lateral (
    select t.owner_id as user_id
    union
    select tm.user_id from public.team_members tm where tm.team_id = t.id
  ) as team_user
  where tp.id = p_trade_id
$$;

create function public.expire_room_trade_proposals(p_room_id uuid, p_force boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  expired_ids uuid[];
  expired_count integer;
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then
    raise exception 'Join this room before refreshing trade proposals';
  end if;
  if p_force and not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can expire all pending offers';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));
  update public.trading_windows
    set status = 'closed', closed_at = clock_timestamp()
    where room_id = p_room_id and status = 'open' and closes_at <= clock_timestamp();
  with expired as (
    update public.trade_proposals proposal
    set status = 'expired', updated_at = clock_timestamp()
    where proposal.room_id = p_room_id and proposal.status = 'pending'
      and (
        p_force
        or proposal.expires_at <= clock_timestamp()
        or not exists (
          select 1 from public.trading_windows window_row
          where window_row.id = proposal.trading_window_id
            and window_row.status = 'open'
            and window_row.closes_at > clock_timestamp()
        )
      )
    returning proposal.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]), count(*)::integer
    into expired_ids, expired_count from expired;
  if expired_count > 0 then
    insert into public.trade_audit_logs(room_id, trade_id, actor_id, action, details)
      select p_room_id, proposal.id, auth.uid(), 'proposal_expired',
        jsonb_build_object('reason', case when p_force then 'window_closed' else 'deadline_passed' end)
      from public.trade_proposals proposal where proposal.id = any(expired_ids);
    insert into public.trade_notifications(user_id, room_id, trade_id, kind, message)
      select distinct recipient.user_id, proposal.room_id, proposal.id, 'expired', 'A player trade offer expired.'
      from public.trade_proposals proposal
      join lateral (
        select team.owner_id as user_id from public.teams team where team.id = proposal.sender_team_id
        union
        select member.user_id from public.team_members member where member.team_id = proposal.sender_team_id
        union
        select team.owner_id as user_id from public.teams team where team.id = proposal.receiver_team_id
        union
        select member.user_id from public.team_members member where member.team_id = proposal.receiver_team_id
      ) recipient on true
      where proposal.id = any(expired_ids);
  end if;
  return expired_count;
end;
$$;

alter table public.trading_windows enable row level security;
alter table public.trade_proposals enable row level security;
alter table public.trade_players enable row level security;
alter table public.trade_approvals enable row level security;
alter table public.trade_messages enable row level security;
alter table public.completed_trades enable row level security;
alter table public.trade_audit_logs enable row level security;
alter table public.trade_notifications enable row level security;
alter table public.trade_suspensions enable row level security;
alter table public.trade_reports enable row level security;

create policy trading_windows_room_read on public.trading_windows for select to authenticated
  using (public.is_room_member(room_id));
create policy trade_proposals_party_or_host_read on public.trade_proposals for select to authenticated
  using (
    public.is_room_host(room_id)
    or public.can_access_team(sender_team_id)
    or public.can_access_team(receiver_team_id)
  );
create policy trade_players_party_or_host_read on public.trade_players for select to authenticated
  using (
    public.is_room_host((select room_id from public.trade_proposals where id = trade_id))
    or public.is_trade_member(trade_id)
  );
create policy trade_approvals_party_or_host_read on public.trade_approvals for select to authenticated
  using (
    public.is_room_host((select room_id from public.trade_proposals where id = trade_id))
    or public.is_trade_member(trade_id)
  );
create policy trade_messages_party_read on public.trade_messages for select to authenticated
  using (public.is_trade_member(trade_id));
create policy completed_trades_room_member_read on public.completed_trades for select to authenticated
  using (public.is_room_member(room_id));
create policy trade_audit_party_or_host_read on public.trade_audit_logs for select to authenticated
  using (
    public.is_room_host(room_id)
    or (trade_id is not null and public.is_trade_member(trade_id))
  );
create policy trade_notifications_owner_read on public.trade_notifications for select to authenticated
  using (user_id = auth.uid());
create policy trade_suspensions_host_or_self_read on public.trade_suspensions for select to authenticated
  using (public.is_room_host(room_id) or user_id = auth.uid());
create policy trade_reports_host_or_reporter_read on public.trade_reports for select to authenticated
  using (public.is_room_host(room_id) or reporter_id = auth.uid());
create policy trade_host_team_membership_read on public.team_members for select to authenticated
  using (exists (
    select 1 from public.teams team
    where team.id = team_id and public.is_room_host(team.room_id)
  ));

revoke all on public.trading_windows, public.trade_proposals, public.trade_players,
  public.trade_approvals, public.trade_messages, public.completed_trades,
  public.trade_audit_logs, public.trade_notifications, public.trade_suspensions,
  public.trade_reports from anon, authenticated;
grant select on public.trading_windows, public.trade_proposals, public.trade_players,
  public.trade_approvals, public.trade_messages, public.completed_trades,
  public.trade_audit_logs, public.trade_suspensions, public.trade_reports to authenticated;
grant select on public.trade_notifications to authenticated;

create function public.configure_room_trading(p_room_id uuid, p_enabled boolean, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can configure trading';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));
  if p_duration_minutes not between 5 and 1440 then
    raise exception 'Trading duration must be between 5 minutes and 24 hours';
  end if;
  update public.auction_rooms
  set trading_enabled = p_enabled, trading_duration_minutes = p_duration_minutes, updated_at = now()
  where id = p_room_id;
  if not found then raise exception 'Room not found'; end if;
  if not p_enabled then
    update public.trading_windows
    set status = 'closed', closed_at = clock_timestamp()
    where room_id = p_room_id and status = 'open';
    perform public.expire_room_trade_proposals(p_room_id, true);
  end if;
end;
$$;

create function public.manage_trading_window(p_room_id uuid, p_action text, p_duration_minutes integer default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  room_row public.auction_rooms%rowtype;
  active_window_id uuid;
  duration integer;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can manage the trading window';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));
  select * into room_row from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Room not found'; end if;

  if p_action = 'open' then
    update public.trading_windows
    set status = 'closed', closed_at = clock_timestamp()
    where room_id = p_room_id and status = 'open' and closes_at <= clock_timestamp();
    perform public.expire_room_trade_proposals(p_room_id, false);
    if not room_row.trading_enabled then raise exception 'Trading is disabled for this room'; end if;
    if room_row.status <> 'completed' or not exists (
      select 1 from public.auction_state where room_id = p_room_id and status = 'completed'
    ) or not exists (
      select 1 from public.auction_players where room_id = p_room_id
    ) or exists (
      select 1 from public.auction_players where room_id = p_room_id and status <> 'sold'
    ) then
      raise exception 'Sell every auction player before opening trading';
    end if;
    if (select count(*) from public.teams where room_id = p_room_id) < 2 then
      raise exception 'At least two teams are required for trading';
    end if;
    if exists (select 1 from public.trading_windows where room_id = p_room_id and status = 'open') then
      raise exception 'The trading window is already open';
    end if;
    duration := coalesce(p_duration_minutes, room_row.trading_duration_minutes);
    if duration not between 5 and 1440 then raise exception 'Trading duration must be between 5 minutes and 24 hours'; end if;
    insert into public.trading_windows(room_id, opened_by, closes_at)
      values (p_room_id, auth.uid(), clock_timestamp() + make_interval(mins => duration))
      returning id into active_window_id;
    insert into public.trade_audit_logs(room_id, actor_id, action, details)
      values (p_room_id, auth.uid(), 'window_opened', jsonb_build_object('duration_minutes', duration));
    insert into public.trade_notifications(user_id, room_id, kind, message)
      select rp.user_id, p_room_id, 'window_opened', 'The host opened the trading window.'
      from public.room_participants rp where rp.room_id = p_room_id;
    return active_window_id;
  elsif p_action = 'close' then
    update public.trading_windows
    set status = 'closed', closed_at = clock_timestamp()
    where room_id = p_room_id and status = 'open'
    returning id into active_window_id;
    if active_window_id is null then raise exception 'There is no open trading window'; end if;
    perform public.expire_room_trade_proposals(p_room_id, true);
    insert into public.trade_audit_logs(room_id, actor_id, action)
      values (p_room_id, auth.uid(), 'window_closed');
    insert into public.trade_notifications(user_id, room_id, kind, message)
      select rp.user_id, p_room_id, 'window_closed', 'The trading window is now closed.'
      from public.room_participants rp where rp.room_id = p_room_id;
    return active_window_id;
  else
    raise exception 'Unknown trading window action';
  end if;
end;
$$;

create function public.set_trade_suspension(p_room_id uuid, p_user_id uuid, p_suspended boolean, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can manage trading access';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));
  if not public.is_room_member(p_room_id) or not exists (
    select 1 from public.teams t where t.room_id = p_room_id and (
      t.owner_id = p_user_id or exists(select 1 from public.team_members tm where tm.team_id = t.id and tm.user_id = p_user_id)
    )
  ) then raise exception 'The selected user is not an authorized team member in this room'; end if;
  if p_suspended then
    if char_length(trim(coalesce(p_reason, ''))) not between 1 and 300 then
      raise exception 'Provide a reason between 1 and 300 characters';
    end if;
    insert into public.trade_suspensions(room_id, user_id, suspended_by, reason)
    values (p_room_id, p_user_id, auth.uid(), trim(p_reason))
    on conflict (room_id, user_id) do update set suspended_by = excluded.suspended_by, reason = excluded.reason, created_at = now();
  else
    delete from public.trade_suspensions where room_id = p_room_id and user_id = p_user_id;
  end if;
end;
$$;

create function public.create_trade_proposal(
  p_room_id uuid,
  p_sender_team_id uuid,
  p_receiver_team_id uuid,
  p_sender_player_ids uuid[],
  p_receiver_player_ids uuid[],
  p_cash_from_sender bigint default 0,
  p_cash_from_receiver bigint default 0,
  p_message text default '',
  p_parent_trade_id uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  active_window public.trading_windows%rowtype;
  sender_team public.teams%rowtype;
  receiver_team public.teams%rowtype;
  new_trade_id uuid;
  sender_available bigint;
  receiver_available bigint;
  sender_cash bigint := coalesce(p_cash_from_sender, 0);
  receiver_cash bigint := coalesce(p_cash_from_receiver, 0);
  sender_offer_count integer;
  receiver_offer_count integer;
begin
  if actor is null or not public.is_room_member(p_room_id) then raise exception 'Join this room before trading'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));
  select * into active_window from public.trading_windows
    where room_id = p_room_id and status = 'open' and closes_at > clock_timestamp()
    order by opened_at desc limit 1 for update;
  if not found then raise exception 'The trading window is closed'; end if;
  if exists (select 1 from public.trade_suspensions where room_id = p_room_id and user_id = actor) then
    raise exception 'Your trading access has been suspended by the room host';
  end if;
  select * into sender_team from public.teams where id = p_sender_team_id and room_id = p_room_id;
  select * into receiver_team from public.teams where id = p_receiver_team_id and room_id = p_room_id;
  if sender_team.id is null or receiver_team.id is null or sender_team.id = receiver_team.id then
    raise exception 'Choose two different teams in this room';
  end if;
  if not public.can_access_team(p_sender_team_id) then raise exception 'Only your authorized team members can send an offer'; end if;

  if p_parent_trade_id is not null then
    if not exists (
      select 1 from public.trade_proposals parent
      where parent.id = p_parent_trade_id and parent.room_id = p_room_id
        and parent.status = 'pending'
        and parent.sender_team_id = p_receiver_team_id
        and parent.receiver_team_id = p_sender_team_id
    ) or not public.can_access_team(p_sender_team_id) then
      raise exception 'This offer is no longer available to counter';
    end if;
  end if;

  if coalesce(cardinality(p_sender_player_ids), 0) not between 1 and 18
    or coalesce(cardinality(p_receiver_player_ids), 0) not between 1 and 18 then
    raise exception 'Choose at least one player from each team';
  end if;
  if (select count(distinct ids.player_id) from unnest(p_sender_player_ids) as ids(player_id)) <> cardinality(p_sender_player_ids)
    or (select count(distinct ids.player_id) from unnest(p_receiver_player_ids) as ids(player_id)) <> cardinality(p_receiver_player_ids)
    or exists(
      select 1
      from unnest(p_sender_player_ids) as sender_ids(player_id)
      join unnest(p_receiver_player_ids) as receiver_ids(player_id) using (player_id)
    ) then
    raise exception 'A player can only appear once in a proposal';
  end if;
  if coalesce(p_cash_from_sender, 0) < 0 or coalesce(p_cash_from_receiver, 0) < 0
    or coalesce(p_cash_from_sender, 0) > 1000000000000 or coalesce(p_cash_from_receiver, 0) > 1000000000000 then
    raise exception 'Cash amounts must be valid non-negative values';
  end if;
  if char_length(coalesce(p_message, '')) > 500 then raise exception 'Offer messages must be 500 characters or fewer'; end if;

  select count(*) into sender_offer_count from public.team_purchases
    where room_id = p_room_id and team_id = p_sender_team_id and player_id = any(p_sender_player_ids);
  select count(*) into receiver_offer_count from public.team_purchases
    where room_id = p_room_id and team_id = p_receiver_team_id and player_id = any(p_receiver_player_ids);
  if sender_offer_count <> cardinality(p_sender_player_ids) then raise exception 'One or more offered players are no longer owned by your team'; end if;
  if receiver_offer_count <> cardinality(p_receiver_player_ids) then raise exception 'One or more requested players are not owned by the receiving team'; end if;

  if exists (
    select 1 from public.trade_players tp
    join public.trade_proposals pending on pending.id = tp.trade_id
    where pending.room_id = p_room_id and pending.status = 'pending'
      and (tp.player_id = any(p_sender_player_ids) or tp.player_id = any(p_receiver_player_ids))
      and (p_parent_trade_id is null or pending.id <> p_parent_trade_id)
  ) then raise exception 'A selected player is already reserved by another pending offer'; end if;

  select initial_purse - spent + trade_cash_balance into sender_available
    from public.auction_team_budgets where room_id = p_room_id and team_id = p_sender_team_id for update;
  select initial_purse - spent + trade_cash_balance into receiver_available
    from public.auction_team_budgets where room_id = p_room_id and team_id = p_receiver_team_id for update;
  if sender_available is null or receiver_available is null then raise exception 'A team budget is unavailable'; end if;
  if sender_available - sender_cash + receiver_cash < 0
    or receiver_available + sender_cash - receiver_cash < 0 then
    raise exception 'The cash terms exceed a team''s available purse';
  end if;

  if p_parent_trade_id is not null then
    update public.trade_proposals set status = 'countered', updated_at = clock_timestamp()
      where id = p_parent_trade_id and status = 'pending';
  end if;
  insert into public.trade_proposals(
    room_id, trading_window_id, sender_team_id, receiver_team_id, created_by,
    cash_from_sender, cash_from_receiver, message, parent_trade_id, expires_at
  ) values (
    p_room_id, active_window.id, p_sender_team_id, p_receiver_team_id, actor,
    sender_cash, receiver_cash,
    trim(coalesce(p_message, '')), p_parent_trade_id, active_window.closes_at
  ) returning id into new_trade_id;

  insert into public.trade_players(trade_id, player_id, current_team_id, direction, original_purchase_price)
    select new_trade_id, tp.player_id, tp.team_id, 'sender_offers', tp.purchase_price
    from public.team_purchases tp
    where tp.room_id = p_room_id and tp.team_id = p_sender_team_id and tp.player_id = any(p_sender_player_ids);
  insert into public.trade_players(trade_id, player_id, current_team_id, direction, original_purchase_price)
    select new_trade_id, tp.player_id, tp.team_id, 'receiver_offers', tp.purchase_price
    from public.team_purchases tp
    where tp.room_id = p_room_id and tp.team_id = p_receiver_team_id and tp.player_id = any(p_receiver_player_ids);
  insert into public.trade_approvals(trade_id, team_id, approved_by, decision)
    values (new_trade_id, p_sender_team_id, actor, 'approved');
  insert into public.trade_audit_logs(room_id, trade_id, actor_id, action, details)
    values (p_room_id, new_trade_id, actor, case when p_parent_trade_id is null then 'proposal_created' else 'counteroffer_created' end,
      jsonb_build_object('sender_team_id', p_sender_team_id, 'receiver_team_id', p_receiver_team_id));
  perform public.notify_trade_team(new_trade_id, p_receiver_team_id,
    case when p_parent_trade_id is null then 'proposal' else 'counteroffer' end,
    case when p_parent_trade_id is null then 'You received a new player trade offer.' else 'You received a counteroffer.' end);
  return new_trade_id;
end;
$$;

create function public.respond_to_trade(p_trade_id uuid, p_action text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  offer public.trade_proposals%rowtype;
  room_row public.auction_rooms%rowtype;
  window_row public.trading_windows%rowtype;
  sender_budget public.auction_team_budgets%rowtype;
  receiver_budget public.auction_team_budgets%rowtype;
  sender_available bigint;
  receiver_available bigint;
  sender_count integer;
  receiver_count integer;
  sender_gives integer;
  receiver_gives integer;
  sender_after integer;
  receiver_after integer;
  players_snapshot jsonb;
  cash_delta bigint;
begin
  if actor is null then raise exception 'Sign in to respond to a trade'; end if;
  select * into offer from public.trade_proposals where id = p_trade_id;
  if not found then raise exception 'Trade offer not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(offer.room_id::text, 0));
  select * into offer from public.trade_proposals where id = p_trade_id for update;
  if offer.status <> 'pending' then raise exception 'This offer is no longer pending'; end if;
  if exists (select 1 from public.trade_suspensions where room_id = offer.room_id and user_id = actor) then
    raise exception 'Your trading access has been suspended by the room host';
  end if;
  if exists (select 1 from public.trade_suspensions where room_id = offer.room_id and user_id = offer.created_by) then
    raise exception 'The proposal creator has had their trading access suspended';
  end if;
  if p_action not in ('accept', 'reject', 'withdraw') then raise exception 'Unknown trade response'; end if;

  if p_action = 'withdraw' then
    if not public.can_access_team(offer.sender_team_id) then raise exception 'Only the sending team can withdraw this offer'; end if;
    update public.trade_proposals set status = 'withdrawn', updated_at = clock_timestamp() where id = p_trade_id;
    insert into public.trade_audit_logs(room_id, trade_id, actor_id, action)
      values (offer.room_id, p_trade_id, actor, 'proposal_withdrawn');
    perform public.notify_trade_team(p_trade_id, offer.receiver_team_id, 'withdrawn', 'A player trade offer was withdrawn.');
    return 'withdrawn';
  end if;
  if not public.can_access_team(offer.receiver_team_id) then raise exception 'Only the receiving team can respond to this offer'; end if;
  if p_action = 'reject' then
    update public.trade_proposals set status = 'rejected', updated_at = clock_timestamp() where id = p_trade_id;
    insert into public.trade_approvals(trade_id, team_id, approved_by, decision)
      values (p_trade_id, offer.receiver_team_id, actor, 'rejected')
      on conflict (trade_id, team_id) do update set approved_by = excluded.approved_by, decision = excluded.decision, decided_at = now();
    insert into public.trade_audit_logs(room_id, trade_id, actor_id, action)
      values (offer.room_id, p_trade_id, actor, 'proposal_rejected');
    perform public.notify_trade_team(p_trade_id, offer.sender_team_id, 'rejected', 'Your player trade offer was rejected.');
    return 'rejected';
  end if;

  select * into window_row from public.trading_windows
    where id = offer.trading_window_id and room_id = offer.room_id and status = 'open' and closes_at > clock_timestamp()
    for update;
  if not found or offer.expires_at <= clock_timestamp() then
    update public.trade_proposals set status = 'expired', updated_at = clock_timestamp() where id = p_trade_id;
    insert into public.trade_audit_logs(room_id, trade_id, actor_id, action)
      values (offer.room_id, p_trade_id, actor, 'proposal_expired');
    perform public.notify_trade_team(p_trade_id, offer.sender_team_id, 'expired', 'Your player trade offer expired.');
    return 'expired';
  end if;
  select * into room_row from public.auction_rooms where id = offer.room_id for update;
  if not found or not room_row.trading_enabled or room_row.status <> 'completed' or not exists (
    select 1 from public.auction_state where room_id = offer.room_id and status = 'completed'
  ) or not exists (
    select 1 from public.auction_players where room_id = offer.room_id
  ) or exists (
    select 1 from public.auction_players where room_id = offer.room_id and status <> 'sold'
  ) then raise exception 'Trading requires a completed auction'; end if;
  if not exists (select 1 from public.trade_approvals where trade_id = p_trade_id and team_id = offer.sender_team_id and decision = 'approved') then
    raise exception 'The sending team approval is missing';
  end if;
  if exists (
    select 1 from public.trade_players tp
    where tp.trade_id = p_trade_id
      and not exists (
        select 1 from public.team_purchases purchase
        where purchase.room_id = offer.room_id
          and purchase.player_id = tp.player_id
          and purchase.team_id = tp.current_team_id
      )
  ) then raise exception 'One or more players in this offer are no longer owned by the expected team'; end if;
  if exists (
    select 1 from public.trade_players tp
    join public.trade_proposals other on other.id = tp.trade_id
    where other.room_id = offer.room_id and other.status = 'pending' and other.id <> p_trade_id
      and tp.player_id in (select player_id from public.trade_players where trade_id = p_trade_id)
  ) then raise exception 'A player in this offer is reserved by another pending proposal'; end if;

  perform 1 from public.auction_team_budgets
    where room_id = offer.room_id and team_id in (offer.sender_team_id, offer.receiver_team_id)
    order by team_id for update;
  select * into sender_budget from public.auction_team_budgets where room_id = offer.room_id and team_id = offer.sender_team_id;
  select * into receiver_budget from public.auction_team_budgets where room_id = offer.room_id and team_id = offer.receiver_team_id;
  if sender_budget.team_id is null or receiver_budget.team_id is null then raise exception 'A team budget is unavailable'; end if;
  sender_available := sender_budget.initial_purse - sender_budget.spent + sender_budget.trade_cash_balance;
  receiver_available := receiver_budget.initial_purse - receiver_budget.spent + receiver_budget.trade_cash_balance;
  cash_delta := offer.cash_from_receiver - offer.cash_from_sender;
  if sender_available + cash_delta < 0 or receiver_available - cash_delta < 0 then
    raise exception 'The trade no longer fits the available team purses';
  end if;

  select count(*) into sender_count from public.team_purchases
    where room_id = offer.room_id and team_id = offer.sender_team_id;
  select count(*) into receiver_count from public.team_purchases
    where room_id = offer.room_id and team_id = offer.receiver_team_id;
  select count(*) into sender_gives from public.trade_players where trade_id = p_trade_id and direction = 'sender_offers';
  select count(*) into receiver_gives from public.trade_players where trade_id = p_trade_id and direction = 'receiver_offers';
  sender_after := sender_count - sender_gives + receiver_gives;
  receiver_after := receiver_count - receiver_gives + sender_gives;
  if sender_after < room_row.min_squad_size or sender_after > room_row.max_squad_size
    or receiver_after < room_row.min_squad_size or receiver_after > room_row.max_squad_size then
    raise exception 'This trade would violate the configured squad size limits';
  end if;

  update public.trade_approvals set approved_by = actor, decision = 'approved', decided_at = clock_timestamp()
    where trade_id = p_trade_id and team_id = offer.receiver_team_id;
  if not found then
    insert into public.trade_approvals(trade_id, team_id, approved_by, decision)
      values (p_trade_id, offer.receiver_team_id, actor, 'approved');
  end if;

  update public.auction_team_budgets
    set trade_cash_balance = trade_cash_balance + cash_delta, updated_at = clock_timestamp()
    where room_id = offer.room_id and team_id = offer.sender_team_id;
  update public.auction_team_budgets
    set trade_cash_balance = trade_cash_balance - cash_delta, updated_at = clock_timestamp()
    where room_id = offer.room_id and team_id = offer.receiver_team_id;
  update public.team_purchases purchase
    set team_id = offer.receiver_team_id
    where purchase.room_id = offer.room_id and purchase.team_id = offer.sender_team_id
      and purchase.player_id in (select player_id from public.trade_players where trade_id = p_trade_id and direction = 'sender_offers');
  update public.team_purchases purchase
    set team_id = offer.sender_team_id
    where purchase.room_id = offer.room_id and purchase.team_id = offer.receiver_team_id
      and purchase.player_id in (select player_id from public.trade_players where trade_id = p_trade_id and direction = 'receiver_offers');

  select jsonb_build_object(
    'sender_team_id', offer.sender_team_id,
    'receiver_team_id', offer.receiver_team_id,
    'cash_from_sender', offer.cash_from_sender,
    'cash_from_receiver', offer.cash_from_receiver,
    'sender_budget_before', sender_available,
    'receiver_budget_before', receiver_available,
    'sender_budget_after', sender_available + cash_delta,
    'receiver_budget_after', receiver_available - cash_delta,
    'sender_squad_before', sender_count,
    'receiver_squad_before', receiver_count,
    'sender_squad_after', sender_after,
    'receiver_squad_after', receiver_after,
    'sender_gives', coalesce((
      select jsonb_agg(jsonb_build_object('player_id', tp.player_id, 'name', p.name, 'purchase_price', tp.original_purchase_price))
      from public.trade_players tp join public.players p on p.id = tp.player_id
      where tp.trade_id = p_trade_id and tp.direction = 'sender_offers'
    ), '[]'::jsonb),
    'receiver_gives', coalesce((
      select jsonb_agg(jsonb_build_object('player_id', tp.player_id, 'name', p.name, 'purchase_price', tp.original_purchase_price))
      from public.trade_players tp join public.players p on p.id = tp.player_id
      where tp.trade_id = p_trade_id and tp.direction = 'receiver_offers'
    ), '[]'::jsonb)
  ) into players_snapshot;
  update public.trade_proposals set status = 'accepted', updated_at = clock_timestamp() where id = p_trade_id;
  insert into public.completed_trades(room_id, original_trade_id, sender_team_id, receiver_team_id, completed_by, final_transaction_data)
    values (offer.room_id, p_trade_id, offer.sender_team_id, offer.receiver_team_id, actor, players_snapshot);
  insert into public.trade_audit_logs(room_id, trade_id, actor_id, action, details)
    values (offer.room_id, p_trade_id, actor, 'trade_completed', players_snapshot);
  perform public.notify_trade_team(p_trade_id, offer.sender_team_id, 'completed', 'Your player trade was completed.');
  perform public.notify_trade_team(p_trade_id, offer.receiver_team_id, 'completed', 'Your player trade was completed.');
  return 'accepted';
end;
$$;

create function public.send_trade_message(p_trade_id uuid, p_message text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  offer public.trade_proposals%rowtype;
  new_message_id uuid;
  clean_message text := trim(coalesce(p_message, ''));
begin
  if auth.uid() is null or not public.is_trade_member(p_trade_id) then raise exception 'You cannot access this trade conversation'; end if;
  if exists (
    select 1 from public.trade_suspensions suspension
    join public.trade_proposals tp on tp.room_id = suspension.room_id
    where tp.id = p_trade_id and suspension.user_id = auth.uid()
  ) then raise exception 'Your trading access has been suspended'; end if;
  if char_length(clean_message) not between 1 and 1000 then raise exception 'Messages must contain between 1 and 1000 characters'; end if;
  select * into offer from public.trade_proposals where id = p_trade_id;
  if not found then raise exception 'Trade proposal not found'; end if;
  insert into public.trade_messages(trade_id, sender_id, message)
    values (p_trade_id, auth.uid(), clean_message) returning id into new_message_id;
  insert into public.trade_audit_logs(room_id, trade_id, actor_id, action)
    values (offer.room_id, p_trade_id, auth.uid(), 'message_sent');
  return new_message_id;
end;
$$;

create function public.report_trade(p_trade_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  offer public.trade_proposals%rowtype;
  report_id uuid;
begin
  if auth.uid() is null or not public.is_trade_member(p_trade_id) then raise exception 'You cannot report this trade'; end if;
  if char_length(trim(coalesce(p_reason, ''))) not between 1 and 500 then raise exception 'Provide a report reason'; end if;
  select * into offer from public.trade_proposals where id = p_trade_id;
  insert into public.trade_reports(room_id, trade_id, reporter_id, reason)
    values (offer.room_id, p_trade_id, auth.uid(), trim(p_reason))
    returning id into report_id;
  return report_id;
end;
$$;

create function public.review_trade_report(p_report_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare report_room_id uuid;
begin
  select room_id into report_room_id from public.trade_reports where id = p_report_id;
  if not found or auth.uid() is null or not public.is_room_host(report_room_id) then
    raise exception 'Only the room host can review this trade report';
  end if;
  update public.trade_reports set reviewed_by = auth.uid(), reviewed_at = clock_timestamp()
    where id = p_report_id and reviewed_at is null;
end;
$$;

create function public.mark_trade_notification_read(p_notification_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to update notifications'; end if;
  update public.trade_notifications set read_at = clock_timestamp()
    where id = p_notification_id and user_id = auth.uid() and read_at is null;
end;
$$;

revoke all on function public.is_trade_member(uuid) from public, anon;
revoke all on function public.notify_trade_team(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.expire_room_trade_proposals(uuid, boolean) from public, anon;
revoke all on function public.configure_room_trading(uuid, boolean, integer) from public, anon;
revoke all on function public.manage_trading_window(uuid, text, integer) from public, anon;
revoke all on function public.set_trade_suspension(uuid, uuid, boolean, text) from public, anon;
revoke all on function public.create_trade_proposal(uuid, uuid, uuid, uuid[], uuid[], bigint, bigint, text, uuid) from public, anon;
revoke all on function public.respond_to_trade(uuid, text) from public, anon;
revoke all on function public.send_trade_message(uuid, text) from public, anon;
revoke all on function public.report_trade(uuid, text) from public, anon;
revoke all on function public.review_trade_report(uuid) from public, anon;
revoke all on function public.mark_trade_notification_read(uuid) from public, anon;
grant execute on function public.is_trade_member(uuid) to authenticated;
grant execute on function public.expire_room_trade_proposals(uuid, boolean) to authenticated;
grant execute on function public.configure_room_trading(uuid, boolean, integer) to authenticated;
grant execute on function public.manage_trading_window(uuid, text, integer) to authenticated;
grant execute on function public.set_trade_suspension(uuid, uuid, boolean, text) to authenticated;
grant execute on function public.create_trade_proposal(uuid, uuid, uuid, uuid[], uuid[], bigint, bigint, text, uuid) to authenticated;
grant execute on function public.respond_to_trade(uuid, text) to authenticated;
grant execute on function public.send_trade_message(uuid, text) to authenticated;
grant execute on function public.report_trade(uuid, text) to authenticated;
grant execute on function public.review_trade_report(uuid) to authenticated;
grant execute on function public.mark_trade_notification_read(uuid) to authenticated;

alter publication supabase_realtime add table public.trading_windows;
alter publication supabase_realtime add table public.trade_proposals;
alter publication supabase_realtime add table public.trade_approvals;
alter publication supabase_realtime add table public.trade_messages;
alter publication supabase_realtime add table public.completed_trades;
alter publication supabase_realtime add table public.trade_notifications;
alter publication supabase_realtime add table public.trade_audit_logs;
