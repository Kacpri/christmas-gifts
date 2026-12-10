-- v12: czaty grupowe (własne grupy z wybranymi osobami)
-- Wzorzec: czat zrzutki (0049). Nazwy nadawców widoczne (bez anonimowości).
-- Odejście twórcy usuwa całą grupę (trigger).
--
-- WAŻNE: najpierw tworzymy WSZYSTKIE tabele, dopiero potem polityki RLS,
-- bo polityki wzajemnie się odwołują (np. group_chats_select_member ->
-- group_chat_members). CREATE POLICY waliduje odwołania do tabel.

-- 1) tabele

create table if not exists public.group_chats (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 40),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_chat_members (
  group_chat_id bigint not null references public.group_chats (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_chat_id, user_id)
);

create index if not exists group_chat_members_user_idx
  on public.group_chat_members (user_id);

create table if not exists public.group_chat_messages (
  id bigint generated always as identity primary key,
  group_chat_id bigint not null references public.group_chats (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  text text not null check (char_length(text) between 0 and 500),
  image_path text,
  image_width integer,
  image_height integer,
  reply_to_id bigint references public.group_chat_messages (id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create index if not exists group_chat_messages_group_idx
  on public.group_chat_messages (group_chat_id, created_at);

create table if not exists public.group_chat_reads (
  user_id uuid not null references public.profiles (id) on delete cascade,
  group_chat_id bigint not null references public.group_chats (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, group_chat_id)
);

create table if not exists public.group_chat_message_reactions (
  message_id bigint not null references public.group_chat_messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 8),
  primary key (message_id, user_id, emoji)
);

-- 2) RLS: włączenie

alter table public.group_chats enable row level security;
alter table public.group_chat_members enable row level security;
alter table public.group_chat_messages enable row level security;
alter table public.group_chat_reads enable row level security;
alter table public.group_chat_message_reactions enable row level security;

-- 3) polityki RLS (wszystkie tabele istnieją)

-- grupy: widzą członkowie (i twórca)
drop policy if exists "group_chats_select_member" on public.group_chats;
create policy "group_chats_select_member" on public.group_chats
  for select to authenticated
  using (
    group_chats.creator_id = auth.uid()
    or exists (
      select 1 from public.group_chat_members m
      where m.group_chat_id = group_chats.id and m.user_id = auth.uid()
    )
  );

-- tworzy każdy, jako własna grupa
drop policy if exists "group_chats_insert_own" on public.group_chats;
create policy "group_chats_insert_own" on public.group_chats
  for insert to authenticated
  with check (group_chats.creator_id = auth.uid());

-- usuwa tylko twórca
drop policy if exists "group_chats_delete_creator" on public.group_chats;
create policy "group_chats_delete_creator" on public.group_chats
  for delete to authenticated
  using (group_chats.creator_id = auth.uid());

-- członkowie: składy grup widoczne dla wszystkich uczestników (wzorzec zrutka_members)
drop policy if exists "group_chat_members_select_all" on public.group_chat_members;
create policy "group_chat_members_select_all" on public.group_chat_members
  for select to authenticated using (true);

-- dodaje tylko twórca grupy
drop policy if exists "group_chat_members_insert_creator" on public.group_chat_members;
create policy "group_chat_members_insert_creator" on public.group_chat_members
  for insert to authenticated
  with check (
    exists (
      select 1 from public.group_chats g
      where g.id = group_chat_members.group_chat_id and g.creator_id = auth.uid()
    )
  );

-- usuwa twórca (czyjeś) albo członek sam (odejście)
drop policy if exists "group_chat_members_delete" on public.group_chat_members;
create policy "group_chat_members_delete" on public.group_chat_members
  for delete to authenticated
  using (
    group_chat_members.user_id = auth.uid()
    or exists (
      select 1 from public.group_chats g
      where g.id = group_chat_members.group_chat_id and g.creator_id = auth.uid()
    )
  );

-- wiadomości: widzą i piszą członkowie
drop policy if exists "group_chat_messages_select_member" on public.group_chat_messages;
create policy "group_chat_messages_select_member" on public.group_chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.group_chat_members m
      where m.group_chat_id = group_chat_messages.group_chat_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "group_chat_messages_insert_member" on public.group_chat_messages;
