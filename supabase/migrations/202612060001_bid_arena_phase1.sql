create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) between 1 and 80),
  username text,
  email text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username is null or username ~ '^[a-zA-Z0-9_]{3,24}$')
);
create unique index profiles_username_unique on public.profiles (lower(username)) where username is not null;

create table public.auction_rooms (
  id uuid primary key default gen_random_uuid(),
  room_name text not null check (char_length(trim(room_name)) between 1 and 60),
  room_code text not null unique check (room_code ~ '^[A-Z0-9]{8}$'),
  host_id uuid not null references public.profiles(id) on delete restrict,
  match_format text not null check (match_format in ('T20','ODI','Test')),
  max_teams integer not null check (max_teams between 2 and 32),
  team_purse bigint not null check (team_purse > 0),
  min_squad_size integer not null default 11 check (min_squad_size between 1 and 50),
  max_squad_size integer not null default 18 check (max_squad_size between 1 and 50),
  min_base_price bigint not null check (min_base_price > 0),
  bid_increment bigint not null check (bid_increment > 0),
  countdown_seconds integer not null default 5 check (countdown_seconds between 3 and 30),
  status text not null default 'waiting' check (status in ('waiting','live','completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint room_squad_size_valid check (min_squad_size <= max_squad_size)
);
create index auction_rooms_host_created_idx on public.auction_rooms(host_id, created_at desc);
create index auction_rooms_status_idx on public.auction_rooms(status);

create table public.room_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  constraint room_participants_unique_user unique(room_id,user_id)
);
create index room_participants_user_idx on public.room_participants(user_id,joined_at desc);
create index room_participants_room_idx on public.room_participants(room_id,joined_at);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  team_name text not null check (char_length(trim(team_name)) between 1 and 50),
  logo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teams_unique_owner_per_room unique(room_id,owner_id)
);
create unique index teams_unique_name_per_room on public.teams(room_id,lower(trim(team_name)));
create index teams_owner_created_idx on public.teams(owner_id,created_at desc);
create index teams_room_idx on public.teams(room_id);

create function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create function public.sync_profile_from_auth()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id,full_name,email)
  values(new.id,coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),nullif(split_part(coalesce(new.email,''),'@',1),''),'Player'),coalesce(new.email,''))
  on conflict(id) do update set email=excluded.email,updated_at=now();
  return new;
end;
$$;
create trigger on_auth_user_created_or_email_changed after insert or update of email on auth.users
for each row execute function public.sync_profile_from_auth();

create function public.generate_room_code()
returns trigger language plpgsql security definer set search_path = '' as $$
declare candidate text;
begin
  loop
    candidate := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
    exit when not exists(select 1 from public.auction_rooms where room_code=candidate);
  end loop;
  new.room_code := candidate;
  new.status := 'waiting';
  return new;
end;
$$;
create trigger auction_rooms_generate_code before insert on public.auction_rooms
for each row execute function public.generate_room_code();

create function public.add_room_host_as_participant()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.room_participants(room_id,user_id) values(new.id,new.host_id);
  return new;
end;
$$;
create trigger auction_rooms_add_host after insert on public.auction_rooms
for each row execute function public.add_room_host_as_participant();

create function public.guard_room_capacity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.max_teams < (select count(*) from public.room_participants where room_id=new.id) then
    raise exception 'Maximum teams cannot be lower than the current participant count';
  end if;
  return new;
end;
$$;
create trigger auction_rooms_capacity_guard before update of max_teams on public.auction_rooms
for each row execute function public.guard_room_capacity();

create function public.is_room_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.room_participants rp where rp.room_id=p_room_id and rp.user_id=auth.uid())
$$;
create function public.is_room_host(p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.auction_rooms ar where ar.id=p_room_id and ar.host_id=auth.uid())
$$;
create function public.can_view_profile(p_profile_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.room_participants mine join public.room_participants peer on peer.room_id=mine.room_id where mine.user_id=auth.uid() and peer.user_id=p_profile_id)
$$;
revoke all on function public.is_room_member(uuid) from public, anon;
revoke all on function public.is_room_host(uuid) from public, anon;
revoke all on function public.can_view_profile(uuid) from public, anon;
grant execute on function public.is_room_member(uuid),public.is_room_host(uuid),public.can_view_profile(uuid) to authenticated;

create function public.lookup_auction_room(p_room_code text)
returns table(id uuid,room_name text,room_code text,host_id uuid,match_format text,max_teams integer,participant_count bigint,status text,host_name text,host_username text,host_avatar text)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to look up a room'; end if;
  return query
    select ar.id,ar.room_name,ar.room_code,ar.host_id,ar.match_format,ar.max_teams,
      (select count(*) from public.room_participants rp where rp.room_id=ar.id),ar.status,
      p.full_name,p.username,p.avatar_url
    from public.auction_rooms ar join public.profiles p on p.id=ar.host_id
    where ar.room_code=upper(trim(p_room_code));
end;
$$;
revoke all on function public.lookup_auction_room(text) from public,anon;
grant execute on function public.lookup_auction_room(text) to authenticated;

