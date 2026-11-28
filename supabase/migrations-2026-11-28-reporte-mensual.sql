-- Reporte mensual: preferencia de cada usuario, historial de reportes y armado automático el día 1,
-- con aviso por notificación (y por mail, cuando esté configurado).

-- Quién quiere recibirlo (apagado por defecto: cada usuario lo activa en "Mi cuenta").
create table if not exists public.report_prefs (
  owner uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  monthly boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.report_prefs enable row level security;
drop policy if exists "dueño" on public.report_prefs;
create policy "dueño" on public.report_prefs for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Un reporte por usuario y por mes (el mes que cierra). Lo escribe el servidor; el usuario solo lo lee.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  facts jsonb not null,
  text jsonb,
  created_at timestamptz not null default now(),
  -- Cuándo se le avisó por notificación y cuándo lo abrió (mientras no lo abre, el Inicio muestra un cartel).
  notified_at timestamptz,
  seen_at timestamptz,
  emailed_at timestamptz,
  email_error text,
  unique (owner, period)
);
alter table public.reports add column if not exists notified_at timestamptz;
alter table public.reports add column if not exists seen_at timestamptz;
alter table public.reports enable row level security;
drop policy if exists "dueño lee" on public.reports;
create policy "dueño lee" on public.reports for select using (owner = auth.uid());

-- El día 1 de cada mes, de 9 a 11:50 h de Argentina, cada 10 minutos: en cada pasada se arman los que falten
-- (la función tiene un límite de tiempo; lo que no entra queda para la pasada siguiente).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('reporte-mensual') where exists (select 1 from cron.job where jobname = 'reporte-mensual');
select cron.schedule('reporte-mensual', '*/10 12-14 1 * *', $job$
  select net.http_post(
    url := 'https://app-carteras-six.vercel.app/api/reportes/mensual',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where key = 'cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$job$);
