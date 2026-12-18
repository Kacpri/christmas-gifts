-- v55: rozbicie full_name na first_name + last_name (nazwisko opcjonalne)
-- full_name zostaje jako kolumna wyliczana (generated) — istniejące odczyty
-- i polityki RLS działają bez zmian.

-- 1) nowe kolumny
alter table public.profiles
  add column if not exists first_name text not null default '',
  add column if not exists last_name text;

-- 2) migracja danych: pierwsze słowo = imię, reszta = nazwisko
update public.profiles
set first_name = split_part(full_name, ' ', 1),
    last_name = nullif(
      trim(both ' ' from regexp_replace(full_name, '^\S+(\s+|$)', '')),
      ''
    );

-- 3) usuń polityki RLS zależne od full_name, potem kolumnę, potem dodaj generated
drop policy if exists "profiles_update_own_avatar" on public.profiles;
drop policy if exists "profiles_update_own_gift_ready" on public.profiles;
drop policy if exists "profiles_update_own_last_seen" on public.profiles;

alter table public.profiles drop column full_name;
alter table public.profiles add column full_name text generated always as (
  case
    when last_name is null or last_name = '' then first_name
    else first_name || ' ' || last_name
  end
) stored;

-- odtwórz polityki (full_name jest teraz generated — check działa tak samo)
create policy "profiles_update_own_avatar" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and full_name    is not distinct from (select p.full_name    from public.profiles p where p.id = auth.uid())
    and is_ready     is not distinct from (select p.is_ready     from public.profiles p where p.id = auth.uid())
    and is_organizer is not distinct from (select p.is_organizer from public.profiles p where p.id = auth.uid())
  );

create policy "profiles_update_own_gift_ready" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and full_name = (select p.full_name from public.profiles p where p.id = auth.uid())
    and is_ready = (select p.is_ready from public.profiles p where p.id = auth.uid())
    and is_organizer = (select p.is_organizer from public.profiles p where p.id = auth.uid())
  );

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

-- 4) trigger handle_new_user — pisze first_name/last_name
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  first_name text;
  last_name text;
  fallback text;
begin
  first_name := nullif(trim(new.raw_user_meta_data ->> 'first_name'), '');
  last_name := nullif(trim(new.raw_user_meta_data ->> 'last_name'), '');

  if first_name is null then
    fallback := coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      split_part(coalesce(new.email, ''), '@', 1)
    );
    if fallback is null or fallback = '' then
      fallback := 'Uczestnik';
    end if;
    first_name := split_part(fallback, ' ', 1);
    if last_name is null then
      last_name := nullif(
        trim(both ' ' from regexp_replace(fallback, '^\S+(\s+|$)', '')),
        ''
      );
    end if;
  end if;

  insert into public.profiles (id, first_name, last_name, is_organizer)
  values (new.id, first_name, last_name, not exists (select 1 from public.profiles));
  return new;
end;
$$;

-- 5) ensure_profile — analogicznie
create or replace function public.ensure_profile()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  u record;
  first_name text;
  last_name text;
  fallback text;
begin
  if auth.uid() is null then
    return;
  end if;

  if exists (select 1 from public.profiles where id = auth.uid()) then
    return;
  end if;

  select raw_user_meta_data, email
  into u
  from auth.users
  where id = auth.uid();

  first_name := nullif(trim(u.raw_user_meta_data ->> 'first_name'), '');
  last_name := nullif(trim(u.raw_user_meta_data ->> 'last_name'), '');

  if first_name is null then
    fallback := coalesce(
      nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(u.email, ''), '@', 1), '')
    );
    if fallback is null or fallback = '' then
      fallback := 'Uczestnik';
    end if;
    first_name := split_part(fallback, ' ', 1);
    if last_name is null then
      last_name := nullif(
        trim(both ' ' from regexp_replace(fallback, '^\S+(\s+|$)', '')),
        ''
      );
    end if;
  end if;

  insert into public.profiles (id, first_name, last_name, is_organizer)
  values (auth.uid(), first_name, last_name, false);
end;
$$;

revoke execute on function public.ensure_profile() from public;
grant execute on function public.ensure_profile() to authenticated;
