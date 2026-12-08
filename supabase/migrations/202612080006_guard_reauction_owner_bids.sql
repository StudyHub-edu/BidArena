alter table public.auction_players
  add column if not exists reauction_excluded_team_id uuid references public.teams(id) on delete set null;

create or replace function public.prevent_reauction_excluded_team_bid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.auction_players lot
    where lot.id = new.auction_player_id
      and lot.room_id = new.room_id
      and lot.reauction_excluded_team_id = new.team_id
  ) then
    raise exception using message = 'Your team cannot bid on this player in the 50% re-auction';
  end if;

  return new;
end;
$$;

revoke all on function public.prevent_reauction_excluded_team_bid() from public, anon, authenticated;

drop trigger if exists prevent_reauction_excluded_team_bid on public.bids;
create trigger prevent_reauction_excluded_team_bid
before insert on public.bids
for each row
execute function public.prevent_reauction_excluded_team_bid();
