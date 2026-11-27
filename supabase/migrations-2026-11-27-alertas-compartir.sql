-- Alertas configurables, notificaciones push y links de solo lectura.

-- Alertas: precio que sube a / baja a, o variación del día (de un ticker o de toda la cartera).
alter table public.alerts add column if not exists kind text not null default 'price_above';
alter table public.alerts alter column symbol drop not null;
alter table public.alerts alter column direction drop not null;
alter table public.alerts alter column price drop not null;
alter table public.alerts add column if not exists threshold numeric;
alter table public.alerts add column if not exists last_value numeric;
do $$ begin
  alter table public.alerts add constraint alerts_kind_check check (kind in ('price_above', 'price_below', 'day_move'));
exception when duplicate_object then null; end $$;

-- Historial de alertas disparadas.
create table if not exists public.alert_events (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid references public.alerts (id) on delete set null,
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null references auth.users (id) on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
alter table public.alert_events enable row level security;
drop policy if exists "dueño" on public.alert_events;
create policy "dueño" on public.alert_events for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Suscripciones a notificaciones push (una por dispositivo).
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "dueño" on public.push_subscriptions;
create policy "dueño" on public.push_subscriptions for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Links de solo lectura para compartir una cartera (ej. con el asesor).
create table if not exists public.shares (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  label text,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.shares enable row level security;
drop policy if exists "dueño" on public.shares;
create policy "dueño" on public.shares for all
  using (owner = auth.uid())
  with check (owner = auth.uid() and exists (select 1 from public.portfolios p where p.id = portfolio_id and p.owner = auth.uid()));

-- Secretos de la app (solo los lee el servidor con la clave de servicio): clave del cron y claves VAPID.
create table if not exists public.app_secrets (key text primary key, value text not null);
alter table public.app_secrets enable row level security;
insert into public.app_secrets (key, value) values ('cron', encode(gen_random_bytes(24), 'hex')) on conflict (key) do nothing;

-- Revisión automática de alertas cada 15 minutos, de lunes a viernes de 10 a 19 h de Argentina.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('revisar-alertas') where exists (select 1 from cron.job where jobname = 'revisar-alertas');
select cron.schedule('revisar-alertas', '*/15 13-22 * * 1-5', $job$
  select net.http_post(
    url := 'https://app-carteras-six.vercel.app/api/alertas/revisar',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where key = 'cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
$job$);
