create table public.playing_xi_settings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null unique references public.auction_rooms(id) on delete cascade,
  deadline timestamptz,
  minimum_players integer not null default 11 check (minimum_players between 1 and 18),
  maximum_players integer not null default 11 check (maximum_players between 1 and 18),
  role_requirements jsonb not null default '{"min_batters":0,"min_bowling_options":0,"min_wicketkeepers":1,"max_overseas_players":null,"home_country":null,"allow_captain_wicketkeeper":true,"allow_vice_captain_wicketkeeper":true}'::jsonb,
  allow_post_submission_changes boolean not null default false,
  status text not null default 'closed' check (status in ('open', 'closed')),
  updated_at timestamptz not null default clock_timestamp(),
  constraint playing_xi_settings_player_range check (minimum_players <= maximum_players)
);

alter table public.player_format_stats
  add column data_source text check (data_source is null or char_length(data_source) <= 120),
  add column source_url text check (source_url is null or char_length(source_url) <= 500);

create table public.playing_xi_submissions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  submitted_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  submitted_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  unique (room_id, team_id)
);
create index playing_xi_submissions_room_idx on public.playing_xi_submissions(room_id, status, updated_at desc);

create table public.playing_xi_players (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.playing_xi_submissions(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete restrict,
  batting_position integer not null check (batting_position between 1 and 18),
  is_captain boolean not null default false,
  is_vice_captain boolean not null default false,
  is_wicketkeeper boolean not null default false,
  unique (submission_id, player_id),
  unique (submission_id, batting_position),
  constraint playing_xi_player_roles_distinct check (not (is_captain and is_vice_captain))
);
create unique index playing_xi_one_captain on public.playing_xi_players(submission_id) where is_captain;
create unique index playing_xi_one_vice_captain on public.playing_xi_players(submission_id) where is_vice_captain;
create unique index playing_xi_one_wicketkeeper on public.playing_xi_players(submission_id) where is_wicketkeeper;
create index playing_xi_players_player_idx on public.playing_xi_players(player_id);

create table public.playing_xi_audit (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('draft_saved', 'submitted', 'reopened')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index playing_xi_audit_room_idx on public.playing_xi_audit(room_id, created_at desc);

create table public.analysis_weights (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  match_format text not null check (match_format in ('T20', 'ODI', 'Test')),
  category text not null check (category in (
    'opening', 'middle_order', 'finishing', 'all_rounders', 'bowling_attack',
    'spin_bowling', 'pace_bowling', 'wicketkeeping', 'team_balance', 'squad_depth'
  )),
  weight numeric(5, 2) not null check (weight between 0 and 100),
  updated_at timestamptz not null default clock_timestamp(),
  unique (room_id, match_format, category)
);

create table public.team_analysis (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  match_format text not null check (match_format in ('T20', 'ODI', 'Test')),
  overall_score numeric(5, 2) not null check (overall_score between 0 and 100),
  batting_score numeric(5, 2) not null check (batting_score between 0 and 100),
  bowling_score numeric(5, 2) not null check (bowling_score between 0 and 100),
  all_rounder_score numeric(5, 2) not null check (all_rounder_score between 0 and 100),
  balance_score numeric(5, 2) not null check (balance_score between 0 and 100),
  analysis_data jsonb not null,
  scoring_version text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (room_id, team_id, match_format)
);
create index team_analysis_room_rank_idx on public.team_analysis(room_id, overall_score desc, updated_at desc);

create function public.initialize_playing_xi_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  format_name text;
  category_name text;
  category_weight numeric;
  category_weights jsonb;
begin
  insert into public.playing_xi_settings(room_id) values (new.id);
  for format_name, category_weights in
    select * from (values
      ('T20', '{"opening":13,"middle_order":13,"finishing":13,"all_rounders":13,"bowling_attack":15,"spin_bowling":7,"pace_bowling":7,"wicketkeeping":5,"team_balance":9,"squad_depth":5}'::jsonb),
      ('ODI', '{"opening":12,"middle_order":15,"finishing":13,"all_rounders":10,"bowling_attack":15,"spin_bowling":8,"pace_bowling":7,"wicketkeeping":5,"team_balance":10,"squad_depth":5}'::jsonb),
      ('Test', '{"opening":15,"middle_order":15,"finishing":10,"all_rounders":8,"bowling_attack":15,"spin_bowling":10,"pace_bowling":7,"wicketkeeping":5,"team_balance":10,"squad_depth":5}'::jsonb)
    ) defaults(format_name, category_weights)
  loop
    for category_name, category_weight in
      select key, value::numeric from jsonb_each_text(category_weights)
    loop
      insert into public.analysis_weights(room_id, match_format, category, weight)
      values (new.id, format_name, category_name, category_weight);
    end loop;
  end loop;
  return new;
end;
$$;
create trigger auction_rooms_initialize_playing_xi
after insert on public.auction_rooms
for each row execute function public.initialize_playing_xi_settings();

insert into public.playing_xi_settings(room_id)
select room.id from public.auction_rooms room
on conflict (room_id) do nothing;

insert into public.analysis_weights(room_id, match_format, category, weight)
select room.id, defaults.match_format, weights.category, weights.weight::numeric
from public.auction_rooms room
cross join (values
  ('T20', '{"opening":13,"middle_order":13,"finishing":13,"all_rounders":13,"bowling_attack":15,"spin_bowling":7,"pace_bowling":7,"wicketkeeping":5,"team_balance":9,"squad_depth":5}'::jsonb),
  ('ODI', '{"opening":12,"middle_order":15,"finishing":13,"all_rounders":10,"bowling_attack":15,"spin_bowling":8,"pace_bowling":7,"wicketkeeping":5,"team_balance":10,"squad_depth":5}'::jsonb),
  ('Test', '{"opening":15,"middle_order":15,"finishing":10,"all_rounders":8,"bowling_attack":15,"spin_bowling":10,"pace_bowling":7,"wicketkeeping":5,"team_balance":10,"squad_depth":5}'::jsonb)
) defaults(match_format, category_weights)
cross join lateral jsonb_each_text(defaults.category_weights) weights(category, weight)
on conflict (room_id, match_format, category) do nothing;

alter table public.playing_xi_settings enable row level security;
alter table public.playing_xi_submissions enable row level security;
alter table public.playing_xi_players enable row level security;
alter table public.playing_xi_audit enable row level security;
alter table public.analysis_weights enable row level security;
alter table public.team_analysis enable row level security;

create policy playing_xi_settings_room_read on public.playing_xi_settings for select to authenticated
  using (public.is_room_member(room_id));
create policy playing_xi_submissions_room_read on public.playing_xi_submissions for select to authenticated
  using (public.is_room_member(room_id));
create policy playing_xi_players_manager_or_host_read on public.playing_xi_players for select to authenticated
  using (
    public.is_room_host((select submission.room_id from public.playing_xi_submissions submission where submission.id = submission_id))
    or public.can_access_team((select submission.team_id from public.playing_xi_submissions submission where submission.id = submission_id))
  );
create policy playing_xi_audit_manager_or_host_read on public.playing_xi_audit for select to authenticated
  using (public.is_room_host(room_id) or public.can_access_team(team_id));
create policy analysis_weights_room_read on public.analysis_weights for select to authenticated
  using (public.is_room_member(room_id));
create policy team_analysis_room_read on public.team_analysis for select to authenticated
  using (public.is_room_member(room_id));

revoke all on public.playing_xi_settings, public.playing_xi_submissions, public.playing_xi_players,
  public.playing_xi_audit, public.analysis_weights, public.team_analysis from anon, authenticated;
grant select on public.playing_xi_settings, public.playing_xi_submissions, public.playing_xi_players,
  public.playing_xi_audit, public.analysis_weights, public.team_analysis to authenticated;

create function public.configure_playing_xi_settings(
  p_room_id uuid,
  p_deadline timestamptz,
  p_minimum_players integer,
  p_maximum_players integer,
  p_role_requirements jsonb,
  p_allow_post_submission_changes boolean,
  p_status text
)
returns void language plpgsql security definer set search_path = '' as $$
declare room_limit integer;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can configure Playing XI settings';
  end if;
  if p_status not in ('open', 'closed') or p_minimum_players < 1
    or p_maximum_players < p_minimum_players or p_maximum_players > 18 then
    raise exception 'Invalid Playing XI selection settings';
  end if;
  if jsonb_typeof(p_role_requirements) <> 'object' then
    raise exception 'Role requirements must be a JSON object';
  end if;
  select max_squad_size into room_limit from public.auction_rooms where id = p_room_id;
  if not found or p_maximum_players > room_limit then
    raise exception 'The maximum Playing XI size cannot exceed the room squad limit';
  end if;
  insert into public.playing_xi_settings(
    room_id, deadline, minimum_players, maximum_players, role_requirements,
    allow_post_submission_changes, status, updated_at
  ) values (
    p_room_id, p_deadline, p_minimum_players, p_maximum_players, p_role_requirements,
    p_allow_post_submission_changes, p_status, clock_timestamp()
  )
  on conflict (room_id) do update set
    deadline = excluded.deadline,
    minimum_players = excluded.minimum_players,
    maximum_players = excluded.maximum_players,
    role_requirements = excluded.role_requirements,
    allow_post_submission_changes = excluded.allow_post_submission_changes,
    status = excluded.status,
    updated_at = clock_timestamp();
end;
$$;

create function public.configure_analysis_weights(p_room_id uuid, p_format text, p_weights jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  weight_count integer;
  weight_total numeric;
  invalid_weight boolean;
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then
    raise exception 'Only the room host can configure analysis weights';
  end if;
  if p_format not in ('T20', 'ODI', 'Test') or jsonb_typeof(p_weights) <> 'object' then
    raise exception 'Invalid analysis weight configuration';
  end if;
  select count(*), coalesce(sum(value::numeric), 0),
    coalesce(bool_or(key not in (
      'opening', 'middle_order', 'finishing', 'all_rounders', 'bowling_attack',
      'spin_bowling', 'pace_bowling', 'wicketkeeping', 'team_balance', 'squad_depth'
    ) or value::numeric < 0 or value::numeric > 100), false)
  into weight_count, weight_total, invalid_weight
  from jsonb_each_text(p_weights);
  if weight_count <> 10 or weight_total <> 100 or invalid_weight then
    raise exception 'Provide all ten valid category weights; their total must be exactly 100';
  end if;
  delete from public.analysis_weights where room_id = p_room_id and match_format = p_format;
  insert into public.analysis_weights(room_id, match_format, category, weight)
    select p_room_id, p_format, key, value::numeric from jsonb_each_text(p_weights);
end;
$$;

create function public.save_playing_xi(
  p_room_id uuid,
  p_team_id uuid,
  p_player_ids uuid[],
  p_captain_id uuid,
  p_vice_captain_id uuid,
  p_wicketkeeper_id uuid,
  p_submit boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  team_row public.teams%rowtype;
  settings_row public.playing_xi_settings%rowtype;
  selected_batters integer;
  selected_bowling_options integer;
  selected_wicketkeepers integer;
  max_overseas integer;
  role_rules jsonb;
  submission_status text;
  previous_player_ids uuid[] := '{}'::uuid[];
  xi_submission_id uuid;
begin
  if actor is null or not public.is_room_member(p_room_id) then
    raise exception 'Join this room before saving a Playing XI';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_team_id::text, 1));
  select * into team_row from public.teams where id = p_team_id and room_id = p_room_id for update;
  if not found or not public.can_access_team(p_team_id) then
    raise exception 'Only this team owner or authorized manager can edit its Playing XI';
  end if;
  select * into settings_row from public.playing_xi_settings where room_id = p_room_id;
  if not found or settings_row.status <> 'open' then
    raise exception 'Playing XI selection is closed';
  end if;
  if exists (select 1 from public.trading_windows where room_id = p_room_id and status = 'open') then
    raise exception 'Close the trading window before selecting a Playing XI';
  end if;
  if coalesce((select trading_enabled from public.auction_rooms where id = p_room_id), false)
    and not exists (select 1 from public.trading_windows where room_id = p_room_id and status = 'closed') then
    raise exception 'Close the trading window before selecting a Playing XI';
  end if;
  if (select status from public.auction_rooms where id = p_room_id) is distinct from 'completed'
    or (select status from public.auction_state where room_id = p_room_id) is distinct from 'completed'
    or exists (select 1 from public.auction_players where room_id = p_room_id and status <> 'sold')
    or exists (select 1 from public.trade_proposals where room_id = p_room_id and status = 'pending') then
    raise exception 'Complete the auction and close all trading offers before selecting a Playing XI';
  end if;
  if settings_row.deadline is not null and settings_row.deadline <= clock_timestamp()
    and not settings_row.allow_post_submission_changes then
    raise exception 'The Playing XI submission deadline has passed';
  end if;
  if coalesce(cardinality(p_player_ids), 0) > settings_row.maximum_players
    or coalesce(cardinality(p_player_ids), 0) > 18
    or (select count(distinct player_id) from unnest(coalesce(p_player_ids, '{}'::uuid[])) as selected(player_id)) <> coalesce(cardinality(p_player_ids), 0) then
    raise exception 'The selected players exceed the allowed limit or contain duplicates';
  end if;
  if (p_captain_id is not null and p_captain_id = p_vice_captain_id)
    or (p_wicketkeeper_id is not null and p_wicketkeeper_id in (p_captain_id, p_vice_captain_id)
      and not coalesce((settings_row.role_requirements->>'allow_captain_wicketkeeper')::boolean, true)
      and p_wicketkeeper_id = p_captain_id)
    or (p_wicketkeeper_id is not null and p_wicketkeeper_id = p_vice_captain_id
      and not coalesce((settings_row.role_requirements->>'allow_vice_captain_wicketkeeper')::boolean, true)) then
    raise exception 'Captain, vice-captain and wicketkeeper assignments conflict with the room rules';
  end if;
  if (p_captain_id is not null and not (p_captain_id = any(coalesce(p_player_ids, '{}'::uuid[]))))
    or (p_vice_captain_id is not null and not (p_vice_captain_id = any(coalesce(p_player_ids, '{}'::uuid[]))))
    or (p_wicketkeeper_id is not null and not (p_wicketkeeper_id = any(coalesce(p_player_ids, '{}'::uuid[])))) then
    raise exception 'Captain, vice-captain and wicketkeeper must be selected players';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_player_ids, '{}'::uuid[])) as selected(player_id)
    where not exists (
      select 1 from public.team_purchases purchase
      where purchase.room_id = p_room_id and purchase.team_id = p_team_id and purchase.player_id = selected.player_id
    )
  ) then raise exception 'Only players currently owned by this team can be selected'; end if;

  if p_submit then
    if cardinality(coalesce(p_player_ids, '{}'::uuid[])) < settings_row.minimum_players
      or p_captain_id is null or p_vice_captain_id is null then
      raise exception 'Select the required number of players, a captain and a vice-captain before submitting';
    end if;
    role_rules := settings_row.role_requirements;
    select
      count(*) filter (where lower(player.role) in ('batter', 'batsman', 'wicketkeeper-batter', 'wicketkeeper')),
      count(*) filter (where lower(player.role) in ('bowler', 'all-rounder', 'allrounder') or lower(coalesce(player.speciality, '')) like '%bowler%'),
      count(*) filter (where replace(lower(player.role), ' ', '') like '%wicketkeeper%'
        or lower(player.role) like '%wicket-keeper%'
        or replace(lower(coalesce(player.speciality, '')), ' ', '') like '%wicketkeeper%'
        or lower(coalesce(player.speciality, '')) like '%wicket-keeper%'),
      count(*) filter (where nullif(trim(coalesce(role_rules->>'home_country', '')), '') is not null
        and (player.country is null or lower(player.country) <> lower(role_rules->>'home_country')))
    into selected_batters, selected_bowling_options, selected_wicketkeepers, max_overseas
    from public.players player where player.id = any(coalesce(p_player_ids, '{}'::uuid[]));
    if selected_batters < coalesce((role_rules->>'min_batters')::integer, 0)
      or selected_bowling_options < coalesce((role_rules->>'min_bowling_options')::integer, 0)
      or selected_wicketkeepers < coalesce((role_rules->>'min_wicketkeepers')::integer, 0) then
      raise exception 'The selected XI does not meet the configured role requirements';
    end if;
    if role_rules->>'max_overseas_players' is not null
      and nullif(trim(coalesce(role_rules->>'home_country', '')), '') is null then
      raise exception 'Set the home country to enforce an overseas player limit';
    end if;
    if role_rules->>'max_overseas_players' is not null
      and max_overseas > (role_rules->>'max_overseas_players')::integer then
      raise exception 'The selected XI exceeds the configured overseas player limit';
    end if;
    if coalesce((role_rules->>'min_wicketkeepers')::integer, 0) > 0 and p_wicketkeeper_id is null then
      raise exception 'Choose a wicketkeeper for the Playing XI';
    end if;
    if p_wicketkeeper_id is not null and not exists (
      select 1 from public.players keeper
      where keeper.id = p_wicketkeeper_id
        and (replace(lower(keeper.role), ' ', '') like '%wicketkeeper%'
          or lower(keeper.role) like '%wicket-keeper%'
          or replace(lower(coalesce(keeper.speciality, '')), ' ', '') like '%wicketkeeper%'
          or lower(coalesce(keeper.speciality, '')) like '%wicket-keeper%')
    ) then raise exception 'Choose a player with a wicketkeeping role'; end if;
  end if;

  select submission.id, submission.status into xi_submission_id, submission_status
  from public.playing_xi_submissions submission
  where submission.room_id = p_room_id and submission.team_id = p_team_id
  for update;
  if xi_submission_id is not null and submission_status = 'submitted'
    and not settings_row.allow_post_submission_changes then
    raise exception 'This Playing XI has already been submitted and is locked';
  end if;
  if xi_submission_id is null then
    insert into public.playing_xi_submissions(room_id, team_id, submitted_by, status, submitted_at)
    values (p_room_id, p_team_id, actor, case when p_submit then 'submitted' else 'draft' end,
      case when p_submit then clock_timestamp() else null end)
    returning id into xi_submission_id;
  else
    select coalesce(array_agg(player_id order by batting_position), '{}'::uuid[])
      into previous_player_ids
      from public.playing_xi_players where submission_id = xi_submission_id;
    update public.playing_xi_submissions
    set submitted_by = actor, status = case when p_submit then 'submitted' else 'draft' end,
      submitted_at = case when p_submit then clock_timestamp() else null end,
      updated_at = clock_timestamp()
    where id = xi_submission_id;
  end if;
  delete from public.playing_xi_players where submission_id = xi_submission_id;
  insert into public.playing_xi_players(
    submission_id, player_id, batting_position, is_captain, is_vice_captain, is_wicketkeeper
  )
  select xi_submission_id, selected.player_id, selected.ordinality::integer,
    selected.player_id = p_captain_id, selected.player_id = p_vice_captain_id, selected.player_id = p_wicketkeeper_id
  from unnest(coalesce(p_player_ids, '{}'::uuid[])) with ordinality as selected(player_id, ordinality);
  insert into public.playing_xi_audit(room_id, team_id, actor_id, action, details)
  values (p_room_id, p_team_id, actor, case when p_submit then 'submitted' else 'draft_saved' end,
    jsonb_build_object('previous_player_ids', previous_player_ids, 'player_ids', coalesce(p_player_ids, '{}'::uuid[]), 'submitted', p_submit));
  return xi_submission_id;
end;
$$;

revoke all on function public.initialize_playing_xi_settings() from public, anon, authenticated;
revoke all on function public.configure_playing_xi_settings(uuid, timestamptz, integer, integer, jsonb, boolean, text) from public, anon;
revoke all on function public.configure_analysis_weights(uuid, text, jsonb) from public, anon;
revoke all on function public.save_playing_xi(uuid, uuid, uuid[], uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.configure_playing_xi_settings(uuid, timestamptz, integer, integer, jsonb, boolean, text) to authenticated;
grant execute on function public.configure_analysis_weights(uuid, text, jsonb) to authenticated;
grant execute on function public.save_playing_xi(uuid, uuid, uuid[], uuid, uuid, uuid, boolean) to authenticated;

alter publication supabase_realtime add table public.playing_xi_submissions;
alter publication supabase_realtime add table public.team_analysis;
