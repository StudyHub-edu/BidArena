alter table public.user_feedback
  add column if not exists status text not null default 'open'
    check (status in ('open', 'replied', 'closed')),
  add column if not exists admin_reply text
    check (admin_reply is null or char_length(trim(admin_reply)) between 1 and 2000),
  add column if not exists replied_at timestamptz,
  add column if not exists replied_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_at timestamptz not null default clock_timestamp();

create table public.admin_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 100),
  message text not null check (char_length(trim(message)) between 3 and 2000),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  constraint admin_announcement_expiry_valid check (expires_at is null or expires_at > created_at)
);
create index admin_announcements_created_idx on public.admin_announcements(created_at desc);
alter table public.admin_announcements enable row level security;
revoke all on public.admin_announcements from public, anon, authenticated;

create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  action text not null check (char_length(trim(action)) between 1 and 80),
  entity_type text not null check (char_length(trim(entity_type)) between 1 and 80),
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index admin_audit_log_created_idx on public.admin_audit_log(created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from public, anon, authenticated;

create function public.is_bidarena_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users admin_user
    where admin_user.id = auth.uid()
      and lower(admin_user.email) = 'aayushfourth@gmail.com'
      and admin_user.email_confirmed_at is not null
  )
$$;

create function public.admin_dashboard_data(p_section text default 'overview', p_search text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
  search_term text := '%' || lower(trim(coalesce(p_search, ''))) || '%';
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_section = 'overview' then
    select jsonb_build_object(
      'stats', jsonb_build_object(
        'users', (select count(*) from public.profiles),
        'players', (select count(*) from public.players),
        'rooms', (select count(*) from public.auction_rooms),
        'teams', (select count(*) from public.teams),
        'active_rooms', (select count(*) from public.auction_rooms where status = 'live'),
        'open_feedback', (select count(*) from public.user_feedback where status = 'open')
      ),
      'room_activity', coalesce((
        select jsonb_agg(jsonb_build_object(
          'date', activity.day,
          'rooms', activity.room_count,
          'users', activity.user_count
        ) order by activity.day)
        from (
          select days.day::date as day,
            (select count(*) from public.auction_rooms room where room.created_at >= days.day and room.created_at < days.day + interval '1 day') as room_count,
            (select count(*) from public.profiles profile where profile.created_at >= days.day and profile.created_at < days.day + interval '1 day') as user_count
          from generate_series(current_date - 13, current_date, interval '1 day') as days(day)
        ) activity
      ), '[]'::jsonb),
      'recent_feedback', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', feedback.id, 'category', feedback.category, 'message', feedback.message,
          'status', feedback.status, 'created_at', feedback.created_at,
          'user_name', coalesce(nullif(profile.full_name, ''), profile.email),
          'email', profile.email
        ) order by feedback.created_at desc)
        from (
          select * from public.user_feedback order by created_at desc limit 6
        ) feedback
        join public.profiles profile on profile.id = feedback.user_id
      ), '[]'::jsonb),
      'recent_rooms', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', room.id, 'room_name', room.room_name, 'status', room.status,
          'match_format', room.match_format, 'created_at', room.created_at
        ) order by room.created_at desc)
        from (select * from public.auction_rooms order by created_at desc limit 6) room
      ), '[]'::jsonb)
    ) into result;
  elsif p_section = 'users' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select profile.id, profile.full_name, profile.username, profile.email,
        profile.avatar_url, profile.created_at,
        (select count(*) from public.room_participants participant where participant.user_id = profile.id) as room_count,
        (select count(*) from public.teams team where team.owner_id = profile.id) as team_count
      from public.profiles profile
      where p_search is null or trim(p_search) = ''
        or lower(profile.full_name) like search_term
        or lower(profile.email) like search_term
        or lower(coalesce(profile.username, '')) like search_term
      order by profile.created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'players' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.name), '[]'::jsonb)
    into result
    from (
      select player.id, player.name, player.country, player.role, player.speciality,
        player.base_price, player.photo_url, player.created_at,
        (select count(*) from public.player_format_stats stats where stats.player_id = player.id) as formats_count
      from public.players player
      where p_search is null or trim(p_search) = ''
        or lower(player.name) like search_term
        or lower(coalesce(player.country, '')) like search_term
        or lower(player.role) like search_term
      order by player.name
      limit 250
    ) row_data;
  elsif p_section = 'auctions' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select room.id, room.room_name, room.room_code, room.status, room.match_format,
        room.created_at, profile.full_name as host_name, profile.email as host_email,
        (select count(*) from public.room_participants participant where participant.room_id = room.id) as participant_count,
        (select count(*) from public.teams team where team.room_id = room.id) as team_count,
        (select count(*) from public.auction_players auction_player where auction_player.room_id = room.id) as player_count
      from public.auction_rooms room
      join public.profiles profile on profile.id = room.host_id
      where p_search is null or trim(p_search) = ''
        or lower(room.room_name) like search_term
        or lower(room.room_code) like search_term
        or lower(profile.email) like search_term
      order by room.created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'teams' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select team.id, team.team_name, team.logo_url, team.created_at,
        profile.full_name as owner_name, profile.email as owner_email,
        room.room_name, room.status as room_status,
        (select count(*) from public.team_purchases purchase where purchase.team_id = team.id) as player_count
      from public.teams team
      join public.profiles profile on profile.id = team.owner_id
      join public.auction_rooms room on room.id = team.room_id
      where p_search is null or trim(p_search) = ''
        or lower(team.team_name) like search_term
        or lower(profile.email) like search_term
        or lower(room.room_name) like search_term
      order by team.created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'feedback' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select feedback.id, feedback.category, feedback.message, feedback.status,
        feedback.admin_reply, feedback.created_at, feedback.updated_at,
        feedback.replied_at, profile.full_name as user_name, profile.email
      from public.user_feedback feedback
      join public.profiles profile on profile.id = feedback.user_id
      where p_search is null or trim(p_search) = ''
        or lower(feedback.message) like search_term
        or lower(feedback.category) like search_term
        or lower(profile.email) like search_term
        or lower(profile.full_name) like search_term
      order by feedback.created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'notifications' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select id, title, message, created_at, expires_at
      from public.admin_announcements
      where p_search is null or trim(p_search) = ''
        or lower(title) like search_term or lower(message) like search_term
      order by created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'audit' then
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc), '[]'::jsonb)
    into result
    from (
      select log.id, log.action, log.entity_type, log.entity_id, log.details,
        log.created_at, profile.email as actor_email
      from public.admin_audit_log log
      join public.profiles profile on profile.id = log.actor_id
      where p_search is null or trim(p_search) = ''
        or lower(log.action) like search_term
        or lower(log.entity_type) like search_term
        or lower(profile.email) like search_term
      order by log.created_at desc
      limit 250
    ) row_data;
  elsif p_section = 'health' then
    select jsonb_build_object(
      'connected', true,
      'checked_at', statement_timestamp(),
      'checks', jsonb_build_array(
        jsonb_build_object('name', 'Authentication profiles', 'status', 'online', 'records', (select count(*) from public.profiles)),
        jsonb_build_object('name', 'Player catalog', 'status', 'online', 'records', (select count(*) from public.players)),
        jsonb_build_object('name', 'Auction rooms', 'status', 'online', 'records', (select count(*) from public.auction_rooms)),
        jsonb_build_object('name', 'Feedback inbox', 'status', 'online', 'records', (select count(*) from public.user_feedback)),
        jsonb_build_object('name', 'Admin audit trail', 'status', 'online', 'records', (select count(*) from public.admin_audit_log))
      )
    ) into result;
  elsif p_section = 'settings' then
    select jsonb_build_object(
      'admin_email', lower(auth.jwt()->>'email'),
      'auth_provider', 'Supabase Auth',
      'feedback_replies', true,
      'announcements', true,
      'service_role_key_exposed_to_browser', false,
      'password_stored_in_app', false
    ) into result;
  else
    raise exception 'Unknown admin dashboard section';
  end if;

  return coalesce(result, '[]'::jsonb);
