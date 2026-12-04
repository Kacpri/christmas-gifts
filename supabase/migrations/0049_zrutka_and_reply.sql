-- v11.27: zrzutka na prezent (zbiórka na życzenie dziecka) + reply na wiadomości
-- Zrzutka wisi na konkretnym życzeniu; max jedna aktywna na życzenie.
-- Wykluczenie wzajemne z rezerwacją: trigger blokuje rezerwację przy aktywnej
-- zrzutce, a polityka insert blokuje zrzutkę przy istniejącej rezerwacji.
-- Czat zrzutki: tylko uczestnicy; wzorzec czatu z dzieckiem (0046).

-- 1) zrzutki
create table if not exists public.zrutki (
  id bigint generated always as identity primary key,
  child_wish_id bigint not null references public.child_wishes (id) on delete cascade,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  target_amount numeric(10, 2) not null check (target_amount > 0),
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists zrutki_child_wish_idx on public.zrutki (child_wish_id);

-- max jedna aktywna zrzutka na życzenie
create unique index if not exists zrutki_one_active_per_wish
  on public.zrutki (child_wish_id) where status = 'active';

alter table public.zrutki enable row level security;

-- zrzutki są widoczne dla wszystkich (jak życzenia)
drop policy if exists "zrutki_select_all" on public.zrutki;
create policy "zrutki_select_all" on public.zrutki
  for select to authenticated using (true);

-- tworzy każdy, ale tylko gdy życzenie nie ma rezerwacji
drop policy if exists "zrutki_insert_own" on public.zrutki;
create policy "zrutki_insert_own" on public.zrutki
  for insert to authenticated
  with check (
    creator_id = auth.uid()
    and not exists (
      select 1 from public.child_wish_reservations r
      where r.child_wish_id = zrutki.child_wish_id
    )
  );

-- zmienia (cel, status) tylko twórca
drop policy if exists "zrutki_update_creator" on public.zrutki;
create policy "zrutki_update_creator" on public.zrutki
  for update to authenticated
  using (creator_id = auth.uid())
  with check (creator_id = auth.uid());

-- 2) uczestnicy z udziałem kwotowym
create table if not exists public.zrutka_members (
  zrutka_id bigint not null references public.zrutki (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  share numeric(10, 2) not null check (share > 0),
  joined_at timestamptz not null default now(),
  primary key (zrutka_id, user_id)
);

create index if not exists zrutka_members_user_idx on public.zrutka_members (user_id);

alter table public.zrutka_members enable row level security;

drop policy if exists "zrutka_members_select_all" on public.zrutka_members;
create policy "zrutka_members_select_all" on public.zrutka_members
  for select to authenticated using (true);

drop policy if exists "zrutka_members_insert_own" on public.zrutka_members;
create policy "zrutka_members_insert_own" on public.zrutka_members
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "zrutka_members_update_own" on public.zrutka_members;
create policy "zrutka_members_update_own" on public.zrutka_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "zrutka_members_delete_own" on public.zrutka_members;
create policy "zrutka_members_delete_own" on public.zrutka_members
  for delete to authenticated using (user_id = auth.uid());

-- 3) czat zrzutki
create table if not exists public.zrutka_chat_messages (
  id bigint generated always as identity primary key,
  zrutka_id bigint not null references public.zrutki (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  text text not null check (char_length(text) between 0 and 500),
  image_path text,
  image_width integer,
  image_height integer,
  reply_to_id bigint references public.zrutka_chat_messages (id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create index if not exists zrutka_chat_messages_zrutka_idx
  on public.zrutka_chat_messages (zrutka_id, created_at);

alter table public.zrutka_chat_messages enable row level security;

-- widać wiadomości zrzutek, w których się uczestniczy
drop policy if exists "zrutka_chat_messages_select_member" on public.zrutka_chat_messages;
create policy "zrutka_chat_messages_select_member" on public.zrutka_chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.zrutka_members m
      where m.zrutka_id = zrutka_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "zrutka_chat_messages_insert_member" on public.zrutka_chat_messages;
create policy "zrutka_chat_messages_insert_member" on public.zrutka_chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.zrutka_members m
      where m.zrutka_id = zrutka_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "zrutka_chat_messages_update_sender" on public.zrutka_chat_messages;
create policy "zrutka_chat_messages_update_sender" on public.zrutka_chat_messages
  for update to authenticated
  using (sender_id = auth.uid() and deleted_at is null)
  with check (sender_id = auth.uid());

-- 4) odczyty
create table if not exists public.zrutka_chat_reads (
  user_id uuid not null references public.profiles (id) on delete cascade,
  zrutka_id bigint not null references public.zrutki (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, zrutka_id)
);

alter table public.zrutka_chat_reads enable row level security;

drop policy if exists "zrutka_chat_reads_select_own" on public.zrutka_chat_reads;
create policy "zrutka_chat_reads_select_own" on public.zrutka_chat_reads
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "zrutka_chat_reads_insert_own" on public.zrutka_chat_reads;
create policy "zrutka_chat_reads_insert_own" on public.zrutka_chat_reads
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "zrutka_chat_reads_update_own" on public.zrutka_chat_reads;
create policy "zrutka_chat_reads_update_own" on public.zrutka_chat_reads
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 5) reakcje
create table if not exists public.zrutka_chat_message_reactions (
  message_id bigint not null references public.zrutka_chat_messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 8),
  primary key (message_id, user_id, emoji)
);

