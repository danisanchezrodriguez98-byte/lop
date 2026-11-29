-- LØP · estructura de la base de datos en Supabase
-- Cómo usarlo: en Supabase → SQL Editor → New query → pega TODO este archivo → Run.
-- Se puede ejecutar más de una vez sin romper nada.

-- 1) Tabla única de documentos: cada usuario solo ve y toca los suyos
create table if not exists public.docs (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  coleccion  text        not null,           -- perfil, dias, workouts…
  id         text        not null,           -- p. ej. "yo", "2026-10-05", "2026-10-03__carrera"
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, coleccion, id)
);

create index if not exists docs_fecha_idx on public.docs (user_id, coleccion, ((data->>'fecha')));

alter table public.docs enable row level security;

drop policy if exists "docs: leer los míos"    on public.docs;
drop policy if exists "docs: crear los míos"   on public.docs;
drop policy if exists "docs: editar los míos"  on public.docs;
drop policy if exists "docs: borrar los míos"  on public.docs;

create policy "docs: leer los míos"   on public.docs for select using (user_id = auth.uid());
create policy "docs: crear los míos"  on public.docs for insert with check (user_id = auth.uid());
create policy "docs: editar los míos" on public.docs for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "docs: borrar los míos" on public.docs for delete using (user_id = auth.uid());

-- 2) Cambios en tiempo real (para que el móvil y el ordenador se actualicen solos)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs'
  ) then
    alter publication supabase_realtime add table public.docs;
  end if;
end $$;

-- 3) Fotos de perfil y portada: carpeta propia por usuario
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 10485760, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "fotos: subir las mías"  on storage.objects;
drop policy if exists "fotos: cambiar las mías" on storage.objects;
drop policy if exists "fotos: borrar las mías" on storage.objects;

create policy "fotos: subir las mías" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos: cambiar las mías" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos: borrar las mías" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
