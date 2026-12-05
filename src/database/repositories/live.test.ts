import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addLine, cartTotals, changeQuantity, EMPTY_CART } from '@/services/cart';
import { computePayment } from '@/services/payment';
import { uuidv7 } from '@/services/id';
import { closeSession, getOpenSession } from './cash';
import { liveFeed } from './live';
import { createSale, voidSale } from './sales';

const STORE = 'store-1';
const OTHER = 'store-2';
const fernet = { product_id: 'p1', name: 'Fernet', barcode: null, unit: 'unit' as const, unit_price_cents: 1000, unit_cost_cents: 600 };
const coca = { ...fernet, product_id: 'p2', name: 'Coca' };

async function sell(storeId: string, minutesAgo: number, method: 'cash' | 'card' = 'cash') {
  const cart = addLine(changeQuantity(addLine(EMPTY_CART, fernet), 'p1', 1), coca);
  const detail = await createSale({ id: uuidv7(), store: { id: storeId, code: storeId === STORE ? 'ORO' : 'URI' }, userId: 'cajero', cart, payments: computePayment(method, cartTotals(cart).total, null).payments });
  await db.sales.update(detail.sale.id, { occurred_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() });
  return detail;
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('en vivo', () => {
  it('muestra las cajas abiertas y los tickets de hoy, el más nuevo primero', async () => {
    await sell(STORE, 30);
    await sell(STORE, 5, 'card');
    const voided = await sell(STORE, 1);
    await voidSale(voided.sale.id, null, 'error');
    await sell(OTHER, 2);
    const old = await sell(STORE, 0);
    await db.sales.update(old.sale.id, { occurred_at: new Date(Date.now() - 2 * 86_400_000).toISOString() });

    const feed = await liveFeed(STORE);
    expect(feed.cashes).toHaveLength(1);
    expect(feed.cashes[0]!.session.opened_by).toBe('cajero');
    expect(feed.tickets.map((t) => [t.sale.status, t.methods])).toEqual([
      ['voided', ['cash']],
      ['completed', ['card']],
      ['completed', ['cash']],
    ]);
    expect(feed.tickets[0]!.items).toEqual(['Fernet x2', 'Coca']);

    expect((await liveFeed(null)).tickets).toHaveLength(4);
    expect((await liveFeed(null, 2)).tickets).toHaveLength(2);
  });

  it('una caja cerrada deja de aparecer, pero sus tickets de hoy siguen', async () => {
    await sell(STORE, 3);
    await closeSession((await getOpenSession())!.id, 3000, 'cajero');
    const feed = await liveFeed(STORE);
    expect(feed.cashes).toHaveLength(0);
    expect(feed.tickets).toHaveLength(1);
  });
});
