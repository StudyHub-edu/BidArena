create table public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create table public.room_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  message text not null check (char_length(message) between 1 and 1000),
  message_type text not null default 'user' check (message_type in ('user', 'system')),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint room_message_sender_type check (
    (message_type = 'user' and sender_id is not null)
    or (message_type = 'system' and sender_id is null)
  )
);
create index room_messages_history_idx on public.room_messages(room_id, created_at desc, id desc);
create index room_messages_sender_idx on public.room_messages(sender_id, created_at desc) where sender_id is not null;

create table public.team_messages (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete restrict,
  message text not null check (char_length(message) between 1 and 1000),
  message_type text not null default 'user' check (message_type = 'user'),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
create index team_messages_history_idx on public.team_messages(team_id, created_at desc, id desc);

create table public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.auction_rooms(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,
  room_message_id uuid references public.room_messages(id) on delete cascade,
  team_message_id uuid references public.team_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reaction text not null check (reaction in ('👍', '❤️', '😂', '👏', '🔥', '🏏', '😀')),
  created_at timestamptz not null default now(),
  constraint message_reaction_single_target check (
    (room_id is not null and room_message_id is not null and team_id is null and team_message_id is null)
    or (team_id is not null and team_message_id is not null and room_id is null and room_message_id is null)
  )
);
create unique index room_message_reaction_unique on public.message_reactions(room_message_id, user_id, reaction)
  where room_message_id is not null;
create unique index team_message_reaction_unique on public.message_reactions(team_message_id, user_id, reaction)
  where team_message_id is not null;
create index message_reactions_room_idx on public.message_reactions(room_message_id) where room_message_id is not null;
create index message_reactions_team_idx on public.message_reactions(team_message_id) where team_message_id is not null;
create index message_reactions_room_scope_idx on public.message_reactions(room_id, created_at desc) where room_id is not null;
create index message_reactions_team_scope_idx on public.message_reactions(team_id, created_at desc) where team_id is not null;

create table public.chat_read_state (
  user_id uuid not null references public.profiles(id) on delete cascade,
  channel_type text not null check (channel_type in ('room', 'team')),
  channel_id uuid not null,
  last_read_at timestamptz not null default now(),
  primary key (user_id, channel_type, channel_id)
);

create table public.chat_restrictions (
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  moderator_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index chat_restrictions_expiry_idx on public.chat_restrictions(expires_at);

create table public.chat_message_reports (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  room_message_id uuid not null references public.room_messages(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  unique (room_message_id, reporter_id)
);
create index chat_message_reports_room_idx on public.chat_message_reports(room_id, created_at desc);

create table public.chat_moderation_logs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  moderator_id uuid not null references public.profiles(id) on delete restrict,
  target_user_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('delete_room_message', 'restrict_chat', 'restore_chat', 'mute_room_voice_participant', 'mute_team_voice_participant', 'remove_room_voice_participant', 'remove_team_voice_participant')),
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index chat_moderation_logs_room_idx on public.chat_moderation_logs(room_id, created_at desc);

create function public.can_access_team(p_team_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.teams t
    where t.id = p_team_id
      and (
        t.owner_id = auth.uid()
        or exists (
          select 1 from public.team_members tm
          where tm.team_id = t.id and tm.user_id = auth.uid()
        )
      )
      and public.is_room_member(t.room_id)
  )
$$;

create function public.assert_chat_rate_limit(p_room_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  recent_messages integer;
begin
  if current_user_id is null then raise exception 'Sign in to send messages'; end if;
  perform pg_advisory_xact_lock(hashtextextended(current_user_id::text, 0));
  select
    (select count(*) from public.room_messages
      where sender_id = current_user_id and created_at > now() - interval '10 seconds')
    +
    (select count(*) from public.team_messages
      where sender_id = current_user_id and created_at > now() - interval '10 seconds')
  into recent_messages;
  if recent_messages >= 6 then raise exception 'You are sending messages too quickly. Wait a few seconds and try again.'; end if;
  if exists (
    select 1 from public.chat_restrictions
    where room_id = p_room_id and user_id = current_user_id and expires_at > now()
  ) then raise exception 'Your chat access is temporarily restricted in this room'; end if;
end;
$$;

create function public.send_room_message(p_room_id uuid, p_message text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  cleaned_message text := trim(coalesce(p_message, ''));
  message_id uuid;
begin
  if auth.uid() is null or not public.is_room_member(p_room_id) then
    raise exception 'Join this room before sending messages';
  end if;
  if char_length(cleaned_message) not between 1 and 1000 then
    raise exception 'Messages must contain between 1 and 1000 characters';
  end if;
  perform public.assert_chat_rate_limit(p_room_id);
  insert into public.room_messages(room_id, sender_id, message)
  values (p_room_id, auth.uid(), cleaned_message)
  returning id into message_id;
  return message_id;
end;
$$;

create function public.send_team_message(p_team_id uuid, p_message text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  cleaned_message text := trim(coalesce(p_message, ''));
  team_room_id uuid;
  message_id uuid;
begin
  if auth.uid() is null or not public.can_access_team(p_team_id) then
    raise exception 'Only this team owner and its authorized members can use team chat';
  end if;
  if char_length(cleaned_message) not between 1 and 1000 then
    raise exception 'Messages must contain between 1 and 1000 characters';
  end if;
  select room_id into team_room_id from public.teams where id = p_team_id;
  if not found then raise exception 'Team not found'; end if;
  perform public.assert_chat_rate_limit(team_room_id);
  insert into public.team_messages(team_id, sender_id, message)
  values (p_team_id, auth.uid(), cleaned_message)
  returning id into message_id;
  return message_id;
end;
$$;

create function public.mark_chat_read(p_channel_type text, p_channel_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  read_at timestamptz := clock_timestamp();
begin
  if auth.uid() is null then raise exception 'Sign in to update chat read state'; end if;
  if p_channel_type = 'room' then
    if not public.is_room_member(p_channel_id) then raise exception 'Join this room to read its chat'; end if;
  elsif p_channel_type = 'team' then
    if not public.can_access_team(p_channel_id) then raise exception 'You cannot read this team chat'; end if;
  else
    raise exception 'Unknown chat channel';
  end if;
  insert into public.chat_read_state(user_id, channel_type, channel_id, last_read_at)
  values (auth.uid(), p_channel_type, p_channel_id, read_at)
  on conflict(user_id, channel_type, channel_id) do update set last_read_at = excluded.last_read_at;
  return read_at;
end;
$$;

create function public.toggle_message_reaction(
  p_channel_type text,
  p_message_id uuid,
  p_reaction text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  cleaned_reaction text := trim(coalesce(p_reaction, ''));
  room_id_for_message uuid;
  team_id_for_message uuid;
  existing_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to react to messages'; end if;
  if char_length(cleaned_reaction) not between 1 and 16 then raise exception 'Invalid reaction'; end if;

  if p_channel_type = 'room' then
    select room_id into room_id_for_message from public.room_messages where id = p_message_id and message_type = 'user';
    if not found or not public.is_room_member(room_id_for_message) then raise exception 'Room message not found'; end if;
  elsif p_channel_type = 'team' then
    select team_id into team_id_for_message from public.team_messages where id = p_message_id;
    if not found or not public.can_access_team(team_id_for_message) then raise exception 'Team message not found'; end if;
  else
    raise exception 'Unknown chat channel';
  end if;

  if p_channel_type = 'room' then
    select id into existing_id from public.message_reactions
      where room_message_id = p_message_id and user_id = auth.uid() and reaction = cleaned_reaction;
  else
    select id into existing_id from public.message_reactions
      where team_message_id = p_message_id and user_id = auth.uid() and reaction = cleaned_reaction;
  end if;
  if existing_id is not null then
    delete from public.message_reactions where id = existing_id;
    return false;
  end if;
  insert into public.message_reactions(room_id, team_id, room_message_id, team_message_id, user_id, reaction)
  values (
    room_id_for_message,
    team_id_for_message,
    case when p_channel_type = 'room' then p_message_id end,
    case when p_channel_type = 'team' then p_message_id end,
    auth.uid(),
    cleaned_reaction
  );
  return true;
end;
$$;

create function public.add_team_member(p_team_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  team_row public.teams%rowtype;
begin
  select * into team_row from public.teams where id = p_team_id for update;
  if not found or team_row.owner_id <> auth.uid() then raise exception 'Only the team owner can add team members'; end if;
  if not exists(
    select 1 from public.room_participants
    where room_id = team_row.room_id and user_id = p_user_id
  ) then raise exception 'Team members must already belong to this room'; end if;
  if team_row.owner_id = p_user_id then raise exception 'The team owner is already a team member'; end if;
  if exists(select 1 from public.teams where room_id = team_row.room_id and owner_id = p_user_id) then
    raise exception 'This participant already owns a team in this room';
  end if;
  insert into public.team_members(team_id, user_id, added_by)
  values (p_team_id, p_user_id, auth.uid())
  on conflict(team_id, user_id) do nothing;
end;
$$;

create function public.remove_team_member(p_team_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.teams where id = p_team_id and owner_id = auth.uid()) then
    raise exception 'Only the team owner can remove team members';
  end if;
  delete from public.team_members where team_id = p_team_id and user_id = p_user_id;
end;
$$;

create function public.delete_room_message(p_message_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  message_row public.room_messages%rowtype;
  cleaned_reason text := trim(coalesce(p_reason, ''));
begin
  select * into message_row from public.room_messages where id = p_message_id for update;
  if not found or message_row.message_type <> 'user' then raise exception 'Room message not found'; end if;
  if not public.is_room_host(message_row.room_id) then raise exception 'Only the room host can moderate room chat'; end if;
  if char_length(cleaned_reason) not between 1 and 300 then raise exception 'Enter a moderation reason'; end if;
  update public.room_messages set message = 'Message removed by a moderator', deleted_at = now()
  where id = p_message_id;
  insert into public.chat_moderation_logs(room_id, moderator_id, target_user_id, action, reason)
  values (message_row.room_id, auth.uid(), message_row.sender_id, 'delete_room_message', cleaned_reason);
end;
$$;

create function public.set_chat_restriction(
  p_room_id uuid,
  p_user_id uuid,
  p_duration_minutes integer,
  p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  cleaned_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_room_host(p_room_id) then raise exception 'Only the room host can restrict room chat'; end if;
  if p_user_id = auth.uid() then raise exception 'You cannot restrict your own account'; end if;
  if not exists(
    select 1 from public.room_participants where room_id = p_room_id and user_id = p_user_id
  ) then raise exception 'Target must be a room participant'; end if;
  if p_duration_minutes not between 1 and 10080 then raise exception 'Choose a restriction from 1 minute to 7 days'; end if;
  if char_length(cleaned_reason) not between 1 and 300 then raise exception 'Enter a moderation reason'; end if;
  insert into public.chat_restrictions(room_id, user_id, moderator_id, reason, expires_at)
  values (p_room_id, p_user_id, auth.uid(), cleaned_reason, now() + make_interval(mins => p_duration_minutes))
  on conflict(room_id, user_id) do update set moderator_id = excluded.moderator_id,
    reason = excluded.reason, expires_at = excluded.expires_at, created_at = now();
  insert into public.chat_moderation_logs(room_id, moderator_id, target_user_id, action, reason)
  values (p_room_id, auth.uid(), p_user_id, 'restrict_chat', cleaned_reason);
end;
$$;

create function public.restore_chat_access(p_room_id uuid, p_user_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  cleaned_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_room_host(p_room_id) then raise exception 'Only the room host can restore room chat'; end if;
  if char_length(cleaned_reason) not between 1 and 300 then raise exception 'Enter a moderation reason'; end if;
  delete from public.chat_restrictions where room_id = p_room_id and user_id = p_user_id;
  insert into public.chat_moderation_logs(room_id, moderator_id, target_user_id, action, reason)
  values (p_room_id, auth.uid(), p_user_id, 'restore_chat', cleaned_reason);
end;
$$;

create function public.report_room_message(p_message_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  message_row public.room_messages%rowtype;
  report_id uuid;
  cleaned_reason text := trim(coalesce(p_reason, ''));
begin
  select * into message_row from public.room_messages where id = p_message_id and message_type = 'user';
  if not found or not public.is_room_member(message_row.room_id) then raise exception 'Room message not found'; end if;
  if message_row.sender_id = auth.uid() then raise exception 'You cannot report your own message'; end if;
  if char_length(cleaned_reason) not between 1 and 300 then raise exception 'Enter a report reason'; end if;
  insert into public.chat_message_reports(room_id, room_message_id, reporter_id, reason)
  values (message_row.room_id, p_message_id, auth.uid(), cleaned_reason)
  on conflict(room_message_id, reporter_id) do update set reason = excluded.reason, created_at = now()
  returning id into report_id;
  return report_id;
end;
$$;

create function public.review_room_chat_report(p_report_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  report_room_id uuid;
begin
  select room_id into report_room_id from public.chat_message_reports where id = p_report_id for update;
  if not found or not public.is_room_host(report_room_id) then raise exception 'Only this room host can review the report'; end if;
  update public.chat_message_reports
  set reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_report_id;
end;
$$;

create function public.can_access_room_presence_topic(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  room_id_from_topic uuid;
begin
  if p_topic !~ '^bidarena-presence:[0-9a-fA-F-]{36}$' then return false; end if;
  begin
    room_id_from_topic := split_part(p_topic, ':', 2)::uuid;
  exception when invalid_text_representation then
    return false;
  end;
  return public.is_room_member(room_id_from_topic);
end;
$$;

create function public.create_room_system_message(p_room_id uuid, p_message text)
returns void language sql security definer set search_path = '' as $$
  insert into public.room_messages(room_id, sender_id, message, message_type)
  values (p_room_id, null, left(p_message, 1000), 'system')
$$;

create function public.chat_room_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  player_name text;
begin
  if tg_table_name = 'auction_rooms' then
    if old.status is distinct from new.status and new.status = 'live' then
      perform public.create_room_system_message(new.id, 'The auction has started.');
    elsif old.status is distinct from new.status and new.status = 'completed' then
      perform public.create_room_system_message(new.id, 'The auction has ended.');
    end if;
  elsif tg_table_name = 'room_participants' then
    perform public.create_room_system_message(new.room_id, 'A participant joined the room.');
  elsif tg_table_name = 'auction_state' then
    if old.status is distinct from new.status and new.status = 'paused' then
      perform public.create_room_system_message(new.room_id, 'The auction was paused by the host.');
    elsif old.status is distinct from new.status and old.status = 'paused' and new.status = 'live' then
      perform public.create_room_system_message(new.room_id, 'The auction has resumed.');
    end if;
  elsif tg_table_name = 'auction_players' and old.status is distinct from new.status then
    select name into player_name from public.players where id = new.player_id;
    if new.status = 'sold' then
      perform public.create_room_system_message(new.room_id, coalesce(player_name, 'A player') || ' was sold for ' || coalesce(new.sold_price::text, 'an undisclosed amount') || '.');
    elsif new.status = 'unsold' then
      perform public.create_room_system_message(new.room_id, coalesce(player_name, 'A player') || ' went unsold.');
    end if;
  end if;
  return new;
end;
$$;

create trigger room_chat_auction_room_event
after update of status on public.auction_rooms
for each row execute function public.chat_room_event();
create trigger room_chat_participant_joined
after insert on public.room_participants
for each row execute function public.chat_room_event();
create function public.remove_team_chat_access_after_room_leave()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.team_members tm
  using public.teams t
  where tm.team_id = t.id and t.room_id = old.room_id and tm.user_id = old.user_id;
  return old;
end;
$$;
create trigger room_participant_left_cleanup_team_chat
after delete on public.room_participants
for each row execute function public.remove_team_chat_access_after_room_leave();
create trigger room_chat_player_outcome
after update of status on public.auction_players
for each row execute function public.chat_room_event();
create trigger room_chat_auction_state
after update of status on public.auction_state
for each row execute function public.chat_room_event();

alter table public.team_members enable row level security;
alter table public.room_messages enable row level security;
alter table public.team_messages enable row level security;
alter table public.message_reactions enable row level security;
alter table public.chat_read_state enable row level security;
alter table public.chat_restrictions enable row level security;
alter table public.chat_message_reports enable row level security;
alter table public.chat_moderation_logs enable row level security;

revoke all on public.team_members, public.room_messages, public.team_messages, public.message_reactions,
  public.chat_read_state, public.chat_restrictions, public.chat_message_reports, public.chat_moderation_logs
from public, anon, authenticated;
grant select on public.team_members, public.room_messages, public.team_messages, public.message_reactions,
  public.chat_read_state, public.chat_restrictions, public.chat_message_reports, public.chat_moderation_logs
to authenticated;
grant delete on public.message_reactions to authenticated;

create policy "Team owners and members can view membership" on public.team_members
for select to authenticated using (public.can_access_team(team_id));
create policy "Room participants can read room messages" on public.room_messages
for select to authenticated using (public.is_room_member(room_id));
create policy "Authorized team members can read team messages" on public.team_messages
for select to authenticated using (public.can_access_team(team_id));
create policy "Room members can read reactions to room messages" on public.message_reactions
for select to authenticated using (
  (room_message_id is not null and exists (
    select 1 from public.room_messages rm where rm.id = room_message_id and public.is_room_member(rm.room_id)
  ))
  or
  (team_message_id is not null and exists (
    select 1 from public.team_messages tm where tm.id = team_message_id and public.can_access_team(tm.team_id)
  ))
);
create policy "Users can remove their own authorized reactions" on public.message_reactions
for delete to authenticated using (
  user_id = auth.uid()
  and (
    (room_message_id is not null and exists (
      select 1 from public.room_messages rm where rm.id = room_message_id and public.is_room_member(rm.room_id)
    ))
    or
    (team_message_id is not null and exists (
      select 1 from public.team_messages tm where tm.id = team_message_id and public.can_access_team(tm.team_id)
    ))
  )
);
create policy "Users can read their chat read state" on public.chat_read_state
for select to authenticated using (
  user_id = auth.uid()
  and (
    (channel_type = 'room' and public.is_room_member(channel_id))
    or (channel_type = 'team' and public.can_access_team(channel_id))
  )
);
create policy "Users can read their active room chat restriction" on public.chat_restrictions
for select to authenticated using (user_id = auth.uid() or public.is_room_host(room_id));
create policy "Room hosts can view room chat reports" on public.chat_message_reports
for select to authenticated using (public.is_room_host(room_id));
create policy "Room hosts and affected users can view moderation records" on public.chat_moderation_logs
for select to authenticated using (public.is_room_host(room_id) or target_user_id = auth.uid());

revoke all on function public.can_access_team(uuid) from public, anon;
revoke all on function public.assert_chat_rate_limit(uuid) from public, anon, authenticated;
revoke all on function public.create_room_system_message(uuid, text) from public, anon, authenticated;
revoke all on function public.chat_room_event() from public, anon, authenticated;
revoke all on function public.remove_team_chat_access_after_room_leave() from public, anon, authenticated;
revoke all on function public.send_room_message(uuid, text) from public, anon;
revoke all on function public.send_team_message(uuid, text) from public, anon;
revoke all on function public.mark_chat_read(text, uuid) from public, anon;
revoke all on function public.toggle_message_reaction(text, uuid, text) from public, anon;
revoke all on function public.add_team_member(uuid, uuid) from public, anon;
revoke all on function public.remove_team_member(uuid, uuid) from public, anon;
revoke all on function public.delete_room_message(uuid, text) from public, anon;
revoke all on function public.set_chat_restriction(uuid, uuid, integer, text) from public, anon;
revoke all on function public.restore_chat_access(uuid, uuid, text) from public, anon;
revoke all on function public.report_room_message(uuid, text) from public, anon;
revoke all on function public.review_room_chat_report(uuid) from public, anon;
revoke all on function public.can_access_room_presence_topic(text) from public, anon;
grant execute on function public.can_access_team(uuid) to authenticated;
grant execute on function public.send_room_message(uuid, text) to authenticated;
grant execute on function public.send_team_message(uuid, text) to authenticated;
grant execute on function public.mark_chat_read(text, uuid) to authenticated;
grant execute on function public.toggle_message_reaction(text, uuid, text) to authenticated;
grant execute on function public.add_team_member(uuid, uuid) to authenticated;
grant execute on function public.remove_team_member(uuid, uuid) to authenticated;
grant execute on function public.delete_room_message(uuid, text) to authenticated;
grant execute on function public.set_chat_restriction(uuid, uuid, integer, text) to authenticated;
grant execute on function public.restore_chat_access(uuid, uuid, text) to authenticated;
grant execute on function public.report_room_message(uuid, text) to authenticated;
grant execute on function public.review_room_chat_report(uuid) to authenticated;
grant execute on function public.can_access_room_presence_topic(text) to authenticated;

create policy "Room participants can view their live presence" on realtime.messages
for select to authenticated using (public.can_access_room_presence_topic(realtime.topic()));
create policy "Room participants can publish their live presence" on realtime.messages
for insert to authenticated with check (public.can_access_room_presence_topic(realtime.topic()));

alter publication supabase_realtime add table public.room_messages;
alter publication supabase_realtime add table public.team_messages;
alter publication supabase_realtime add table public.message_reactions;
alter publication supabase_realtime add table public.team_members;
