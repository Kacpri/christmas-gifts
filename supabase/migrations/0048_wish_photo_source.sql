-- v11.26: źródło zdjęcia życzenia dziecka (upload użytkownika vs og:image z linku)

alter table public.child_wishes
  add column if not exists image_source text
  check (image_source is null or image_source in ('upload', 'og'));

-- istniejące zdjęcia pochodzą z og:image
update public.child_wishes
set image_source = 'og'
where image_path is not null and image_source is null;
