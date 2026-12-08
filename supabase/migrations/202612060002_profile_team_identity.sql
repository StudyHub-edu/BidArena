alter table public.profiles
  add column if not exists team_name text not null default '',
  add column if not exists team_profile_url text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_team_name_length'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_team_name_length
      check (char_length(team_name) <= 50);
  end if;
end
$$;

revoke all on public.profiles from anon, authenticated;
grant select(id,full_name,username,avatar_url,team_name,team_profile_url,created_at,updated_at)
  on public.profiles to authenticated;
grant update(full_name,username,avatar_url,team_name,team_profile_url)
  on public.profiles to authenticated;
