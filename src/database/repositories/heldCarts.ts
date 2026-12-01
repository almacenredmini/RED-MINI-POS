import { db } from '../db';
import { getMeta, setMeta } from '../meta';
import { cartTotals, type Cart } from '@/services/cart';
import { nowISO, uuidv7 } from '@/services/id';

/**
 * Tickets que quedaron pendientes en esta caja (un cliente que se fue a buscar algo, otro que paga después).
 * Viven en este dispositivo, no en la nube: cualquier cajero que entre a esta PC los puede retomar.
 */
export interface HeldCart {
  id: string;
  cart: Cart;
  held_at: string;
  /** Quién lo dejó pendiente, para reconocerlo en la lista. */
  user_name: string | null;
  total_cents: number;
  units: number;
}

const KEY = 'pos_held_carts';

export async function listHeldCarts(): Promise<HeldCart[]> {
  return (await getMeta<HeldCart[]>(KEY)) ?? [];
}

/** Guarda el ticket como pendiente. Un ticket vacío no se guarda. */
export async function holdCart(cart: Cart, userName: string | null): Promise<HeldCart | null> {
  if (cart.lines.length === 0) return null;
  const { total, units } = cartTotals(cart);
  const held: HeldCart = { id: uuidv7(), cart, held_at: nowISO(), user_name: userName, total_cents: total, units };
  await db.transaction('rw', db.meta, async () => setMeta(KEY, [...(await listHeldCarts()), held]));
  return held;
}

/** Saca el ticket de la lista de pendientes y lo devuelve para seguir cobrándolo. */
export async function takeHeldCart(id: string): Promise<HeldCart | null> {
  return db.transaction('rw', db.meta, async () => {
    const all = await listHeldCarts();
    const found = all.find((h) => h.id === id) ?? null;
    if (found) await setMeta(KEY, all.filter((h) => h.id !== id));
    return found;
  });
}
