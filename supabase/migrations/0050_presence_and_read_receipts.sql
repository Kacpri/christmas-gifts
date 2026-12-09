-- v50: presence (kto jest online, kiedy ostatnio był) + statusy wiadomości
-- (wysłana/dostarczona/odczytana) w DM i czacie z dzieckiem.
--
-- "online" daje Supabase Realtime Presence (kanał "presence", stan { user });
-- last_seen_at zapisuje klient raz przy ukryciu/zamknięciu karty (nie heartbeat).
-- "odczytana" = last_read_at drugiej strony z istniejących tabel *_reads;
-- "dostarczona" = symbolicznie: druga strona była online po wysłaniu wiadomości.

-- 1) kiedy ostatnio widziano użytkownika
alter table public.profiles
  add column if not exists last_seen_at timestamptz;

-- każdy aktualizuje własne last_seen_at; pozostałe kolumny pozostają nietknięte
-- (wzór: profiles_update_own_avatar, 0023)
drop policy if exists "profiles_update_own_last_seen" on public.profiles;
create policy "profiles_update_own_last_seen" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and full_name         is not distinct from (select p.full_name         from public.profiles p where p.id = auth.uid())
    and is_ready          is not distinct from (select p.is_ready          from public.profiles p where p.id = auth.uid())
    and is_organizer      is not distinct from (select p.is_organizer      from public.profiles p where p.id = auth.uid())
    and gift_ready        is not distinct from (select p.gift_ready        from public.profiles p where p.id = auth.uid())
    and avatar_path       is not distinct from (select p.avatar_path       from public.profiles p where p.id = auth.uid())
    and avatar_updated_at is not distinct from (select p.avatar_updated_at from public.profiles p where p.id = auth.uid())
    and oauth_avatar_url  is not distinct from (select p.oauth_avatar_url  from public.profiles p where p.id = auth.uid())
  );

-- 2) odczyty drugiej strony: żeby licznik "odczytana" dało się policzyć,
--    trzeba widzieć last_read_at peer-a w rozmowie ze mną (to jedyna nowa
--    informacja — sama godzina ostatniego odczytu w naszej rozmowie)
drop policy if exists "dm_reads_select_own" on public.dm_reads;
create policy "dm_reads_select_own" on public.dm_reads
  for select to authenticated
  using (user_id = auth.uid() or peer_id = auth.uid());

drop policy if exists "child_chat_reads_select_own" on public.child_chat_reads;
create policy "child_chat_reads_select_own" on public.child_chat_reads
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.child_chat_conversations c
      where c.id = conversation_id
        and (
          c.user_id = auth.uid()
          or exists (
            select 1 from public.child_parents cp
            where cp.child_id = c.child_id and cp.user_id = auth.uid()
          )
        )
    )
  );

-- 3) realtime: ticki zmieniają się na żywo, gdy druga strona czyta
do $$
begin
  alter publication supabase_realtime add table public.dm_reads;
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter publication supabase_realtime add table public.child_chat_reads;
exception
  when duplicate_object then null;
end
$$;