create function public.join_auction_room(p_room_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare target public.auction_rooms%rowtype; current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in to join a room'; end if;
  select * into target from public.auction_rooms where room_code=upper(trim(p_room_code)) for update;
  if not found then raise exception 'No room found with that code'; end if;
  if target.status <> 'waiting' then raise exception 'This room is no longer accepting participants'; end if;
  if exists(select 1 from public.room_participants where room_id=target.id and user_id=current_user_id) then raise exception 'You have already joined this room'; end if;
  if (select count(*) from public.room_participants where room_id=target.id) >= target.max_teams then raise exception 'This room has reached its team capacity'; end if;
  insert into public.room_participants(room_id,user_id) values(target.id,current_user_id);
  return target.id;
end;
$$;
revoke all on function public.join_auction_room(text) from public,anon;
grant execute on function public.join_auction_room(text) to authenticated;

create function public.remove_room_participant(p_room_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_room_host(p_room_id) then raise exception 'Only the room host can remove participants'; end if;
  if not exists(select 1 from public.auction_rooms where id=p_room_id and status='waiting') then raise exception 'Participants can only be removed while the room is waiting'; end if;
  if p_user_id=auth.uid() then raise exception 'The host cannot remove themselves from the room'; end if;
  if exists(select 1 from public.teams where room_id=p_room_id and owner_id=p_user_id) then raise exception 'Remove the participant team before removing this participant'; end if;
  delete from public.room_participants where room_id=p_room_id and user_id=p_user_id;
  if not found then raise exception 'Participant not found in this room'; end if;
end;
$$;
revoke all on function public.remove_room_participant(uuid,uuid) from public,anon;
grant execute on function public.remove_room_participant(uuid,uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.auction_rooms enable row level security;
alter table public.room_participants enable row level security;
alter table public.teams enable row level security;

revoke all on public.profiles from anon,authenticated;
grant select(id,full_name,username,avatar_url,created_at,updated_at) on public.profiles to authenticated;
grant update(full_name,username,avatar_url) on public.profiles to authenticated;
create policy "Users and their room peers can view profile basics" on public.profiles for select to authenticated
using (id=auth.uid() or public.can_view_profile(id));
create policy "Users can update their own profile" on public.profiles for update to authenticated
using(id=auth.uid()) with check(id=auth.uid());

revoke all on public.auction_rooms from anon,authenticated;
grant select on public.auction_rooms to authenticated;
grant insert(room_name,host_id,match_format,max_teams,team_purse,min_squad_size,max_squad_size,min_base_price,bid_increment,countdown_seconds) on public.auction_rooms to authenticated;
grant update(room_name,match_format,max_teams,team_purse,min_squad_size,max_squad_size,min_base_price,bid_increment,countdown_seconds) on public.auction_rooms to authenticated;
create policy "Room participants can view their rooms" on public.auction_rooms for select to authenticated
using(public.is_room_member(id));
create policy "Authenticated users can create rooms as their own host" on public.auction_rooms for insert to authenticated
with check(host_id=auth.uid());
create policy "Only the host can update waiting room settings" on public.auction_rooms for update to authenticated
using(host_id=auth.uid() and status='waiting') with check(host_id=auth.uid() and status='waiting');

revoke all on public.room_participants from anon,authenticated;
grant select on public.room_participants to authenticated;
create policy "Room participants can see their participant list" on public.room_participants for select to authenticated
using(public.is_room_member(room_id));

revoke all on public.teams from anon,authenticated;
grant select on public.teams to authenticated;
grant insert(room_id,owner_id,team_name,logo_url) on public.teams to authenticated;
grant update(team_name,logo_url) on public.teams to authenticated;
grant delete on public.teams to authenticated;
create policy "Room participants can view room teams" on public.teams for select to authenticated
using(public.is_room_member(room_id));
create policy "Participants can create one team in a waiting room" on public.teams for insert to authenticated
with check(owner_id=auth.uid() and public.is_room_member(room_id) and exists(select 1 from public.auction_rooms ar where ar.id=room_id and ar.status='waiting'));
create policy "Owners can edit their own team while waiting" on public.teams for update to authenticated
using(owner_id=auth.uid() and public.is_room_member(room_id) and exists(select 1 from public.auction_rooms ar where ar.id=room_id and ar.status='waiting'))
with check(owner_id=auth.uid() and public.is_room_member(room_id));
create policy "Owners can delete their own team while waiting" on public.teams for delete to authenticated
using(owner_id=auth.uid() and public.is_room_member(room_id) and exists(select 1 from public.auction_rooms ar where ar.id=room_id and ar.status='waiting'));

create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger rooms_updated_at before update on public.auction_rooms for each row execute function public.set_updated_at();
create trigger teams_updated_at before update on public.teams for each row execute function public.set_updated_at();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avatars','avatars',true,5242880,array['image/jpeg','image/png','image/webp','image/gif']),('team-logos','team-logos',true,5242880,array['image/jpeg','image/png','image/webp','image/gif'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy "Public can view profile and team images" on storage.objects for select to public
using(bucket_id in ('avatars','team-logos'));
create policy "Users upload images into their own folder" on storage.objects for insert to authenticated
with check(bucket_id in ('avatars','team-logos') and (storage.foldername(name))[1]=auth.uid()::text);
create policy "Users update their own images" on storage.objects for update to authenticated
using(bucket_id in ('avatars','team-logos') and (storage.foldername(name))[1]=auth.uid()::text)
with check(bucket_id in ('avatars','team-logos') and (storage.foldername(name))[1]=auth.uid()::text);
create policy "Users delete their own images" on storage.objects for delete to authenticated
using(bucket_id in ('avatars','team-logos') and (storage.foldername(name))[1]=auth.uid()::text);

-- Lobby changes are subscribed to by authenticated clients; auction simulation is intentionally out of scope.
alter publication supabase_realtime add table public.auction_rooms;
alter publication supabase_realtime add table public.room_participants;
alter publication supabase_realtime add table public.teams;
