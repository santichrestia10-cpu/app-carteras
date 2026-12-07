-- Lectura de documentos largos por etapas: cada parte leída con IA se guarda acá hasta que el
-- documento termina de leerse (después se borra). Así un PDF largo no depende de un solo pedido.
create table if not exists public.read_parts (
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,          -- hash del archivo + versión del lector
  idx int not null,
  total int not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (owner, key, idx)
);
alter table public.read_parts enable row level security;
drop policy if exists "dueño" on public.read_parts;
create policy "dueño" on public.read_parts for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
