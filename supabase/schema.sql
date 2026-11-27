-- =====================================================================
-- App de carteras — esquema de base de datos (Supabase / Postgres)
-- Pegar completo en Supabase → SQL Editor → Run. Se puede correr de nuevo
-- sin romper nada (usa "if not exists").
-- Seguridad: cada usuario solo ve y modifica sus propias filas (RLS).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Carteras ----------
create table if not exists public.portfolios (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  platform text,
  base_currency text not null default 'USD',
  benchmark text not null default 'SPY',
  created_at timestamptz not null default now()
);
create index if not exists portfolios_owner_idx on public.portfolios (owner);

-- ---------- Documentos subidos ----------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  file_name text not null,
  storage_path text,
  mime text,
  kind text not null default 'unknown',
  method text,
  status text not null default 'parsed' check (status in ('parsed', 'confirmed', 'discarded', 'failed')),
  warnings jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index if not exists documents_portfolio_idx on public.documents (portfolio_id, created_at desc);

-- ---------- Cortes (fotos de la cartera a una fecha) ----------
create table if not exists public.snapshots (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  as_of date not null,
  cash numeric not null default 0,
  total_value numeric,
  net_contributions numeric,
  benchmark_value numeric,
  source text not null default 'document' check (source in ('document', 'manual', 'import')),
  created_at timestamptz not null default now(),
  unique (portfolio_id, as_of)
);

create table if not exists public.holdings (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots (id) on delete cascade,
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  symbol text not null,
  name text,
  asset_type text not null default 'other',
  quantity numeric not null,
  price numeric,
  market_value numeric,
  cost_basis numeric,
  currency text
);
create index if not exists holdings_snapshot_idx on public.holdings (snapshot_id);

-- ---------- Movimientos ----------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  type text not null check (type in ('buy','sell','dividend','interest','tax','fee','deposit','withdrawal','split','transfer_in','transfer_out','capital_return','other')),
  symbol text,
  quantity numeric,
  price numeric,
  fees numeric,
  amount numeric,
  currency text,
  description text,
  dedupe_key text not null,
  document_id uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (portfolio_id, dedupe_key)
);
create index if not exists transactions_portfolio_date_idx on public.transactions (portfolio_id, date);

-- ---------- Notas / tesis por posición ----------
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  symbol text not null,
  body text not null default '',
  updated_at timestamptz not null default now(),
  unique (portfolio_id, symbol)
);

-- ---------- Alertas de precio ----------
create table if not exists public.alerts (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  symbol text not null,
  direction text not null check (direction in ('above', 'below')),
  price numeric not null,
  active boolean not null default true,
  triggered_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Datos de mercado compartidos (los escribe solo el servidor) ----------
create table if not exists public.instruments (
  symbol text primary key,
  name text,
  asset_type text,
  sector text,
  currency text,
  updated_at timestamptz not null default now()
);

create table if not exists public.quotes (
  symbol text primary key,
  price numeric not null,
  change_pct numeric,
  fetched_at timestamptz not null default now()
);

create table if not exists public.price_history (
  symbol text not null,
  date date not null,
  close numeric not null,
  primary key (symbol, date)
);

-- ---------- Seguridad por fila ----------
alter table public.portfolios   enable row level security;
alter table public.documents    enable row level security;
alter table public.snapshots    enable row level security;
alter table public.holdings     enable row level security;
alter table public.transactions enable row level security;
alter table public.notes        enable row level security;
alter table public.alerts       enable row level security;
alter table public.instruments  enable row level security;
alter table public.quotes       enable row level security;
alter table public.price_history enable row level security;

-- Cada tabla de usuario: solo el dueño. Además, las filas hijas tienen que
-- pertenecer a una cartera del mismo dueño (no se puede colgar datos de una ajena).
do $$
declare t text;
begin
  foreach t in array array['documents','snapshots','holdings','transactions','notes','alerts'] loop
    execute format('drop policy if exists "dueño" on public.%I', t);
    execute format($p$
      create policy "dueño" on public.%I for all to authenticated
      using (owner = auth.uid())
      with check (
        owner = auth.uid()
        and exists (select 1 from public.portfolios p where p.id = portfolio_id and p.owner = auth.uid())
      )$p$, t);
  end loop;
end $$;

drop policy if exists "dueño" on public.portfolios;
create policy "dueño" on public.portfolios for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());

-- Datos de mercado: cualquier usuario logueado lee; nadie escribe desde el
-- navegador (el servidor usa la service role key, que saltea RLS).
drop policy if exists "lectura" on public.instruments;
create policy "lectura" on public.instruments for select to authenticated using (true);
drop policy if exists "lectura" on public.quotes;
create policy "lectura" on public.quotes for select to authenticated using (true);
drop policy if exists "lectura" on public.price_history;
create policy "lectura" on public.price_history for select to authenticated using (true);

-- ---------- Archivos originales (bucket privado) ----------
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;

-- Cada usuario solo puede leer/escribir dentro de su carpeta: <user_id>/...
drop policy if exists "documentos propios" on storage.objects;
create policy "documentos propios" on storage.objects for all to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Cambios posteriores (se pueden correr sobre una base existente) ----------
-- 2026-11-27: tipo "devolución de capital" (ej. Return Of Principal de preferidas).
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check check (type in ('buy','sell','dividend','interest','tax','fee','deposit','withdrawal','split','transfer_in','transfer_out','capital_return','other'));
