-- Opis (notatka) dla ręcznych zadań — opcjonalny, pokazywany w rozwinięciu zadania

alter table public.manual_tasks
  add column if not exists description text null check (char_length(description) <= 500);
