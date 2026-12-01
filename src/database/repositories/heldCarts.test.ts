import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addLine, changeQuantity, EMPTY_CART } from '@/services/cart';
import { holdCart, listHeldCarts, takeHeldCart } from './heldCarts';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

const cart = changeQuantity(addLine(EMPTY_CART, { product_id: 'p1', name: 'Fernet', barcode: null, unit: 'unit', unit_price_cents: 800000, unit_cost_cents: 650000 }), 'p1', 1);

describe('tickets pendientes', () => {
  it('deja un ticket pendiente y otro cajero lo retoma', async () => {
    expect(await holdCart(EMPTY_CART, 'Cami')).toBeNull();
    const held = await holdCart(cart, 'Cami');
    expect(held).toMatchObject({ user_name: 'Cami', total_cents: 1600000, units: 2 });
    await holdCart(cart, 'Joel');
    expect((await listHeldCarts()).map((h) => h.user_name)).toEqual(['Cami', 'Joel']);

    const taken = await takeHeldCart(held!.id);
    expect(taken?.cart).toEqual(cart);
    expect((await listHeldCarts()).map((h) => h.user_name)).toEqual(['Joel']);
    expect(await takeHeldCart(held!.id)).toBeNull();
    // Nada de esto viaja a la nube.
    expect(await db.sync_queue.count()).toBe(0);
  });
});
