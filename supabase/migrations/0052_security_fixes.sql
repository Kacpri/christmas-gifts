-- v11.26: poprawki z audytu bezpieczenstwa
-- 1) tokeny Spotify: dostep tylko dla service_role (serwer), nie dla authenticated
-- 2) child_parents: rodzica moze dodac tylko juz istniejacy rodzic
-- 3) messages_insert_member: kwalifikacja kolumn (warunek nie byl zawsze prawdziwy)
-- 4) zrutka_chat_messages: kwalifikacja kolumn (czat widzial czlonkow innych zrzutek)

-- 1) Spotify
-- Funkcje wywoluje teraz tylko serwer z kluczem service role
-- (lib/supabase/admin.ts). Z kluczem uzytkownika (authenticated)
-- nie da sie juz odczytac ani nadpisac tokenow organizatora.
revoke execute on function public.spotify_org_account() from public;
revoke execute on function public.spotify_org_account() from authenticated;
grant execute on function public.spotify_org_account() to service_role;

revoke execute on function public.spotify_save_org_token(uuid, text, text, timestamptz) from public;
revoke execute on function public.spotify_save_org_token(uuid, text, text, timestamptz) from authenticated;
grant execute on function public.spotify_save_org_token(uuid, text, text, timestamptz) to service_role;

-- 2) child_parents
-- Wczesniej: "user_id = auth.uid() or exists (...)" — kazdy zalogowany
-- mogl dopisac sie jako rodzic dowolnego dziecka (z is_creator = true).
-- Teraz: dodac rodzica moze tylko osoba, ktora juz jest rodzicem
-- tego dziecka (w praktyce tworzycie, bo limit 2 i trigger chroni tworce).
drop policy if exists "child_parents_insert_parent" on public.child_parents;
create policy "child_parents_insert_parent" on public.child_parents
  for insert to authenticated
  with check (
    exists (
      select 1 from public.child_parents cp
      where cp.child_id = child_parents.child_id
        and cp.user_id = auth.uid()
    )
  );

-- 3) messages
-- W podzapytaniu "a.drawer_id = drawer_id" kolumna bez prefiksu wskazywala
-- na tabela assignments, wiec warunek sprowadzal sie do
-- "istnieje jakies losowanie" — uczestnik mogl zalozyc falszywy watek
-- z dowolna osoba. Kolumny zewnetrzne sa teraz kwalifikowane.
drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (drawer_id = auth.uid() or drawee_id = auth.uid())
    and exists (
      select 1 from public.assignments a
      where a.lottery_type = messages.lottery_type
        and a.drawer_id = messages.drawer_id
        and a.drawee_id = messages.drawee_id
    )
  );

-- 4) zrutka_chat_messages
-- "m.zrutka_id = zrutka_id" porownywalo kolumne z tabela zrutka_members
-- sama ze soba — czlonkow jakakolwiek zrzutki czytali i pisali we wszystkich
-- czatach zrzutek. Teraz porownanie dotyczy wiersza zrzutki z zapytania.
drop policy if exists "zrutka_chat_messages_select_member" on public.zrutka_chat_messages;
create policy "zrutka_chat_messages_select_member" on public.zrutka_chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.zrutka_members m
      where m.zrutka_id = zrutka_chat_messages.zrutka_id
        and m.user_id = auth.uid()
    )
  );

drop policy if exists "zrutka_chat_messages_insert_member" on public.zrutka_chat_messages;
create policy "zrutka_chat_messages_insert_member" on public.zrutka_chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.zrutka_members m
      where m.zrutka_id = zrutka_chat_messages.zrutka_id
        and m.user_id = auth.uid()
    )
  );
