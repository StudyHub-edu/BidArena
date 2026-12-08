create or replace function public.can_vote_for_room_teams(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  room_row public.auction_rooms%rowtype;
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then
    raise exception 'Join this auction before checking voting access';
  end if;

  select * into room_row
  from public.auction_rooms
  where id = p_room_id;
  if not found then
    raise exception 'Auction room not found';
  end if;

  perform public.expire_room_trade_proposals(p_room_id, false);

  if room_row.status <> 'completed'
    or not exists (
      select 1 from public.auction_state
      where room_id = p_room_id and status = 'completed'
    )
    or not exists (
      select 1 from public.auction_players
      where room_id = p_room_id
    )
    or exists (
      select 1 from public.auction_players
      where room_id = p_room_id and status <> 'sold'
    ) then
    return false;
  end if;

  if exists (
      select 1 from public.trading_windows
      where room_id = p_room_id and status = 'open'
    )
    or (room_row.trading_enabled and not exists (
      select 1 from public.trading_windows
      where room_id = p_room_id and status = 'closed'
    ))
    or exists (
      select 1 from public.trade_proposals
      where room_id = p_room_id and status = 'pending'
    ) then
    return false;
  end if;

  return exists (
    select 1
    from public.teams team
    join public.playing_xi_submissions submission
      on submission.room_id = team.room_id
      and submission.team_id = team.id
      and submission.status = 'submitted'
      and submission.submitted_at is not null
    where team.room_id = p_room_id
      and (
        team.owner_id = auth.uid()
        or exists (
          select 1 from public.team_members member
          where member.team_id = team.id and member.user_id = auth.uid()
        )
      )
      and exists (
        select 1 from public.playing_xi_players lineup
        where lineup.submission_id = submission.id and lineup.is_captain
      )
      and exists (
        select 1 from public.playing_xi_players lineup
        where lineup.submission_id = submission.id and lineup.is_wicketkeeper
      )
  );
end;
$$;

create or replace function public.get_room_team_votes(p_room_id uuid)
returns table (
  team_id uuid,
  team_name text,
  logo_url text,
  vote_count bigint,
  my_vote boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_vote_for_room_teams(p_room_id) then
    raise exception 'Complete the auction and trading, then submit your Playing XI with a captain and wicketkeeper before voting';
  end if;

  return query
  select team.id, team.team_name, team.logo_url,
    count(vote.participant_id)::bigint,
    coalesce(bool_or(vote.participant_id = auth.uid()), false)
  from public.teams team
  left join public.room_team_votes vote
    on vote.room_id = team.room_id and vote.team_id = team.id
  where team.room_id = p_room_id
  group by team.id, team.team_name, team.logo_url
  order by count(vote.participant_id) desc, team.team_name;
end;
$$;

create or replace function public.cast_room_team_vote(p_room_id uuid, p_team_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_vote_for_room_teams(p_room_id) then
    raise exception 'Complete the auction and trading, then submit your Playing XI with a captain and wicketkeeper before voting';
  end if;
  if not exists (
    select 1 from public.teams team
    where team.id = p_team_id and team.room_id = p_room_id
  ) then
    raise exception 'Choose a team in this auction';
  end if;

  insert into public.room_team_votes(room_id, participant_id, team_id)
  values (p_room_id, auth.uid(), p_team_id)
  on conflict (room_id, participant_id) do update
    set team_id = excluded.team_id, updated_at = clock_timestamp();
  return p_team_id;
end;
$$;

revoke all on function public.can_vote_for_room_teams(uuid) from public, anon;
revoke all on function public.get_room_team_votes(uuid) from public, anon;
revoke all on function public.cast_room_team_vote(uuid, uuid) from public, anon;
grant execute on function public.can_vote_for_room_teams(uuid) to authenticated;
grant execute on function public.get_room_team_votes(uuid) to authenticated;
grant execute on function public.cast_room_team_vote(uuid, uuid) to authenticated;
