import { db } from '../db';
import { getDeviceId } from '../meta';
import { enqueue } from '../outbox';
import { nowISO, uuidv7 } from '@/services/id';
import type { Cart } from '@/services/cart';
import type { CartRemoval, CartRemovalItem, CartRemovalKind, UUID } from '@/types/domain';

/**
 * Lo que se borra en la caja antes de cobrar. Una trampa común: cargar todo, cobrar, entregar
 * y después vaciar la venta en vez de cobrarla (la caja cierra igual). No se puede impedir,
 * pero queda constancia de quién, cuándo y por cuánto, para cruzarlo con la cámara.
 */

export const CLEAR_REASONS = ['El cliente se arrepintió', 'Me equivoqué al cargar', 'Otro'] as const;

const isCommon = (id: string) => id.startsWith('comun:');

/** Qué se sacó entre dos estados del carrito (productos quitados o cantidades bajadas). */
export function removedBetween(before: Cart, after: Cart): { kind: CartRemovalKind; items: CartRemovalItem[] } | null {
  const items: CartRemovalItem[] = [];
  let removedLine = false;
  for (const l of before.lines) {
    const now = after.lines.find((x) => x.product_id === l.product_id);
    const gone = now ? l.quantity - now.quantity : l.quantity;
    if (gone <= 0) continue;
    if (!now) removedLine = true;
    items.push({ product_id: isCommon(l.product_id) ? null : l.product_id, name: l.name, quantity: Math.round(gone * 1000) / 1000, unit_price_cents: l.unit_price_cents });
  }
  if (items.length === 0) return null;
  return { kind: removedLine ? 'remove' : 'decrease', items };
}

export interface RemovalInput {
  store_id: UUID;
  user_id: UUID | null;
  user_name: string;
  kind: CartRemovalKind;
  reason?: string | null;
  items: CartRemovalItem[];
}

export async function logCartRemoval(input: RemovalInput): Promise<CartRemoval | null> {
  if (input.items.length === 0) return null;
  const row: CartRemoval = {
    id: uuidv7(),
    store_id: input.store_id,
    user_id: input.user_id,
    user_name: input.user_name,
    device_id: await getDeviceId(),
    occurred_at: nowISO(),
    kind: input.kind,
    reason: input.reason?.trim() || null,
    items: input.items,
    total_cents: input.items.reduce((t, i) => t + Math.round(i.quantity * i.unit_price_cents), 0),
  };
  await db.transaction('rw', db.cart_removals, db.sync_queue, async () => {
    await db.cart_removals.add(row);
    await enqueue('cart_removals', row.id, 'upsert', row);
  });
  return row;
}

/** Entre dos fechas ISO (desde incluida, hasta excluida), lo más reciente primero. */
export async function listCartRemovals(storeId: UUID | null, from: string, to: string): Promise<CartRemoval[]> {
  const rows = await db.cart_removals.where('occurred_at').between(from, to, true, false).toArray();
  return rows.filter((r) => !storeId || r.store_id === storeId).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

export interface RemovalsByUser {
  user: string;
  /** Ventas enteras vaciadas. */
  clears: number;
  /** Productos quitados o cantidades bajadas. */
  others: number;
  total_cents: number;
}

/** Por cajero, el que más plata borró primero. */
export function removalsByUser(rows: CartRemoval[]): RemovalsByUser[] {
  const map = new Map<string, RemovalsByUser>();
  for (const r of rows) {
    const key = r.user_id ?? r.user_name;
    const u = map.get(key) ?? { user: r.user_name, clears: 0, others: 0, total_cents: 0 };
    if (r.kind === 'clear') u.clears += 1;
    else u.others += 1;
    u.total_cents += r.total_cents;
    map.set(key, u);
  }
  return [...map.values()].sort((a, b) => b.total_cents - a.total_cents);
}

export const KIND_LABELS: Record<CartRemovalKind, string> = { clear: 'Vació la venta', remove: 'Quitó', decrease: 'Bajó cantidad' };
