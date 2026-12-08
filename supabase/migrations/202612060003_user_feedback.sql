create table if not exists public.user_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('review', 'complaint', 'suggestion')),
  message text not null check (char_length(trim(message)) between 10 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists user_feedback_user_created_idx
  on public.user_feedback(user_id, created_at desc);

alter table public.user_feedback enable row level security;
revoke all on public.user_feedback from anon, authenticated;
grant insert(user_id, category, message) on public.user_feedback to authenticated;
grant select on public.user_feedback to authenticated;

drop policy if exists "Users can submit their own feedback" on public.user_feedback;
create policy "Users can submit their own feedback"
  on public.user_feedback for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users can read their own feedback" on public.user_feedback;
create policy "Users can read their own feedback"
  on public.user_feedback for select to authenticated
  using (user_id = auth.uid());
