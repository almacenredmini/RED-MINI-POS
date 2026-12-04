import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addLine, cartTotals, changeQuantity, EMPTY_CART } from '@/services/cart';
import { computePayment } from '@/services/payment';
import { uuidv7 } from '@/services/id';
import { productSales } from './productSales';
import { createSale, returnSaleItem, voidSale } from './sales';

const STORE = 'store-1';
const OTHER = 'store-2';
const line = { product_id: 'p1', name: 'Fernet', barcode: null, unit: 'unit' as const, unit_price_cents: 1000, unit_cost_cents: 600 };
const other = { ...line, product_id: 'p2', name: 'Coca' };

/** Ticket con `qty` del producto (y una Coca), el día `day` de noviembre. */
async function sell(qty: number, day: number, storeId = STORE) {
  const cart = addLine(changeQuantity(addLine(EMPTY_CART, line), 'p1', qty - 1), other);
  const detail = await createSale({
    id: uuidv7(),
    store: { id: storeId, code: storeId === STORE ? 'ORO' : 'URI' },
    userId: null,
    cart,
    payments: computePayment('cash', cartTotals(cart).total, null).payments,
  });
  await db.sales.update(detail.sale.id, { occurred_at: new Date(2026, 10, day, 12).toISOString() });
  return detail;
}

const NOV = [new Date(2026, 10, 1).toISOString(), new Date(2026, 11, 1).toISOString()] as const;

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('ventas de un producto', () => {
  it('suma unidades, cuenta compras y arma cuántas unidades se llevó cada una', async () => {
    await sell(1, 3);
    await sell(1, 4);
    await sell(2, 5);
    await sell(6, 6);
    await sell(12, 7);
    await sell(50, 20, OTHER);
    await sell(9, 2 + 30); // 2 de diciembre: fuera del período

    const s = await productSales('p1', STORE, ...NOV);
    expect([s.units, s.tickets, s.average]).toEqual([22, 5, 4.4]);
    expect(s.biggest?.quantity).toBe(12);
    expect(s.buckets.map((b) => b.tickets)).toEqual([2, 1, 0, 0, 1, 1]);
    expect(s.top.map((t) => t.quantity)).toEqual([12, 6, 2, 1, 1]);

    expect((await productSales('p1', null, ...NOV)).units).toBe(72);
  });

  it('no cuenta anuladas y descuenta lo devuelto de ese ticket', async () => {
    const voided = await sell(10, 3);
    await voidSale(voided.sale.id, null, 'error');
    const partial = await sell(4, 4);
    const item = partial.items.find((i) => i.product_id === 'p1')!;
    await returnSaleItem({ saleItemId: item.id, quantity: 1, reason: 'fallado', storeId: STORE, userId: null });
    const all = await sell(1, 5);
    await returnSaleItem({ saleItemId: all.items.find((i) => i.product_id === 'p1')!.id, quantity: 1, reason: 'x', storeId: STORE, userId: null });

    const s = await productSales('p1', STORE, ...NOV);
    expect([s.units, s.tickets]).toEqual([3, 1]);
  });
});
