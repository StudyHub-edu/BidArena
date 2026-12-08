alter table public.room_messages
  add column reply_to_message_id uuid references public.room_messages(id) on delete set null;

alter table public.team_messages
  add column reply_to_message_id uuid references public.team_messages(id) on delete set null;

create index room_messages_reply_to_idx on public.room_messages(reply_to_message_id)
  where reply_to_message_id is not null;
create index team_messages_reply_to_idx on public.team_messages(reply_to_message_id)
  where reply_to_message_id is not null;

create function public.send_room_message(
  p_room_id uuid,
  p_message text,
  p_reply_to_message_id uuid
)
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
  if p_reply_to_message_id is not null and not exists (
    select 1 from public.room_messages
    where id = p_reply_to_message_id
      and room_id = p_room_id
      and message_type = 'user'
  ) then
    raise exception 'The message you are replying to is not available in this room';
  end if;
  perform public.assert_chat_rate_limit(p_room_id);
  insert into public.room_messages(room_id, sender_id, message, reply_to_message_id)
  values (p_room_id, auth.uid(), cleaned_message, p_reply_to_message_id)
  returning id into message_id;
  return message_id;
end;
$$;

create function public.send_team_message(
  p_team_id uuid,
  p_message text,
  p_reply_to_message_id uuid
)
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
  if p_reply_to_message_id is not null and not exists (
    select 1 from public.team_messages
    where id = p_reply_to_message_id
      and team_id = p_team_id
  ) then
    raise exception 'The message you are replying to is not available in this team';
  end if;
  perform public.assert_chat_rate_limit(team_room_id);
  insert into public.team_messages(team_id, sender_id, message, reply_to_message_id)
  values (p_team_id, auth.uid(), cleaned_message, p_reply_to_message_id)
  returning id into message_id;
  return message_id;
end;
$$;

revoke all on function public.send_room_message(uuid, text, uuid) from public, anon;
revoke all on function public.send_team_message(uuid, text, uuid) from public, anon;
grant execute on function public.send_room_message(uuid, text, uuid) to authenticated;
grant execute on function public.send_team_message(uuid, text, uuid) to authenticated;