alter table public.zrutka_chat_message_reactions enable row level security;

drop policy if exists "zrutka_chat_reactions_select_member" on public.zrutka_chat_message_reactions;
create policy "zrutka_chat_reactions_select_member" on public.zrutka_chat_message_reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.zrutka_chat_messages m
      join public.zrutka_members z on z.zrutka_id = m.zrutka_id
      where m.id = message_id and z.user_id = auth.uid()
    )
  );

drop policy if exists "zrutka_chat_reactions_insert_member" on public.zrutka_chat_message_reactions;
create policy "zrutka_chat_reactions_insert_member" on public.zrutka_chat_message_reactions
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.zrutka_chat_messages m
      join public.zrutka_members z on z.zrutka_id = m.zrutka_id
      where m.id = message_id and z.user_id = auth.uid()
    )
  );

drop policy if exists "zrutka_chat_reactions_delete_own" on public.zrutka_chat_message_reactions;
create policy "zrutka_chat_reactions_delete_own" on public.zrutka_chat_message_reactions
  for delete to authenticated using (user_id = auth.uid());

-- 6) reply: kolumna w istniejących tabelach wiadomości
alter table public.messages
  add column if not exists reply_to_id bigint references public.messages (id) on delete set null;
alter table public.group_messages
  add column if not exists reply_to_id bigint references public.group_messages (id) on delete set null;
alter table public.dm_messages
  add column if not exists reply_to_id bigint references public.dm_messages (id) on delete set null;
alter table public.anon_dm_messages
  add column if not exists reply_to_id bigint references public.anon_dm_messages (id) on delete set null;
alter table public.child_chat_messages
  add column if not exists reply_to_id bigint references public.child_chat_messages (id) on delete set null;

-- 7) wykluczenie wzajemne: rezerwacja niedostępna przy aktywnej zrzutce
create or replace function public.block_reservation_with_zrutka()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.zrutki
    where child_wish_id = new.child_wish_id and status = 'active'
  ) then
    raise exception 'To życzenie ma aktywną zrzutkę — rezerwacja jest niedostępna.';
  end if;
  return new;
end;
$$;

drop trigger if exists block_reservation_with_zrutka on public.child_wish_reservations;
create trigger block_reservation_with_zrutka
  before insert on public.child_wish_reservations
  for each row execute function public.block_reservation_with_zrutka();

-- 8) toggle reakcji: kind 6 = czat zrzutki (drop + create atomowe w jednym skrypcie)
drop function if exists public.toggle_message_reaction(smallint, bigint, text);
create or replace function public.toggle_message_reaction(
  p_kind smallint,
  p_message_id bigint,
  p_emoji text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  existed boolean;
begin
  if char_length(p_emoji) not between 1 and 8 then
    raise exception 'Nieprawidłowa reakcja.';
  end if;

  if p_kind = 1 then
    if not exists (
      select 1 from public.messages m
      where m.id = p_message_id
        and (m.drawer_id = auth.uid() or m.drawee_id = auth.uid())
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  elsif p_kind = 2 then
    if not exists (
      select 1 from public.group_messages m
      where m.id = p_message_id
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.group_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.group_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.group_message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  elsif p_kind = 3 then
    if not exists (
      select 1 from public.dm_messages m
      where m.id = p_message_id
        and (m.sender_id = auth.uid() or m.recipient_id = auth.uid())
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.dm_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.dm_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.dm_message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  elsif p_kind = 4 then
    if not exists (
      select 1 from public.anon_dm_messages m
      join public.anon_dm_conversations c on c.id = m.conversation_id
      where m.id = p_message_id
        and (c.sender_id = auth.uid() or c.recipient_id = auth.uid())
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.anon_dm_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.anon_dm_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.anon_dm_message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  elsif p_kind = 5 then
    if not exists (
      select 1 from public.child_chat_messages m
      join public.child_chat_conversations c on c.id = m.conversation_id
      where m.id = p_message_id
        and (
          c.user_id = auth.uid()
          or exists (
            select 1 from public.child_parents cp
            where cp.child_id = c.child_id and cp.user_id = auth.uid()
          )
        )
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.child_chat_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.child_chat_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.child_chat_message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  elsif p_kind = 6 then
    if not exists (
      select 1 from public.zrutka_chat_messages m
      join public.zrutka_members z on z.zrutka_id = m.zrutka_id
      where m.id = p_message_id and z.user_id = auth.uid()
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.zrutka_chat_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.zrutka_chat_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.zrutka_chat_message_reactions (message_id, user_id, emoji)
      values (p_message_id, auth.uid(), p_emoji);
    end if;
  else
    raise exception 'Nieznany typ wiadomości.';
  end if;

  return not existed;
end;
$$;

revoke execute on function public.toggle_message_reaction(smallint, bigint, text) from public;
grant execute on function public.toggle_message_reaction(smallint, bigint, text) to authenticated;

-- 9) realtime: wiadomości i reakcje czatu zrzutki
do $$
begin
  alter publication supabase_realtime add table public.zrutka_chat_messages;
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter publication supabase_realtime add table public.zrutka_chat_message_reactions;
exception
  when duplicate_object then null;
end
$$;
