import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addCommonLine, addLine, changeQuantity, EMPTY_CART, removeLine, type Cart } from '@/services/cart';
import { listCartRemovals, logCartRemoval, removalsByUser, removedBetween } from './cartRemovals';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

const line = (id: string, name: string, price: number) => ({ product_id: id, name, barcode: null, unit: 'unit' as const, unit_price_cents: price, unit_cost_cents: 0 });
let cart: Cart = addLine(addLine(addLine(EMPTY_CART, line('p1', 'Fernet', 2000000)), line('p1', 'Fernet', 2000000)), line('p2', 'Coca', 360000));
cart = addCommonLine(cart, 'Hielo', 100000, 'x');

describe('borrado en la caja', () => {
  it('detecta lo que se sacó: producto quitado, cantidad bajada y venta vaciada', () => {
    expect(removedBetween(cart, removeLine(cart, 'p2'))).toEqual({ kind: 'remove', items: [{ product_id: 'p2', name: 'Coca', quantity: 1, unit_price_cents: 360000 }] });
    expect(removedBetween(cart, changeQuantity(cart, 'p1', -1))).toEqual({ kind: 'decrease', items: [{ product_id: 'p1', name: 'Fernet', quantity: 1, unit_price_cents: 2000000 }] });
    expect(removedBetween(cart, changeQuantity(cart, 'p1', 1))).toBeNull();
    const all = removedBetween(cart, EMPTY_CART)!;
    expect(all.items.map((i) => [i.product_id, i.quantity])).toEqual([
      ['p1', 2],
      ['p2', 1],
      [null, 1],
    ]);
  });

  it('se guarda con el monto, se encola para sincronizar y se resume por cajero', async () => {
    const who = { store_id: 'oro', user_id: 'u1', user_name: 'Vicky' };
    const clear = await logCartRemoval({ ...who, kind: 'clear', reason: 'El cliente se arrepintió', items: removedBetween(cart, EMPTY_CART)!.items });
    expect(clear?.total_cents).toBe(2 * 2000000 + 360000 + 100000);
    await logCartRemoval({ ...who, ...removedBetween(cart, removeLine(cart, 'p2'))! });
    await logCartRemoval({ store_id: 'uri', user_id: 'u2', user_name: 'Dama', kind: 'decrease', items: [{ product_id: 'p1', name: 'Fernet', quantity: 1, unit_price_cents: 2000000 }] });
    expect(await logCartRemoval({ ...who, kind: 'remove', items: [] })).toBeNull();

    expect((await db.sync_queue.toArray()).filter((q) => q.table === 'cart_removals')).toHaveLength(3);
    const from = new Date(Date.now() - 60_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const oro = await listCartRemovals('oro', from, to);
    expect(oro).toHaveLength(2);
    expect(removalsByUser(await listCartRemovals(null, from, to))).toEqual([
      { user: 'Vicky', clears: 1, others: 1, total_cents: 4460000 + 360000 },
      { user: 'Dama', clears: 0, others: 1, total_cents: 2000000 },
    ]);
  });
});