create policy "group_chat_messages_insert_member" on public.group_chat_messages
  for insert to authenticated
  with check (
    group_chat_messages.sender_id = auth.uid()
    and exists (
      select 1 from public.group_chat_members m
      where m.group_chat_id = group_chat_messages.group_chat_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "group_chat_messages_update_sender" on public.group_chat_messages;
create policy "group_chat_messages_update_sender" on public.group_chat_messages
  for update to authenticated
  using (group_chat_messages.sender_id = auth.uid() and group_chat_messages.deleted_at is null)
  with check (group_chat_messages.sender_id = auth.uid());

-- odczyty: tylko własne
drop policy if exists "group_chat_reads_select_own" on public.group_chat_reads;
create policy "group_chat_reads_select_own" on public.group_chat_reads
  for select to authenticated using (group_chat_reads.user_id = auth.uid());

drop policy if exists "group_chat_reads_insert_own" on public.group_chat_reads;
create policy "group_chat_reads_insert_own" on public.group_chat_reads
  for insert to authenticated with check (group_chat_reads.user_id = auth.uid());

drop policy if exists "group_chat_reads_update_own" on public.group_chat_reads;
create policy "group_chat_reads_update_own" on public.group_chat_reads
  for update to authenticated
  using (group_chat_reads.user_id = auth.uid())
  with check (group_chat_reads.user_id = auth.uid());

-- reakcje: widzą członkowie, dodaje/usuwa własną
drop policy if exists "group_chat_reactions_select_member" on public.group_chat_message_reactions;
create policy "group_chat_reactions_select_member" on public.group_chat_message_reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.group_chat_messages m
      join public.group_chat_members z on z.group_chat_id = m.group_chat_id
      where m.id = group_chat_message_reactions.message_id and z.user_id = auth.uid()
    )
  );

drop policy if exists "group_chat_reactions_insert_member" on public.group_chat_message_reactions;
create policy "group_chat_reactions_insert_member" on public.group_chat_message_reactions
  for insert to authenticated
  with check (
    group_chat_message_reactions.user_id = auth.uid()
    and exists (
      select 1 from public.group_chat_messages m
      join public.group_chat_members z on z.group_chat_id = m.group_chat_id
      where m.id = group_chat_message_reactions.message_id and z.user_id = auth.uid()
    )
  );

drop policy if exists "group_chat_reactions_delete_own" on public.group_chat_message_reactions;
create policy "group_chat_reactions_delete_own" on public.group_chat_message_reactions
  for delete to authenticated using (group_chat_message_reactions.user_id = auth.uid());

-- 4) trigger: twórca automatycznie staje się członkiem grupy
--    (gwarancja dostępu do wiadomości + działa trigger odejścia)
create or replace function public.group_chat_add_creator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.group_chat_members (group_chat_id, user_id)
  values (new.id, new.creator_id)
  on conflict (group_chat_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists group_chat_add_creator on public.group_chats;
create trigger group_chat_add_creator
  after insert on public.group_chats
  for each row execute function public.group_chat_add_creator();

-- 5) trigger: odejście twórcy usuwa grupę (kaskada usuwa resztę)
--    guard pg_trigger_depth() chroni przed rekurencją przy kaskadowym usunięciu
create or replace function public.group_chat_creator_left()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  if old.user_id = (
    select g.creator_id from public.group_chats g
    where g.id = old.group_chat_id
  ) then
    delete from public.group_chats where id = old.group_chat_id;
  end if;
  return old;
end;
$$;

drop trigger if exists group_chat_creator_left on public.group_chat_members;
create trigger group_chat_creator_left
  after delete on public.group_chat_members
  for each row execute function public.group_chat_creator_left();

-- 6) toggle reakcji: kind 7 = czat grupowy (drop + create atomowe w jednym skrypcie)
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
  elsif p_kind = 7 then
    if not exists (
      select 1 from public.group_chat_messages m
      join public.group_chat_members z on z.group_chat_id = m.group_chat_id
      where m.id = p_message_id and z.user_id = auth.uid()
    ) then
      raise exception 'Nie masz dostępu do tej wiadomości.';
    end if;
    select exists (
      select 1 from public.group_chat_message_reactions r
      where r.message_id = p_message_id
        and r.user_id = auth.uid()
        and r.emoji = p_emoji
    ) into existed;
    if existed then
      delete from public.group_chat_message_reactions
      where message_id = p_message_id and user_id = auth.uid() and emoji = p_emoji;
    else
      insert into public.group_chat_message_reactions (message_id, user_id, emoji)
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

-- 7) realtime: wiadomości i reakcje czatów grupowych
do $$
begin
  alter publication supabase_realtime add table public.group_chat_messages;
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter publication supabase_realtime add table public.group_chat_message_reactions;
exception
  when duplicate_object then null;
end
$$;
