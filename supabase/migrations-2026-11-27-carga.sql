-- Carga de documentos más rápida y segura.

-- 1) Caché de lectura: si se sube de nuevo el mismo archivo, no se vuelve a leer.
alter table public.documents add column if not exists hash text;
alter table public.documents add column if not exists parsed jsonb;
alter table public.documents add column if not exists parser_version text;
alter table public.documents add column if not exists size_bytes bigint;
create index if not exists documents_hash_idx on public.documents (portfolio_id, hash);

-- 2) Guardado atómico: movimientos, corte, tenencias e historial se guardan todos
--    juntos o no se guarda nada. Corre con los permisos del usuario (seguridad por fila).
create or replace function public.save_import(
  p_portfolio uuid,
  p_transactions jsonb default '[]',
  p_snapshot jsonb default null,
  p_holdings jsonb default '[]',
  p_history jsonb default '[]',
  p_document_ids uuid[] default '{}',
  p_platform text default null
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_snapshot uuid;
  v_saved int := 0;
  v_history int := 0;
begin
  if not exists (select 1 from portfolios where id = p_portfolio and owner = auth.uid()) then
    raise exception 'Cartera no encontrada' using errcode = 'P0002';
  end if;

  insert into transactions (portfolio_id, date, type, symbol, quantity, price, fees, amount, currency, description, dedupe_key, document_id)
  select p_portfolio, (t->>'date')::date, t->>'type', nullif(t->>'symbol', ''), (t->>'quantity')::numeric, (t->>'price')::numeric,
         (t->>'fees')::numeric, (t->>'amount')::numeric, nullif(t->>'currency', ''), t->>'description', t->>'dedupe_key', nullif(t->>'document_id', '')::uuid
  from jsonb_array_elements(coalesce(p_transactions, '[]'::jsonb)) t
  on conflict (portfolio_id, dedupe_key) do nothing;
  get diagnostics v_saved = row_count;

  if p_snapshot is not null then
    if jsonb_array_length(coalesce(p_holdings, '[]'::jsonb)) = 0 then
      raise exception 'El corte no tiene tenencias' using errcode = '22023';
    end if;
    -- Reemplaza el corte de esa fecha (las tenencias anteriores se van con él).
    delete from snapshots where portfolio_id = p_portfolio and as_of = (p_snapshot->>'as_of')::date;
    insert into snapshots (portfolio_id, as_of, cash, total_value, net_contributions, benchmark_value, source)
    values (p_portfolio, (p_snapshot->>'as_of')::date, coalesce((p_snapshot->>'cash')::numeric, 0), (p_snapshot->>'total_value')::numeric,
            (p_snapshot->>'net_contributions')::numeric, (p_snapshot->>'benchmark_value')::numeric, 'document')
    returning id into v_snapshot;
    insert into holdings (snapshot_id, portfolio_id, symbol, name, asset_type, quantity, price, market_value, cost_basis, currency)
    select v_snapshot, p_portfolio, h->>'symbol', h->>'name', coalesce(h->>'asset_type', 'other'), (h->>'quantity')::numeric, (h->>'price')::numeric,
           (h->>'market_value')::numeric, (h->>'cost_basis')::numeric, nullif(h->>'currency', '')
    from jsonb_array_elements(p_holdings) h;
  end if;

  -- Cortes históricos sin detalle (migraciones): solo en fechas que no tienen corte.
  insert into snapshots (portfolio_id, as_of, cash, total_value, net_contributions, benchmark_value, source)
  select p_portfolio, (h->>'as_of')::date, coalesce((h->>'cash')::numeric, 0), (h->>'total_value')::numeric,
         (h->>'net_contributions')::numeric, (h->>'benchmark_value')::numeric, 'import'
  from jsonb_array_elements(coalesce(p_history, '[]'::jsonb)) h
  on conflict (portfolio_id, as_of) do nothing;
  get diagnostics v_history = row_count;

  update documents set status = 'confirmed' where id = any(p_document_ids) and portfolio_id = p_portfolio;
  if p_platform is not null and p_platform <> '' then
    update portfolios set platform = p_platform where id = p_portfolio and platform is null;
  end if;

  return jsonb_build_object('saved', v_saved, 'snapshot', v_snapshot is not null, 'history', v_history);
end $$;

revoke all on function public.save_import(uuid, jsonb, jsonb, jsonb, jsonb, uuid[], text) from public, anon;
grant execute on function public.save_import(uuid, jsonb, jsonb, jsonb, jsonb, uuid[], text) to authenticated;

-- Que la API tome la función nueva enseguida.
notify pgrst, 'reload schema';
