-- Panel "Zadania": ręczne zadania użytkownika + odhaczenie prezentów (gift_done)

create table public.manual_tasks (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  deadline timestamptz null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists manual_tasks_user_id_idx on public.manual_tasks (user_id);

alter table public.manual_tasks enable row level security;

drop policy if exists "manual_tasks_select_own" on public.manual_tasks;
create policy "manual_tasks_select_own" on public.manual_tasks
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "manual_tasks_insert_own" on public.manual_tasks;
create policy "manual_tasks_insert_own" on public.manual_tasks
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "manual_tasks_update_own" on public.manual_tasks;
create policy "manual_tasks_update_own" on public.manual_tasks
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "manual_tasks_delete_own" on public.manual_tasks;
create policy "manual_tasks_delete_own" on public.manual_tasks
  for delete to authenticated using (user_id = auth.uid());

-- Odhaczenie prezentów per lottery_type. Kolumna resetuje się sama:
-- run_lottery() kasuje i tworzy nowe wiersze (gift_done domyślnie false),
-- cancel_lottery() kasuje wszystkie wiersze.
alter table public.assignments
  add column if not exists gift_done boolean not null default false;

-- Nadawca (drawer) może zmieniać tylko gift_done swojego losu; reszta kolumn
-- pozostaje zablokowana (por. profiles_update_own_gift_ready).
drop policy if exists "assignments_update_own_gift_done" on public.assignments;
create policy "assignments_update_own_gift_done" on public.assignments
  for update to authenticated
  using (drawer_id = auth.uid())
  with check (
    drawer_id = auth.uid()
    and lottery_type = (select a.lottery_type from public.assignments a where a.id = assignments.id)
    and drawee_id = (select a.drawee_id from public.assignments a where a.id = assignments.id)
  );
