-- Posiciones cerradas e impuestos estimados: perfil fiscal de cada cartera
-- (persona humana residente en Argentina, sociedad, o no calcular).
create table if not exists public.tax_prefs (
  portfolio_id uuid primary key references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  profile text not null default 'persona_ar' check (profile in ('persona_ar', 'empresa', 'none')),
  updated_at timestamptz not null default now()
);
alter table public.tax_prefs enable row level security;
drop policy if exists "dueño" on public.tax_prefs;
create policy "dueño" on public.tax_prefs for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