end;
$$;

create function public.admin_reply_to_feedback(p_feedback_id uuid, p_reply text, p_status text default 'replied')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare cleaned_reply text := trim(coalesce(p_reply, ''));
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_status not in ('replied', 'closed') or char_length(cleaned_reply) not between 1 and 2000 then
    raise exception 'Enter a reply of 1 to 2000 characters';
  end if;

  update public.user_feedback
    set admin_reply = cleaned_reply,
        status = p_status,
        replied_at = clock_timestamp(),
        replied_by = auth.uid(),
        updated_at = clock_timestamp()
    where id = p_feedback_id;
  if not found then raise exception 'Feedback message not found'; end if;

  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'feedback_replied', 'user_feedback', p_feedback_id,
      jsonb_build_object('status', p_status));
end;
$$;

create function public.admin_publish_announcement(p_title text, p_message text, p_expires_at timestamptz default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  announcement_id uuid;
  cleaned_title text := trim(coalesce(p_title, ''));
  cleaned_message text := trim(coalesce(p_message, ''));
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  if char_length(cleaned_title) not between 3 and 100
    or char_length(cleaned_message) not between 3 and 2000
    or (p_expires_at is not null and p_expires_at <= clock_timestamp()) then
    raise exception 'Enter a valid announcement and optional future expiry';
  end if;

  insert into public.admin_announcements(title, message, created_by, expires_at)
    values (cleaned_title, cleaned_message, auth.uid(), p_expires_at)
    returning id into announcement_id;
  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'announcement_published', 'admin_announcement', announcement_id,
      jsonb_build_object('title', cleaned_title));
  return announcement_id;
end;
$$;

create function public.admin_delete_announcement(p_announcement_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_bidarena_admin() then
    raise exception 'Administrator access required';
  end if;
  delete from public.admin_announcements where id = p_announcement_id;
  if not found then raise exception 'Announcement not found'; end if;
  insert into public.admin_audit_log(actor_id, action, entity_type, entity_id)
    values (auth.uid(), 'announcement_deleted', 'admin_announcement', p_announcement_id);
end;
$$;

create function public.get_active_announcements()
returns table (id uuid, title text, message text, created_at timestamptz, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in to view announcements'; end if;
  return query
    select announcement.id, announcement.title, announcement.message,
      announcement.created_at, announcement.expires_at
    from public.admin_announcements announcement
    where announcement.expires_at is null or announcement.expires_at > statement_timestamp()
    order by announcement.created_at desc
    limit 30;
end;
$$;

revoke all on function public.is_bidarena_admin() from public, anon;
revoke all on function public.admin_dashboard_data(text, text) from public, anon;
revoke all on function public.admin_reply_to_feedback(uuid, text, text) from public, anon;
revoke all on function public.admin_publish_announcement(text, text, timestamptz) from public, anon;
revoke all on function public.admin_delete_announcement(uuid) from public, anon;
revoke all on function public.get_active_announcements() from public, anon;
grant execute on function public.is_bidarena_admin() to authenticated;
grant execute on function public.admin_dashboard_data(text, text) to authenticated;
grant execute on function public.admin_reply_to_feedback(uuid, text, text) to authenticated;
grant execute on function public.admin_publish_announcement(text, text, timestamptz) to authenticated;
grant execute on function public.admin_delete_announcement(uuid) to authenticated;
grant execute on function public.get_active_announcements() to authenticated;
