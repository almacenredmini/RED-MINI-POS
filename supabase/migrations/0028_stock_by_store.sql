-- RED MINI POS · 0028 · Stock de cada sucursal.
-- Cada PC guarda sólo los movimientos de su sucursal. Para avisar "acá falta, pero en el otro local hay",
-- la app le pide al servidor el stock actual de todas las sucursales (sólo lo que es mayor a 0).
-- No cambia ninguna tabla. Es compatible con la versión anterior de la app.

create or replace function stock_by_store() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform sync_assert_member();
  return coalesce(
    (select jsonb_agg(jsonb_build_object('store_id', store_id, 'product_id', product_id, 'quantity', quantity))
       from stock where quantity > 0),
    '[]'::jsonb
  );
end;
$$;

revoke all on function stock_by_store() from public, anon, authenticated;
grant execute on function stock_by_store() to authenticated;
