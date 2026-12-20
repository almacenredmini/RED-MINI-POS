-- RED MINI POS · 0031 · Dispositivos vinculados: desactivar y bloquear a distancia.
-- Cada dispositivo vinculado se anota al sincronizar (qué es, quién lo usó, cuándo se conectó).
-- El dueño puede desactivarlo (nadie puede entrar, los datos quedan) o bloquearlo (borra todo lo de la app
-- la próxima vez que se conecta). No cambia ninguna tabla existente (la tabla "devices" de 0001 nunca se usó y queda como está). Es compatible con la versión anterior de la app.

create table if not exists linked_devices (
  id                uuid primary key,
  label             text not null,
  user_id           uuid,
  user_name         text,
  store_id          uuid,
  -- active: funciona; disabled: no se puede entrar; wipe: se borra al conectarse; wiped: ya se borró.
  status            text not null default 'active' check (status in ('active', 'disabled', 'wipe', 'wiped')),
  status_by         text,
  status_at         timestamptz,
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now()
);
alter table linked_devices enable row level security;
revoke all on table linked_devices from anon, authenticated;

-- Lo llama cada dispositivo al sincronizar. Devuelve lo que tiene que hacer.
create or replace function device_checkin(p_id uuid, p_label text, p_user_id uuid, p_user_name text, p_store uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  st text;
begin
  perform sync_assert_member();
  insert into linked_devices (id, label, user_id, user_name, store_id)
    values (p_id, left(coalesce(p_label, 'Dispositivo'), 80), p_user_id, left(p_user_name, 80), p_store)
  on conflict (id) do update set
    label = excluded.label,
    user_id = coalesce(excluded.user_id, linked_devices.user_id),
    user_name = coalesce(excluded.user_name, linked_devices.user_name),
    store_id = coalesce(excluded.store_id, linked_devices.store_id),
    last_seen_at = now()
  returning status into st;
  return st;
end $$;

create or replace function device_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform sync_assert_member();
  return coalesce(
    (select jsonb_agg(to_jsonb(d) order by d.last_seen_at desc) from linked_devices d),
    '[]'::jsonb
  );
end $$;

-- Devuelve true si cambió (un dispositivo ya borrado no vuelve).
create or replace function device_set_status(p_id uuid, p_status text, p_by text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform sync_assert_member();
  if p_status not in ('active', 'disabled', 'wipe') then
    raise exception 'Estado no válido: %', p_status;
  end if;
  update linked_devices set status = p_status, status_by = left(p_by, 80), status_at = now()
    where id = p_id and status <> 'wiped';
  return found;
end $$;

-- El dispositivo avisa que ya borró todo, justo antes de hacerlo.
create or replace function device_wiped(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform sync_assert_member();
  update linked_devices set status = 'wiped', last_seen_at = now() where id = p_id and status = 'wipe';
  return found;
end $$;

revoke all on function device_checkin(uuid, text, uuid, text, uuid) from public, anon, authenticated;
revoke all on function device_list() from public, anon, authenticated;
revoke all on function device_set_status(uuid, text, text) from public, anon, authenticated;
revoke all on function device_wiped(uuid) from public, anon, authenticated;
grant execute on function device_checkin(uuid, text, uuid, text, uuid) to authenticated;
grant execute on function device_list() to authenticated;
grant execute on function device_set_status(uuid, text, text) to authenticated;
grant execute on function device_wiped(uuid) to authenticated;
