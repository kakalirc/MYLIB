-- Persist the one-time Teacher Login onboarding per authenticated teacher account.
create table if not exists public.teacher_onboarding_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_step integer not null default 0 check (current_step between 0 and 7),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.teacher_onboarding_progress enable row level security;

drop policy if exists teacher_onboarding_progress_select_own on public.teacher_onboarding_progress;
create policy teacher_onboarding_progress_select_own
  on public.teacher_onboarding_progress
  for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'Teacher' and coalesce(p.archived, false) = false
    )
  );

drop policy if exists teacher_onboarding_progress_insert_own on public.teacher_onboarding_progress;
create policy teacher_onboarding_progress_insert_own
  on public.teacher_onboarding_progress
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'Teacher' and coalesce(p.archived, false) = false
    )
  );

drop policy if exists teacher_onboarding_progress_update_own on public.teacher_onboarding_progress;
create policy teacher_onboarding_progress_update_own
  on public.teacher_onboarding_progress
  for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'Teacher' and coalesce(p.archived, false) = false
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'Teacher' and coalesce(p.archived, false) = false
    )
  );

grant select, insert, update on public.teacher_onboarding_progress to authenticated;
revoke all on public.teacher_onboarding_progress from anon;
