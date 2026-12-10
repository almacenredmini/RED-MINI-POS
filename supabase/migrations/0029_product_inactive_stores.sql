-- RED MINI POS · 0029 · Desactivar un producto sólo en un local.
-- Los locales comparten los códigos de producto pero no el stock: cada uno decide qué productos no vende.
-- inactive_stores: los locales donde el producto está desactivado (lista de ids). Vacía = se vende en todos.
-- Es compatible con la versión anterior de la app: correr ANTES de actualizar los dispositivos.

alter table products add column if not exists inactive_stores jsonb not null default '[]'::jsonb;
